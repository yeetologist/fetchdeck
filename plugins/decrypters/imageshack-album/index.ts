import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?imageshack\\.(?:com|us)/(user|a)/([A-Za-z0-9_-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PAGE_LIMIT = 200;
const MAX_PAGES = 20;

interface ImageshackImage {
  readonly id?: string;
  readonly original_filename?: string;
  readonly filesize?: number;
  readonly hidden?: boolean;
}

interface ImageshackApiResponse {
  readonly result?: {
    readonly title?: string;
    readonly total?: number;
    readonly owner?: { readonly username?: string };
    readonly images?: readonly ImageshackImage[];
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imageshack-album",
    name: "ImageShack Album",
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
      throw new Error("invalid imageshack url");
    }
    const kind = match[1].toLowerCase();
    const id = match[2];

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    let packageName = id;
    let offset = 0;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const apiUrl =
        kind === "user"
          ? `https://api.imageshack.com/v2/user/${encodeURIComponent(id)}/images?limit=${PAGE_LIMIT}&offset=${offset}`
          : `https://api.imageshack.com/v2/albums/${encodeURIComponent(id)}?limit=${PAGE_LIMIT}&offset=${offset}`;
      const resp = await ctx.http.fetch(apiUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 401) {
        throw new Error("imageshack album is password protected");
      }
      if (resp.status === 404 || resp.status === 410) {
        if (page === 0) {
          throw new Error("imageshack album or user not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`imageshack api returned HTTP ${resp.status}`);
      }

      const data = parseJsonObject<ImageshackApiResponse>(resp.text, "imageshack api");
      const result = data.result;
      if (!result) {
        break;
      }
      if (page === 0) {
        const owner = result.owner?.username?.trim();
        const title = result.title?.trim();
        if (owner && title) {
          packageName = `${owner} - ${title}`;
        } else if (title) {
          packageName = title;
        }
      }

      const images = Array.isArray(result.images) ? result.images : [];
      for (const img of images) {
        if (!img.id || img.hidden || seen.has(img.id)) {
          continue;
        }
        seen.add(img.id);
        links.push({
          url: `https://imageshack.com/i/${img.id}`,
          filename: img.original_filename || undefined,
          sizeBytes:
            typeof img.filesize === "number" && img.filesize > 0 ? img.filesize : undefined,
        });
      }

      offset += images.length;
      if (images.length < PAGE_LIMIT || (result.total !== undefined && offset >= result.total)) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no images found in imageshack album");
    }

    return { packageName, links };
  },
});
