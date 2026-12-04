import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  type DecrypterResult,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?lhtranslation\\.net/manga/([a-z0-9-]+)(?:/(chapter-[0-9-]+))?/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "lhtranslation",
    name: "LHTranslation",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url): Promise<DecrypterResult> {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid lhtranslation url");
    }
    const slug = match[1];
    const chapter = match[2];

    if (chapter) {
      const resp = await ctx.http.fetch(url);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("lhtranslation chapter not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`lhtranslation returned HTTP ${resp.status}`);
      }

      const heading = ctx.html.select(resp.text, "h1#chapter-heading, h1")[0]?.text.trim();
      const packageName = heading ? decodeHtmlEntities(heading) : `${slug} ${chapter}`;

      const seen = new Set<string>();
      const links: DecryptedLink[] = [];
      for (const img of ctx.html.select(resp.text, 'img[id^="image-"]')) {
        const rawSrc = img.attrs["data-src"]?.trim() || img.attrs.src?.trim();
        if (!rawSrc) {
          continue;
        }
        const resolved = resolveRelativeUrl(resp.finalUrl || url, decodeHtmlEntities(rawSrc));
        if (!resolved || !/^https?:\/\//i.test(resolved) || seen.has(resolved)) {
          continue;
        }
        seen.add(resolved);
        links.push({ url: resolved });
      }

      if (links.length === 0) {
        throw new Error("no chapter images found on lhtranslation");
      }
      return { packageName, links };
    }

    const mangaBase = `https://lhtranslation.net/manga/${slug}`;
    const pageResp = await ctx.http.fetch(`${mangaBase}/`);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("lhtranslation manga not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`lhtranslation returned HTTP ${pageResp.status}`);
    }

    const title = ctx.html.select(pageResp.text, ".post-title h1, h1")[0]?.text.trim();
    const packageName = title ? decodeHtmlEntities(title) : slug;

    const ajaxResp = await ctx.http.fetch(`${mangaBase}/ajax/chapters/`, {
      method: "POST",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${mangaBase}/`,
      },
    });
    if (isChallenge(ajaxResp)) {
      throw blockedError();
    }
    if (ajaxResp.status < 200 || ajaxResp.status >= 300) {
      throw new Error(`lhtranslation chapters API returned HTTP ${ajaxResp.status}`);
    }

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    for (const anchor of ctx.html.select(ajaxResp.text, "a[href]")) {
      const href = anchor.attrs.href?.trim();
      if (!href || !/\/chapter-[0-9-]+\/?/i.test(href)) {
        continue;
      }
      const resolved = resolveRelativeUrl(`${mangaBase}/`, decodeHtmlEntities(href));
      if (!resolved || seen.has(resolved)) {
        continue;
      }
      seen.add(resolved);
      links.push({ url: resolved });
    }

    if (links.length === 0) {
      throw new Error("no chapters found on lhtranslation");
    }
    return { packageName, links };
  },
});
