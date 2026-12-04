import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://kurz\\.zdf\\.de/(\\w+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "zdf-kurz",
    name: "ZDF kurz",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid zdf short url");
    }
    const target = url.replace(/^http:\/\//i, "https://");
    const resp = await ctx.http.fetch(target);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("short url not found on zdf");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`zdf returned HTTP ${resp.status}`);
    }
    const finalUrl = resp.finalUrl;
    if (!finalUrl || finalUrl === target) {
      throw new Error("zdf short url did not redirect");
    }
    return [finalUrl];
  },
});
