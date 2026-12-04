import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?zaycev\\.net/artist/(\\d+)(?:\\?page=\\d+)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "zaycev-artist",
    name: "Zaycev.net Artist",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid zaycev artist url");
    }
    const artistId = match[1];
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      />\s*Нет информации\s*<|>\s*Композиций не найдено\s*</i.test(resp.text)
    ) {
      throw new Error("zaycev artist not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`zaycev returned HTTP ${resp.status}`);
    }

    const rawArtist = /schema\.org\/MusicGroup["'][^>]*><meta\s+content=["']([^"']+)["']/i.exec(
      resp.text,
    )?.[1];
    const packageName = rawArtist ? decodeHtmlEntities(rawArtist).trim() : `artist_${artistId}`;

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    const baseUrl = resp.finalUrl || url;
    const re = /href=["'](\/pages\/\d+\/\d+\.shtml)["'][^>]*track-link/gi;
    let m = re.exec(resp.text);
    while (m !== null) {
      const resolved = resolveRelativeUrl(baseUrl, m[1]);
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        links.push({ url: resolved });
      }
      m = re.exec(resp.text);
    }

    if (links.length === 0) {
      throw new Error("no tracks found for zaycev artist");
    }
    return { packageName, links };
  },
});
