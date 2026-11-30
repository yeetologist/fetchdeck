import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const FOLDER_PATTERN = "^https?://(\\d+\\.gigafile\\.nu)/(\\d+-[a-z0-9]+)(?:\\?[^#]*)?$";
const SHORT_PATTERN = "^https?://(?:www\\.)?xgf\\.nu/([A-Za-z0-9]+)(?:[?#].*)?$";
const FOLDER_RE = new RegExp(FOLDER_PATTERN, "i");
const SHORT_RE = new RegExp(SHORT_PATTERN, "i");

const PLACEHOLDER_FILENAME = "ファイル名が置換されました※DLしたファイルは、原題まま表示されます";

interface GigafileEntry {
  readonly file?: string;
  readonly size?: number;
}

function isUsableFilename(name: string | undefined): name is string {
  if (!name || name.trim().length === 0) {
    return false;
  }
  return !name.includes(PLACEHOLDER_FILENAME);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseFilesArray(html: string): readonly GigafileEntry[] {
  const match = /var\s+files\s*=\s*(\[[\s\S]*?\]);/.exec(html);
  if (!match) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return Array.isArray(parsed) ? (parsed as GigafileEntry[]) : [];
  } catch {
    return [];
  }
}

function extractMatometeNames(html: string): readonly string[] {
  const names: string[] = [];
  const re =
    /class=["']matomete_file_name[^"']*["'][^>]*>(?:\s*<span[^>]*unchecked_filename_filter[^<]*<\/span>)?\s*([^<]*?)\s*<\/span>/gi;
  let match = re.exec(html);
  while (match !== null) {
    names.push(decodeHtmlEntities(match[1]).trim());
    match = re.exec(html);
  }
  return names;
}

function findInlineName(html: string, fileId: string): string | undefined {
  const re = new RegExp(`download\\('${escapeRegExp(fileId)}'[^>]*>\\s*([^<]*?)\\s*<`, "i");
  const raw = re.exec(html)?.[1];
  const decoded = raw ? decodeHtmlEntities(raw).trim() : undefined;
  return isUsableFilename(decoded) ? decoded : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gigafile-folder",
    name: "GigaFile Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [FOLDER_PATTERN, SHORT_PATTERN],
  },

  canHandle(url: string): boolean {
    return FOLDER_RE.test(url) || SHORT_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    let targetUrl = url;
    if (SHORT_RE.test(url)) {
      const shortResp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"));
      if (isChallenge(shortResp)) {
        throw blockedError();
      }
      if (shortResp.status === 404 || shortResp.status === 410) {
        throw new Error("gigafile short link not found");
      }
      const redirected = shortResp.finalUrl || shortResp.headers.location;
      if (!redirected || !FOLDER_RE.test(redirected)) {
        throw new Error("gigafile short link target not found");
      }
      targetUrl = redirected;
    }

    const match = FOLDER_RE.exec(targetUrl);
    if (!match) {
      throw new Error("invalid gigafile url");
    }
    const host = match[1].toLowerCase();
    const contentId = match[2];
    const pageUrl = `https://${host}/${contentId}`;

    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      (resp.finalUrl && !resp.finalUrl.includes(contentId))
    ) {
      throw new Error("gigafile link not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gigafile returned HTTP ${resp.status}`);
    }

    const html = resp.text;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    const entries = parseFilesArray(html);
    const matometeNames = extractMatometeNames(html);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const fileId = typeof entry.file === "string" ? entry.file.trim() : "";
      if (!fileId || seen.has(fileId)) {
        continue;
      }
      seen.add(fileId);
      const listName = matometeNames.length === entries.length ? matometeNames[i] : undefined;
      const filename =
        (isUsableFilename(listName) ? listName : undefined) ?? findInlineName(html, fileId);
      links.push({
        url: `https://${host}/${contentId}#file=${fileId}`,
        filename,
        sizeBytes: typeof entry.size === "number" && entry.size >= 0 ? entry.size : undefined,
      });
    }

    if (links.length === 0) {
      const singleFileId = /var\s+file\s*=\s*["']([^"']+)["']/.exec(html)?.[1]?.trim();
      if (singleFileId) {
        const isZip = new RegExp(`download_zip\\('${escapeRegExp(singleFileId)}'`).test(html);
        const zipName = /matomete_zip_filename["'][^>]*>\s*([^<]*?)\s*</i.exec(html)?.[1];
        const decodedZip = zipName ? decodeHtmlEntities(zipName).trim() : undefined;
        const filename =
          (isUsableFilename(decodedZip) ? decodedZip : undefined) ??
          findInlineName(html, singleFileId);
        const sizeStr = /var\s+size\s*=\s*(\d+);/.exec(html)?.[1];
        const sizeBytes = sizeStr ? Number.parseInt(sizeStr, 10) : undefined;
        links.push({
          url: `https://${host}/${contentId}#${isZip ? "zip" : "file"}=${singleFileId}`,
          filename,
          sizeBytes: sizeBytes !== undefined && Number.isFinite(sizeBytes) ? sizeBytes : undefined,
        });
      }
    }

    if (links.length === 0) {
      throw new Error("gigafile link expired or offline");
    }
    return {
      packageName: contentId,
      links,
    };
  },
});
