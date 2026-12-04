import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:\\w+\\.)?files\\.fm/u/([a-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FilesFmEntry {
  readonly hash?: string;
  readonly display_name?: string;
  readonly size?: string | number;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "filesfm-folder",
    name: "Files.fm Folder",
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
      throw new Error("invalid files.fm folder url");
    }
    const folderId = match[1];
    const resp = await ctx.http.fetch(
      `https://files.fm/u/${folderId}?view=gallery&items_only=true&index=0&count=10000`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      />This link does not contain any files|These files are deleted by the owner<|The expiry date of these files is over<|class=["']deleted_wrapper["']/i.test(
        resp.text,
      )
    ) {
      throw new Error("files.fm folder not found");
    }
    if (/id=["']ist_no_files_message["']/i.test(resp.text)) {
      throw new Error("files.fm folder is empty");
    }
    if (/list_private_upload_msg/i.test(resp.text)) {
      throw new Error("files.fm folder is private");
    }
    if (/name=["']upl_passw["']/i.test(resp.text)) {
      throw new Error("files.fm folder is password-protected");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`files.fm returned HTTP ${resp.status}`);
    }

    const links: DecryptedLink[] = [];
    const seen = new Set<string>([folderId]);

    for (const m of resp.text.matchAll(/files\.fm\/u\/([a-z0-9]+)/gi)) {
      const subId = m[1];
      if (!seen.has(subId)) {
        seen.add(subId);
        links.push({ url: `https://files.fm/u/${subId}` });
      }
    }

    const jsonText = /var\s+objFilesData\s*=\s*(\{[\s\S]*?\});/.exec(resp.text)?.[1];
    if (jsonText) {
      const filesData = parseJsonObject<Record<string, FilesFmEntry>>(
        jsonText,
        "files.fm objFilesData",
      );
      for (const entry of Object.values(filesData)) {
        const fileId = entry?.hash?.trim();
        if (!fileId || seen.has(fileId)) {
          continue;
        }
        seen.add(fileId);
        const filename = entry.display_name
          ? decodeHtmlEntities(entry.display_name).trim()
          : undefined;
        const rawSize = entry.size !== undefined ? Number(entry.size) : Number.NaN;
        links.push({
          url: `https://files.fm/f/${fileId}`,
          filename: filename && filename.length > 0 ? filename : undefined,
          sizeBytes: Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined,
        });
      }
    } else if (
      /^https?:\/\/(?:\w+\.)?files\.fm\/(?:down\.php\?i=|f\/)[a-z0-9]+/i.test(resp.finalUrl)
    ) {
      links.push({ url: resp.finalUrl });
    }

    if (links.length === 0) {
      throw new Error("files.fm folder contains no files");
    }

    const rawTitle = /<title>([^<]+)<\/title>/i.exec(resp.text)?.[1];
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle)
          .trim()
          .replace(/\s*\|\s*files\.fm\.?$/i, "")
          .trim()
      : undefined;

    return {
      packageName: packageName && packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
