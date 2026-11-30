import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?(?:d-ld\\.net|dwnld\\.net)/([a-f0-9]{3,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "dwnld",
    name: "DWNLD Short Links",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid dwnld url");
    }
    const target = url.replace(/^http:\/\//i, "https://");
    const resp = await ctx.http.fetch(target);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("dwnld link not found");
    }
    const finalUrl = resp.finalUrl;
    if (finalUrl && finalUrl !== target) {
      return [finalUrl];
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dwnld returned HTTP ${resp.status}`);
    }
    throw new Error("dwnld link not found");
  },
});
