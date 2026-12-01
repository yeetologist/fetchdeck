import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?media\\.ccc\\.de/(v|c)/[A-Za-z0-9_-]+";
const URL_RE = new RegExp(URL_PATTERN, "i");

function videoLinks(html: string): DecryptedLink[] {
  const sized = [
    ...html.matchAll(
      /class="[^"]*\bdownload\b[^"]*"\s+href="(https?:\/\/[^"]+)"[^>]*>(?:(?!href=")[\s\S])*?<span class="size">([^<]+)<\/span>/g,
    ),
  ].map((m) => ({ url: decodeHtmlEntities(m[1]), sizeBytes: parseHumanSize(m[2]) }));
  if (sized.length > 0) {
    return sized;
  }
  const plain = [...html.matchAll(/class="[^"]*\bdownload\b[^"]*"\s+href="(https?:\/\/[^"]+)"/g)];
  const found =
    plain.length > 0
      ? plain
      : [...html.matchAll(/href="(https?:\/\/[^"]+\.(?:webm|mp4|mp3|opus))"/g)];
  return found.map((m) => decodeHtmlEntities(m[1]));
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mediaccc",
    name: "media.ccc.de",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404) {
      throw new Error("media.ccc.de page not found");
    }
    if (URL_RE.exec(url)?.[1].toLowerCase() === "c") {
      const base = page.finalUrl || url;
      return [...page.text.matchAll(/<a href="(\/v\/.*?)">/g)]
        .map((m) => resolveRelativeUrl(base, m[1]))
        .filter((u): u is string => u !== null);
    }
    const title = /<meta content="([^"]*?)"\s*property="og:title">/.exec(page.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title) : undefined,
      links: videoLinks(page.text),
    };
  },
});
