import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

// Both sites only embed videos from the camwhores mirror network.
const URL_PATTERN =
  "^https?://(?:www\\.)?(?:caminspector\\.net|camvideos\\.org)/videos/\\d+/[^/?#]+";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "caminspector",
    name: "CamInspector / CamVideos",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    const embed = /<iframe[^>]+src="(https?:\/\/[^"]+\/embed\/\d+)"/.exec(resp.text)?.[1];
    if (resp.status !== 200 || !embed) {
      throw new Error("no video on page");
    }
    const title = /<title>([^<]*)/.exec(resp.text)?.[1]?.trim();
    return { packageName: title || undefined, links: [embed] };
  },
});
