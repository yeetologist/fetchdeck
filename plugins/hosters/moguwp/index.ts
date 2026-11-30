import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?moguwp\\.com/file/([A-Za-z0-9-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /<title>\s*PHPDisk 403\s*<\/title>|document\.location\.href = '\.\/'/i;
const NAME_RE = /id="filename"[^>]*>\s*([^<]+?)\s*</i;
const SIZE_RE = /(?:文件大小|\u6587\u4ef6\u5927\u5c0f)<\/span>\s*([^<]+)</i;
const DIRECT_RE = /comm_link\s*:\s*'(http[^']+)'/i;
const CAPTCHA_RE = /captcha|验证码/i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
  readonly directUrl?: string;
}

function parsePage(html: string): PageMeta {
  const rawName = NAME_RE.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() || undefined : undefined,
    sizeBytes: parseHumanSize(SIZE_RE.exec(html)?.[1]),
    directUrl: DIRECT_RE.exec(html)?.[1],
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "moguwp",
    name: "Mogu",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`moguwp returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text);
    if (!meta.filename && !meta.directUrl) {
      return { state: "offline" };
    }
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on moguwp");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`moguwp returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text);
    if (!meta.directUrl) {
      if (CAPTCHA_RE.test(resp.text)) {
        throw new Error("moguwp requires a captcha on the download page");
      }
      throw new Error("moguwp download link not found");
    }
    const pageUrl = resp.finalUrl || url;
    const resolved = resolveRelativeUrl(pageUrl, decodeHtmlEntities(meta.directUrl));
    if (!resolved) {
      throw new Error("invalid moguwp download link");
    }
    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
