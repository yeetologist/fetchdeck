import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?sigmatv\\.com/shows/[^/?#]+/episodes/\\d+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const FILENAME_RE = /class="title_episodiu">([^<"]+)</i;
const SOURCE_RE = /<source[^>]+type="video\/(?:mp4|flash)"[^>]+src="((?:https?:)?\/\/[^<"]+)"/i;
const MP4_RE = /(https?:\/\/[^/"']+\/media\d*\/[^"']+\.(?:mp4|flv))/i;

function findSource(html: string): string | undefined {
  const raw = SOURCE_RE.exec(html)?.[1] ?? MP4_RE.exec(html)?.[1];
  if (!raw) {
    return undefined;
  }
  const decoded = decodeHtmlEntities(raw);
  return decoded.startsWith("//") ? `https:${decoded}` : decoded;
}

export default defineHosterPlugin({
  manifest: {
    id: "sigmatv",
    name: "Sigma TV",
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
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sigmatv returned HTTP ${resp.status}`);
    }
    const title = FILENAME_RE.exec(resp.text)?.[1]?.trim();
    if (!title) {
      return { state: "offline" };
    }
    return { state: "online", filename: `${decodeHtmlEntities(title)}.mp4` };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("episode not found on sigmatv");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sigmatv returned HTTP ${resp.status}`);
    }
    if (resp.text.includes('class="player restricted"')) {
      throw new Error("sigmatv episode is geo blocked");
    }
    const source = findSource(resp.text);
    if (!source) {
      throw new Error("sigmatv video source not found");
    }
    const title = FILENAME_RE.exec(resp.text)?.[1]?.trim();
    return {
      url: source,
      filename: title ? `${decodeHtmlEntities(title)}.mp4` : undefined,
    };
  },
});
