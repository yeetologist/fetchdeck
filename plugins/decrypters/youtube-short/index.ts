import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const SHORT_URL_RE = /^https?:\/\/(?:[\w-]+\.)?youtu\.be\/([A-Za-z0-9_-]+)/i;
const WATCH_URL_RE = /^https?:\/\/(?:[\w-]+\.)?youtube\.com\/watch\?/i;

/** Only the `youtu.be` short-link redirect: resolve it to the `youtube.com` watch URL. */
export default defineDecrypterPlugin({
  manifest: {
    id: "youtube-short",
    name: "YouTube Short Links",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:[\\w-]+\\.)?youtu\\.be/[A-Za-z0-9_-]+(?:\\?\\S+)?$"],
  },

  canHandle(url: string): boolean {
    return SHORT_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = SHORT_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid youtu.be short url");
    }
    const videoId = match[1];
    const query = /[?][^#]*/.exec(url)?.[0] ?? "";
    const suffix = query.length > 1 ? `&${query.slice(1)}` : "";

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (WATCH_URL_RE.test(resp.finalUrl)) {
      return [resp.finalUrl];
    }
    // No redirect happened (dead id, or a mirror that answers 200 directly).
    return [`https://www.youtube.com/watch?v=${videoId}${suffix}`];
  },
});
