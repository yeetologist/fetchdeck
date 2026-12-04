import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?recordbate\\.com/videos/([^/?#]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineHosterPlugin({
  manifest: {
    id: "recordbate",
    name: "Recordbate",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(_ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    return {
      state: "unknown",
      filename: `${match[1]}.mp4`,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid recordbate.com url");
    }
    const filename = `${match[1]}.mp4`;
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 400 || resp.status === 410) {
      throw new Error("recordbate.com video not found");
    }
    if (/^https?:\/\/[^/]+\/upgrade(?:[?#]|$)/i.test(resp.finalUrl)) {
      throw new Error("recordbate.com daily download limit reached");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`recordbate.com returned HTTP ${resp.status}`);
    }

    const rawSrc = /<source\s+src="(https?:\/\/[^"]+)"[^>]*type="video\/mp4"/i.exec(resp.text)?.[1];
    if (!rawSrc) {
      throw new Error("recordbate.com video source not found");
    }

    return {
      url: decodeHtmlEntities(rawSrc).trim(),
      filename,
    };
  },
});
