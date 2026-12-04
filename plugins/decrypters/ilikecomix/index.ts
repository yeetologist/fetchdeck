import { decodeHtmlEntities, resolveRelativeUrl, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?ilikecomix\\.com/(?:allporn/comics/[\\w-]+/[\\w-]+/?|manga/c/[\\w-]+(?:/[\\w-]+/?|/)?|[\\w-]+/[\\w-]+/?(?:page/\\d+/?)?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const PATTERN_1 = /^\/allporn\/comics\/([\w-]+)\/([\w-]+)\/?/i;
const PATTERN_2 = /^\/manga\/c\/([\w-]+)(?:\/([\w-]+)\/?|\/)?/i;
const PATTERN_3 = /^\/([\w-]+)\/([\w-]+)\/?/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "ilikecomix",
    name: "IlikeComix",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid ilikecomix url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("ilikecomix comic not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`ilikecomix returned HTTP ${resp.status}`);
    }

    const baseUrl = resp.finalUrl || url;
    const path = splitOriginAndPath(baseUrl)?.path ?? "/";
    const p1 = PATTERN_1.exec(path);
    const p2 = PATTERN_2.exec(path);
    const p3 = PATTERN_3.exec(path);

    let rawTitle: string | undefined;
    const rawImages: string[] = [];

    if (p1) {
      rawTitle = /"headline":\s*"([^"]+)"/.exec(resp.text)?.[1];
      for (const m of resp.text.matchAll(/img\s+id="image-\d+"\s+src="([^"]+)"/gi)) {
        rawImages.push(m[1]);
      }
    } else if (p2) {
      rawTitle = /property="og:title"\s+content="([^"]+)"/i.exec(resp.text)?.[1];
      const extra = /src="(https?:\/\/[^"]+)"\s+id="image-0"/i.exec(resp.text)?.[1];
      if (extra) {
        rawImages.push(extra);
      }
      for (const m of resp.text.matchAll(/id="image-\d+"\s+data-src="([^"]+)"/gi)) {
        rawImages.push(m[1]);
      }
    } else {
      rawTitle = /property="og:title"\s+content="([^"]+)"/i.exec(resp.text)?.[1];
      for (const m of resp.text.matchAll(/\/ImageObject"\s+data-pswp-src="(https?:\/\/[^"]+)"/gi)) {
        rawImages.push(m[1]);
      }
      if (rawImages.length === 0) {
        for (const m of resp.text.matchAll(/data-pswp-src="(https?:\/\/[^"]+)"/gi)) {
          rawImages.push(m[1]);
        }
      }
      if (rawImages.length === 0) {
        for (const m of resp.text.matchAll(
          /<template\s+data-pswp-cascade-image><img[^>]+src="(https?:\/\/[^"]+)"/gi,
        )) {
          rawImages.push(m[1]);
        }
      }
    }

    const fallbackSlug = p1?.[2] ?? p2?.[2] ?? p3?.[1] ?? "comic";
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle)
          .trim()
          .replace(/\s*-\s*Porn Comics\s*\|\s*Ilike Comix$/i, "")
          .trim()
      : fallbackSlug.replace(/-/g, " ").trim();

    const links: string[] = [];
    const seen = new Set<string>();
    for (const img of rawImages) {
      const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(img).trim());
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        links.push(resolved);
      }
    }

    if (links.length === 0 && p2 && !p2[2]) {
      const bookSlug = p2[1].toLowerCase();
      for (const m of resp.text.matchAll(
        new RegExp(`href="(https?://[^"]*/manga/c/${bookSlug}/[\\w-]+/?)"`, "gi"),
      )) {
        const chUrl = decodeHtmlEntities(m[1]).trim();
        if (!seen.has(chUrl)) {
          seen.add(chUrl);
          links.push(chUrl);
        }
      }
    }

    if (links.length === 0) {
      throw new Error("ilikecomix page has no images");
    }

    return {
      packageName: packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
