import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?hypem\\.com/((?:track|item)/[a-z0-9]+|go/[a-z0-9]+/[A-Za-z0-9]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface Track {
  readonly song?: string;
  readonly artist?: string;
  readonly key?: string;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "hypem",
    name: "Hype Machine",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const path = URL_RE.exec(url)?.[1];
    if (!path) {
      throw new Error("invalid hypem url");
    }
    const page = await ctx.http.fetch(`https://hypem.com/${path}`);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404) {
      throw new Error("hypem track not found");
    }
    if (path.startsWith("go/")) {
      if (/hypem\.com\//i.test(page.finalUrl)) {
        throw new Error("hypem redirect did not leave hypem.com");
      }
      return [page.finalUrl];
    }
    const json = /id="displayList-data">\s*([\s\S]*?)\s*<\/script/.exec(page.text)?.[1];
    const track = json
      ? parseJsonObject<{ tracks?: Track[] }>(json, "hypem tracks").tracks?.[0]
      : undefined;
    if (!track?.song || !track.artist || !track.key) {
      throw new Error("hypem track data missing");
    }
    const fid = /([a-z0-9]+)$/i.exec(path)?.[1] ?? "";
    const src = await ctx.http.fetch(`https://hypem.com/serve/source/${fid}/${track.key}`);
    const media = parseJsonObject<{ url?: string }>(src.text, "hypem source").url;
    if (!media) {
      throw new Error("hypem track is not playable");
    }
    // SoundCloud sources go back through the catalog; the rest are direct mp3s.
    if (/soundcloud\.com\//i.test(media)) {
      return [media];
    }
    return { links: [{ url: media, filename: `${track.artist} - ${track.song}.mp3` }] };
  },
});
