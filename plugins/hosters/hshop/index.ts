import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?hshop\\.erista\\.me/(?:landing(?:\\.html)?\\?id=|t/)(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://hshop.erista.me";
const OFFLINE_RE = /Failed loading Title|class="err-container"/i;
const SIZE_RE = /<p>\s*Size\s*:\s*<span[^>]*>\s*([0-9.TGMKBi ]+)</i;
const TITLE_ID_RE = /<p>\s*Title ID\s*:\s*<span[^>]*>\s*(.*?)\s*</i;
const TITLE_NAME_RE = /<div\s*class\s*=\s*"title-name"\s*>\s*<h2[^>]*>\s*(.*?)\s*</i;
const DIRECT_RE = /href\s*=\s*"(https?:\/\/download\d+\.erista\.me\/content\/[^"]+\?token=[^"]+)"/i;

interface PageMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): PageMeta {
  const titleId = TITLE_ID_RE.exec(html)?.[1];
  const titleName = TITLE_NAME_RE.exec(html)?.[1];
  const filename =
    titleId && titleName
      ? `${decodeHtmlEntities(titleId).trim()} ${decodeHtmlEntities(titleName).trim()}.cia`
      : `${fid}.cia`;
  return { filename, sizeBytes: parseHumanSize(SIZE_RE.exec(html)?.[1]) };
}

type Captcha = { readonly provider: "recaptcha" | "hcaptcha"; readonly siteKey: string };

function detectCaptcha(html: string): Captcha | null {
  const siteKey = /data-sitekey="([^"]+)"/i.exec(html)?.[1];
  if (!siteKey) {
    return null;
  }
  return { provider: /h-captcha|hcaptcha/i.test(html) ? "hcaptcha" : "recaptcha", siteKey };
}

export default defineHosterPlugin({
  manifest: {
    id: "hshop",
    name: "hShop",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hshop returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, match[1]);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid hshop url");
    }
    const fid = match[1];
    const resp = await ctx.http.fetch(`${BASE}/t/${fid}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("title not found on hshop");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hshop returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    const pageUrl = resp.finalUrl || `${BASE}/t/${fid}`;

    let widgetUrl = `${BASE}/t/${fid}/download-widget`;
    const captcha = detectCaptcha(resp.text);
    if (captcha) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: captcha.provider,
        siteKey: captcha.siteKey,
        pageUrl,
      });
      widgetUrl = `${widgetUrl}?captcha_token=${encodeURIComponent(token)}`;
    }
    const widget = await ctx.http.fetch(widgetUrl, { headers: { Referer: pageUrl } });
    if (isChallenge(widget)) {
      throw blockedError();
    }
    if (widget.status < 200 || widget.status >= 300) {
      throw new Error(`hshop download widget returned HTTP ${widget.status}`);
    }
    const directUrl = DIRECT_RE.exec(widget.text)?.[1];
    if (!directUrl) {
      throw new Error("hshop direct download link not found");
    }
    return {
      url: decodeHtmlEntities(directUrl),
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
