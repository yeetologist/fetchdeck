import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?lololyrics\\.com/(?:free-|ftdownload\\.php\\?download&id=)(\\d+)(?:[&#].*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://www.lololyrics.com";
const TITLE_RE = /property="og:title" content="(?:Free )?([^<"]*?)(?: \(Download\))?"/i;
const DOWNLOAD_RE = /"(?:\/ftdownload\.php\?download&id=(\d+)[^<"]*)"/i;

function freePage(fid: string): string {
  return `${BASE}/free-${fid}`;
}

function findDownloadPath(html: string): string | undefined {
  const match = DOWNLOAD_RE.exec(html);
  if (!match) {
    return undefined;
  }
  return decodeHtmlEntities(match[0].slice(1, -1));
}

export default defineHosterPlugin({
  manifest: {
    id: "lololyrics",
    name: "Lololyrics",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(freePage(fid));
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.text.includes('class="head_error"')) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`lololyrics returned HTTP ${resp.status}`);
    }
    const title = TITLE_RE.exec(resp.text)?.[1]?.trim();
    return {
      state: "online",
      filename: title ? `${decodeHtmlEntities(title)}.mp3` : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid lololyrics url");
    }
    const resp = await ctx.http.fetch(freePage(fid));
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.text.includes('class="head_error"')) {
      throw new Error("track not found on lololyrics");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`lololyrics returned HTTP ${resp.status}`);
    }
    const path = findDownloadPath(resp.text);
    if (!path) {
      throw new Error("lololyrics download link not found");
    }
    const title = TITLE_RE.exec(resp.text)?.[1]?.trim();
    return {
      url: `${BASE}${path}`,
      filename: title ? `${decodeHtmlEntities(title)}.mp3` : undefined,
    };
  },
});
