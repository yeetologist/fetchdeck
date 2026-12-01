import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?icerbox\\.com/folder/([A-Za-z0-9]{8})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_URL = "https://icerbox.com/api/v1/folder";

interface IcerboxFile {
  readonly id?: string;
  readonly name?: string;
  readonly size?: number | string;
}

interface IcerboxFolder {
  readonly id?: string;
}

interface FolderResponse {
  readonly name?: string;
  readonly files?: readonly IcerboxFile[];
  readonly folders?: readonly IcerboxFolder[];
  readonly status_code?: number;
  readonly message?: string;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "icerbox-folder",
    name: "IcerBox Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid icerbox folder url");
    }
    const folderId = match[1];
    const resp = await ctx.http.fetch(`${API_URL}?id=${encodeURIComponent(folderId)}`, {
      headers: { Accept: "application/json" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("icerbox folder not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`icerbox folder API returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<FolderResponse>(resp.text, "icerbox folder API");
    if (data.status_code === 404) {
      throw new Error("icerbox folder not found");
    }

    const links: DecryptedLink[] = [];
    for (const file of data.files ?? []) {
      const id = file.id?.trim();
      if (!id) {
        continue;
      }
      const parsedSize =
        typeof file.size === "number"
          ? file.size
          : typeof file.size === "string"
            ? Number.parseInt(file.size, 10)
            : Number.NaN;
      links.push({
        url: `https://icerbox.com/${id}`,
        filename: file.name?.trim() || undefined,
        sizeBytes: Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : undefined,
      });
    }
    for (const folder of data.folders ?? []) {
      const id = folder.id?.trim();
      if (id) {
        links.push(`https://icerbox.com/folder/${id}`);
      }
    }

    if (links.length === 0) {
      throw new Error("icerbox folder is empty");
    }
    return {
      packageName: data.name?.trim() || undefined,
      links,
    };
  },
});
