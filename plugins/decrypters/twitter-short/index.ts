import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const SHORT_URL_RE = /^https?:\/\/(?:www\.)?t\.co\/[A-Za-z0-9]+/i;
const META_REFRESH_RE = /http-equiv="refresh"\s+content="\d+;\s*URL=(https?[^"<>]*)"/i;

/** `t.co` is X's link shortener: follow it to the real target. */
export default defineDecrypterPlugin({
  manifest: {
    id: "twitter-short",
    name: "t.co Short Links",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?t\\.co/[A-Za-z0-9]+$"],
  },

  canHandle(url: string): boolean {
    return SHORT_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 403 || resp.status === 404) {
      throw new Error("t.co short link not found");
    }
    if (resp.status >= 400) {
      throw new Error(`t.co returned HTTP ${resp.status}`);
    }
    const target = (
      resp.finalUrl !== url ? resp.finalUrl : (META_REFRESH_RE.exec(resp.text)?.[1] ?? "")
    ).replace(/#_=_$/, "");
    if (!target) {
      throw new Error("t.co short link did not redirect anywhere");
    }
    return [target];
  },
});
