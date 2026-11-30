import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

// `urlPatterns` is matched by the Rust `regex` crate, which has no lookahead, so the
// reserved-path guard lives in `canHandle` only.
const PATTERN = "^https?://(?:www\\.)?(?:hostr\\.co|localhostr\\.com)/[A-Za-z0-9]+(?:[/?#].*)?$";
const URL_PATTERN =
  "^https?://(?:www\\.)?(?:hostr\\.co|localhostr\\.com)/(?!apps|pricing|privacy|signin|signup|terms)([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /File Not Found|We can't find the file you're looking for/i;
const TITLE_RE = /<title>\s*(?:Download\s*)?([^<"]*?)\s*-\s*Hostr[^<]*<\/title>/i;
const NAME_RE = /<span class="filename">([^<]+)<\/span>/i;
const SIZE_RE = /<span class="filesize">([^<]+)<\/span>/i;
const FILE_HREF_RE = /"(\/file\/[^"<>\s]*?)"/i;

interface PageMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): PageMeta | null {
  const rawName = TITLE_RE.exec(html)?.[1] ?? NAME_RE.exec(html)?.[1];
  if (!rawName) {
    return null;
  }
  return {
    filename: decodeHtmlEntities(rawName).trim() || fid,
    sizeBytes: parseHumanSize(SIZE_RE.exec(html)?.[1]),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "hostr",
    name: "Hostr",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(`https://hostr.co/${match[1]}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hostr returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, match[1]);
    if (!meta) {
      return { state: "offline" };
    }
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid hostr url");
    }
    const pageUrl = `https://hostr.co/${match[1]}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on hostr");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hostr returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, match[1]);
    if (!meta) {
      throw new Error("hostr page contained no file information");
    }
    const rawHref = FILE_HREF_RE.exec(resp.text)?.[1];
    if (!rawHref) {
      throw new Error("hostr download link not found");
    }
    const resolved = resolveRelativeUrl(pageUrl, decodeHtmlEntities(rawHref));
    if (!resolved) {
      throw new Error("invalid hostr download link");
    }
    return {
      url: resolved.includes("?") ? resolved : `${resolved}?warning=on`,
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
