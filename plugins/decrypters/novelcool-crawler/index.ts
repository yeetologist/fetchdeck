import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const CHAPTER_PATTERN =
  "^https?://(?:\\w+\\.)?novelcool\\.com/chapter/([A-Za-z0-9\\-]+)/(\\d+)/?(?:[/?#].*)?$";
const NOVEL_PATTERN = "^https?://(?:\\w+\\.)?novelcool\\.com/novel/([\\w\\-]+)\\.html(?:[/?#].*)?$";
const CHAPTER_RE = new RegExp(CHAPTER_PATTERN, "i");
const NOVEL_RE = new RegExp(NOVEL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "novelcool-crawler",
    name: "NovelCool Crawler",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [CHAPTER_PATTERN, NOVEL_PATTERN],
  },

  canHandle(url: string): boolean {
    return CHAPTER_RE.test(url) || NOVEL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url, {
      headers: { "Accept-Language": "en" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || /<title>\s*404 Not Found/i.test(resp.text)) {
      throw new Error("novelcool page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`novelcool returned HTTP ${resp.status}`);
    }
    const baseUrl = resp.finalUrl || url;

    const chapterMatch = CHAPTER_RE.exec(url);
    if (chapterMatch) {
      const slug = chapterMatch[1];
      const chapterId = chapterMatch[2];
      const seriesRaw =
        /class=["']ifont-arrow-left ifont-white ifont-small["']><\/span>([^<]+)<\/a>/i.exec(
          resp.text,
        )?.[1];
      const series = seriesRaw ? decodeHtmlEntities(seriesRaw).trim() : undefined;
      const chapNum =
        /(?:Chapter|Cap-tulo|Capitulo)-([0-9-]+)/i.exec(url)?.[1]?.replace(/-/g, ".") ?? chapterId;

      const seen = new Set<string>();
      const links: DecryptedLink[] = [];
      const optRe = /<option[^>]*value=["'](https?:\/\/[^"']+)["'][^>]*>\d+\/\d+<\/option>/gi;
      let m = optRe.exec(resp.text);
      while (m !== null) {
        const pageUrl = decodeHtmlEntities(m[1]).trim();
        if (!seen.has(pageUrl)) {
          seen.add(pageUrl);
          links.push({ url: pageUrl });
        }
        m = optRe.exec(resp.text);
      }
      if (links.length === 0) {
        throw new Error("no pages found in novelcool chapter");
      }
      return {
        packageName: series ? `${series} - ${chapNum}` : slug.replace(/-/g, " ").trim(),
        links,
      };
    }

    const novelMatch = NOVEL_RE.exec(url);
    if (!novelMatch) {
      throw new Error("invalid novelcool url");
    }
    const seriesRaw = /BOOK_NAME\s*=\s*["']([^"']+)["']/i.exec(resp.text)?.[1];
    const packageName = seriesRaw
      ? decodeHtmlEntities(seriesRaw).trim()
      : novelMatch[1].replace(/-/g, " ").trim();

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    const cover = /BOOK_COVER\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1];
    if (cover) {
      seen.add(cover);
      links.push({ url: cover, filename: `${packageName}.jpg` });
    }
    for (const anchor of ctx.html.select(resp.text, "a[href]")) {
      const href = anchor.attrs.href?.trim();
      if (!href) {
        continue;
      }
      const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
      if (resolved && CHAPTER_RE.test(resolved) && !seen.has(resolved)) {
        seen.add(resolved);
        links.push({ url: resolved });
      }
    }
    if (links.length === 0) {
      throw new Error("no chapters found on novelcool");
    }
    return { packageName, links };
  },
});
