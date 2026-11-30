import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?webshare\\.cz/(?:#/)?folder/([A-Za-z0-9]{8,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

function xmlTag(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const match = re.exec(xml);
  if (!match) {
    return undefined;
  }
  const value = decodeHtmlEntities(match[1]).trim();
  return value.length > 0 ? value : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "webshare-folder",
    name: "Webshare.cz Folder",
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
      throw new Error("invalid webshare.cz folder url");
    }
    const folderId = match[1];
    let packageName: string | undefined;
    let offset = 0;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    for (let page = 0; page < MAX_PAGES; page++) {
      const resp = await ctx.http.fetch("https://webshare.cz/api/folder/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: `ident=${encodeURIComponent(folderId)}&offset=${offset}&limit=${PAGE_SIZE}&wst=`,
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (
        resp.status === 404 ||
        resp.status === 410 ||
        /<code>FOLDER_FATAL_1<\/code>|<message>\s*Folder not found/i.test(resp.text)
      ) {
        if (page === 0) {
          throw new Error("webshare.cz folder not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`webshare.cz folder API returned HTTP ${resp.status}`);
      }

      if (packageName === undefined) {
        const beforeFiles = resp.text.split(/<file>/i)[0] ?? resp.text;
        packageName = xmlTag(beforeFiles, "name");
      }

      const fileRe = /<file>([\s\S]*?)<\/file>/gi;
      let added = 0;
      let fileMatch = fileRe.exec(resp.text);
      while (fileMatch !== null) {
        const block = fileMatch[1];
        const ident = xmlTag(block, "ident");
        if (ident && !seen.has(ident)) {
          seen.add(ident);
          const filename = xmlTag(block, "name");
          const sizeRaw = xmlTag(block, "size");
          const parsedSize = sizeRaw ? Number.parseInt(sizeRaw, 10) : Number.NaN;
          const sizeBytes = Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : undefined;
          links.push({
            url: `https://webshare.cz/#/file/${ident}`,
            ...(filename ? { filename } : {}),
            ...(sizeBytes !== undefined ? { sizeBytes } : {}),
          });
          added += 1;
        }
        fileMatch = fileRe.exec(resp.text);
      }

      if (added < PAGE_SIZE) {
        break;
      }
      offset += added;
    }

    if (links.length === 0) {
      throw new Error("no files found in webshare.cz folder");
    }
    return {
      ...(packageName ? { packageName } : {}),
      links,
    };
  },
});
