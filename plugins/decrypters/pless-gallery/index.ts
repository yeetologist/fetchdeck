import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:\\w+\\.)?pless\\.pl/galeria/\\d+/\\d+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IMAGE_RE = /^https?:\/\/gal\.pless\.pl\/[^"'<>]+\.jpe?g(?:[?#][^"'<>]*)?(?:[/?#].*)?$/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "pless-gallery",
    name: "Pless Gallery",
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
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("gallery not found on pless");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pless returned HTTP ${resp.status}`);
    }

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const item of ctx.html.select(resp.text, ".display .item[data-url]")) {
      const imageUrl = (item.attrs["data-url"] ?? "").trim();
      if (!IMAGE_RE.test(imageUrl) || seen.has(imageUrl)) {
        continue;
      }
      seen.add(imageUrl);
      const filename = imageUrl.split("/").pop()?.split(/[?#]/)[0];
      links.push({ url: imageUrl, filename });
    }
    if (links.length === 0) {
      throw new Error("pless gallery has no images");
    }

    const rawTitle = /<title>([^<]*)<\/title>/i.exec(resp.text)?.[1];
    return {
      packageName: rawTitle ? decodeHtmlEntities(rawTitle).trim() : undefined,
      links,
    };
  },
});
