import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://[a-z0-9-]+\\.tistory\\.com/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "tistory",
    name: "Tistory",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid tistory url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("tistory post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`tistory returned HTTP ${resp.status}`);
    }

    const titleMatch = /<title>[^"/]+ :: ([^<>"]+)<\/title>/i.exec(resp.text);
    const packageName = titleMatch
      ? decodeHtmlEntities(titleMatch[1]).trim()
      : ctx.html.select(resp.text, "title")[0]?.text.trim();

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    for (const img of ctx.html.select(
      resp.text,
      ".imageblock img[src], figure.imageblock img[src]",
    )) {
      const src = img.attrs.src?.trim();
      if (!src || !/^https?:\/\//i.test(src) || seen.has(src)) {
        continue;
      }
      seen.add(src);
      links.push({ url: decodeHtmlEntities(src) });
    }

    if (links.length === 0) {
      throw new Error("no images found in tistory post");
    }

    return {
      packageName: packageName && packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
