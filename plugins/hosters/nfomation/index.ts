import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

// Viewer modes (`/info.dos/`, `/invert.info/`) serve the same page as `/info/`.
const URL_PATTERN =
  "^https?://(?:www\\.)?nfomation\\.net/(?:invert\\.)?info(?:\\.[a-z]+)?/(\\d+)\\.([A-Za-z0-9_.%\\-]+\\.nfo)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /This NFO File was not found/i;

function filenameFromUrl(match: RegExpExecArray): string {
  const raw = match[2] ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "nfomation",
    name: "NFOmation",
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
    const filename = filenameFromUrl(match);
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`nfomation returned HTTP ${resp.status}`);
    }
    if (ctx.html.select(resp.text, 'a[href*="/download/"]').length === 0) {
      return { state: "offline" };
    }
    return { state: "online", filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid nfomation url");
    }
    const pageUrl = url;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("nfo file not found on nfomation");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`nfomation returned HTTP ${resp.status}`);
    }
    const href = ctx.html.select(resp.text, 'a[href*="/download/"]')[0]?.attrs.href;
    if (!href) {
      throw new Error("nfomation download link not found");
    }
    const resolved = resolveRelativeUrl(pageUrl, decodeHtmlEntities(href));
    if (!resolved) {
      throw new Error("invalid nfomation download link");
    }
    return {
      url: resolved,
      filename: filenameFromUrl(match),
      headers: { Referer: pageUrl },
    };
  },
});
