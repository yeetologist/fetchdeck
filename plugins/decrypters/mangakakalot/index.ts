import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:mangakakalot\\.gg|mangakakalot\\.com)";
const MANGA_PATTERN = `^https?://(?:www\\.)?${HOSTS}/manga[-/]([a-z0-9-]+)(?:[/?#].*)?$`;
const CHAPTER_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:manga/|manga-|chapter/)([\\w-]+)/chapter[-_](\\d+(?:[.-]\\d+)?)(?:[/?#].*)?$`;
const MANGA_RE = new RegExp(MANGA_PATTERN, "i");
const CHAPTER_RE = new RegExp(CHAPTER_PATTERN, "i");
const MAX_API_PAGES = 50;

interface ChaptersApiResponse {
  readonly success?: boolean;
  readonly data?: {
    readonly chapters?: readonly { readonly chapter_slug?: string }[];
    readonly pagination?: { readonly has_more?: boolean };
  };
}

function extFromUrl(rawUrl: string): string {
  const match = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(rawUrl);
  return match ? `.${match[1].toLowerCase()}` : ".jpg";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mangakakalot",
    name: "MangaKakalot",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [CHAPTER_PATTERN, MANGA_PATTERN],
  },

  canHandle(url: string): boolean {
    return CHAPTER_RE.test(url) || MANGA_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const normalized = url
      .replace(/^http:\/\//i, "https://")
      .replace(/mangakakalot\.com/i, "mangakakalot.gg");

    const chapterMatch = CHAPTER_RE.exec(normalized);
    if (chapterMatch) {
      const slug = chapterMatch[1];
      const chapterNum = chapterMatch[2].replace("-", ".");
      const resp = await ctx.http.fetch(normalized);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (
        resp.status === 404 ||
        resp.status === 410 ||
        /class="panel-not-found"/i.test(resp.text)
      ) {
        throw new Error("mangakakalot chapter not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`mangakakalot returned HTTP ${resp.status}`);
      }

      const titleMatch = /<title>\s*([^<]+?)\s+(?:Ch\.|Chapter)[^<]+-\s+/i.exec(resp.text);
      const mangaTitle = titleMatch
        ? decodeHtmlEntities(titleMatch[1]).trim()
        : slug.replace(/-/g, " ").trim();

      const seen = new Set<string>();
      const rawUrls: string[] = [];
      for (const img of ctx.html.select(
        resp.text,
        ".container-chapter-reader img[src], img[loading='lazy'][src]",
      )) {
        const src = img.attrs.src?.trim();
        if (!src || !/^https?:\/\//i.test(src) || seen.has(src)) {
          continue;
        }
        seen.add(src);
        rawUrls.push(decodeHtmlEntities(src));
      }
      if (rawUrls.length === 0) {
        throw new Error("no chapter images found on mangakakalot");
      }

      const pad = Math.max(2, String(rawUrls.length).length);
      const links: DecryptedLink[] = rawUrls.map((imgUrl, idx) => ({
        url: imgUrl,
        filename: `${mangaTitle}_Chapter_${chapterNum}-Page_${String(idx + 1).padStart(pad, "0")}${extFromUrl(imgUrl)}`,
      }));

      return {
        packageName: `${mangaTitle} Chapter ${chapterNum}`,
        links,
      };
    }

    const mangaMatch = MANGA_RE.exec(normalized);
    if (!mangaMatch) {
      throw new Error("invalid mangakakalot url");
    }
    const slug = mangaMatch[1];
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let offset = 0;

    for (let page = 0; page < MAX_API_PAGES; page++) {
      const apiUrl = `https://www.mangakakalot.gg/api/manga/${encodeURIComponent(slug)}/chapters?limit=50&offset=${offset}`;
      const resp = await ctx.http.fetch(apiUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (page === 0) {
          throw new Error("mangakakalot manga not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`mangakakalot api returned HTTP ${resp.status}`);
      }
      const parsed = parseJsonObject<ChaptersApiResponse>(resp.text, "mangakakalot chapters");
      if (!parsed.success || !parsed.data?.chapters) {
        if (page === 0) {
          throw new Error("mangakakalot chapters unavailable");
        }
        break;
      }
      const chapters = parsed.data.chapters;
      let added = 0;
      for (const ch of chapters) {
        const chSlug = ch.chapter_slug?.trim();
        if (!chSlug || seen.has(chSlug)) {
          continue;
        }
        seen.add(chSlug);
        links.push({ url: `https://www.mangakakalot.gg/manga/${slug}/${chSlug}` });
        added += 1;
      }
      if (!parsed.data.pagination?.has_more || added === 0) {
        break;
      }
      offset += chapters.length;
    }

    if (links.length === 0) {
      throw new Error("no chapters found on mangakakalot");
    }
    return {
      packageName: slug.replace(/-/g, " ").trim(),
      links,
    };
  },
});
