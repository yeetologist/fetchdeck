import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9]+\\.)?(?:frankenfernsehen\\.tv|baden-tv\\.com|muenchen\\.tv|tvingolstadt\\.de|niederbayerntv\\.de)/mediathek/video/([^/]*-\\d{2}-\\d{2}-\\d{4}|[^/]*-\\d+|[^/]+$|[^/]+/)";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "germantv-mediathek",
    name: "Regional TV Mediathek",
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
    if (resp.status === 404) {
      throw new Error("video not found");
    }
    const json = /"application\/ld\+json"\s*>\s*(\{[\s\S]*?\})\s*<\/script>/.exec(resp.text)?.[1];
    const ld = json ? parseJsonObject<{ contentUrl?: string; name?: string }>(json, "ld+json") : {};
    if (!ld.contentUrl) {
      throw new Error("mediathek page has no contentUrl");
    }
    const name = decodeHtmlEntities(ld.name ?? "video").trim();
    return { links: [{ url: ld.contentUrl, filename: `${name}.mp4` }] };
  },
});
