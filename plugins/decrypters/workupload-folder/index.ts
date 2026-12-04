import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|en\\.)?workupload\\.com/archive/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function isBotGate(resp: HttpResponse): boolean {
  return (
    isChallenge(resp) ||
    /class=["']fa fa-shield-check["']/i.test(resp.text) ||
    /<title>\s*workupload\s*-\s*Are you a human\?/i.test(resp.text)
  );
}

export default defineDecrypterPlugin({
  manifest: {
    id: "workupload-folder",
    name: "workupload Archive",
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
      throw new Error("invalid workupload archive url");
    }
    const folderId = match[1];
    const pageUrl = `https://workupload.com/archive/${folderId}`;
    const resp = await ctx.http.fetch(pageUrl, {
      headers: { "User-Agent": BROWSER_UA },
    });
    if (isBotGate(resp)) {
      throw blockedError("workupload anti-bot check");
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("workupload archive not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`workupload archive returned HTTP ${resp.status}`);
    }
    if (/name=["']passwordprotected_archive["']/i.test(resp.text)) {
      throw new Error("workupload archive is password protected");
    }

    const baseUrl = resp.finalUrl || pageUrl;
    const brokenOrOffline = new RegExp(`${folderId}\\s*0\\.00 B`, "i").test(resp.text);
    const folderNameRaw = /<td>\s*Archivname[^<]*<\/td>\s*<td>([^<]+)/i.exec(resp.text)?.[1];
    const packageName = folderNameRaw
      ? decodeHtmlEntities(folderNameRaw).trim() || folderId
      : folderId;

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const row of ctx.html.select(resp.text, "table tr")) {
      const href = /href=["'](\/file\/[^"']+)["']/i.exec(row.html)?.[1];
      if (!href) {
        continue;
      }
      const fileUrl = resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
      if (!fileUrl || seen.has(fileUrl)) {
        continue;
      }
      seen.add(fileUrl);

      const rawName =
        /class=["']filename[^"']*["'][^>]*>\s*<p>([^<>"]+)<\//i.exec(row.html)?.[1] ??
        /class=["']filecontent["'][^>]*data-content=["']([^"']+)["']/i.exec(row.html)?.[1] ??
        /class=["']vertical-middle td-overflow["'][^>]*>\s*<b>([^<]+)<\/b>/i.exec(row.html)?.[1];
      const rawSize =
        /class=["']filesize[^"']*["'][^>]*>([^<>"]+)<\//i.exec(row.html)?.[1] ??
        /class=["']vertical-middle text-right["'][^>]*>\s*(\d+[^<]+)<\/td>/i.exec(row.html)?.[1];

      links.push({
        url: fileUrl,
        filename: rawName ? decodeHtmlEntities(rawName).trim() : undefined,
        sizeBytes: parseHumanSize(rawSize ? decodeHtmlEntities(rawSize) : undefined),
      });
    }

    if (links.length === 0) {
      if (brokenOrOffline) {
        throw new Error("workupload archive not found");
      }
      throw new Error("workupload archive has no files");
    }
    return { packageName, links };
  },
});
