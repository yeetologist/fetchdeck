import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ALBUM_BASE = "https://fileditchalbums.st";
const ALBUM_URL_PATTERN =
  "^https?://(?:www\\.)?fileditchalbums\\.st/([A-Za-z0-9_-]{6,})(?:[/?#].*)?$";
const ALBUM_URL_RE = new RegExp(ALBUM_URL_PATTERN, "i");
const MAX_PAGES = 100;

const EXCLUDED_PATHS = new Set(["account", "static", "login", "register", "privacy", "terms"]);

function extractAlbumId(url: string): string | null {
  const match = ALBUM_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const id = match[1];
  if (EXCLUDED_PATHS.has(id.toLowerCase())) {
    return null;
  }
  return id;
}

function isAlbumChallenge(resp: HttpResponse): boolean {
  if (isChallenge(resp)) {
    return true;
  }
  return (
    resp.text.includes("verifying-overlay") ||
    resp.text.includes("Verifying your browser") ||
    resp.text.includes("WebAssembly (WASM)")
  );
}

function extractAlbumTitle(ctx: HostContext, html: string, fallback: string): string {
  const h1 = ctx.html.select(html, "h1.title")[0]?.text.trim();
  if (h1) {
    return h1;
  }
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  if (ogTitle) {
    return ogTitle;
  }
  const title = ctx.html.select(html, "title")[0]?.text.trim();
  if (title) {
    const cleaned = title.replace(/\s*[·-]\s*FileDitch Albums$/i, "").trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return fallback;
}

function hasNextPage(ctx: HostContext, html: string, nextPage: number): boolean {
  const pageParam = new RegExp(`[?&]p=${nextPage}(?:&|$)`);
  for (const link of ctx.html.select(html, 'a[rel="next"]')) {
    const href = link.attrs.href;
    if (href && pageParam.test(href)) {
      return true;
    }
  }
  return false;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "fileditch-album",
    name: "FileDitch Album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [ALBUM_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractAlbumId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const albumId = extractAlbumId(url);
    if (!albumId) {
      throw new Error("invalid fileditch album url");
    }

    const baseUrl = `${ALBUM_BASE}/${albumId}`;
    let packageName: string | undefined;
    const seenUrls = new Set<string>();
    const links: DecryptedLink[] = [];

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const pageUrl = page === 1 ? baseUrl : `${baseUrl}?p=${page}`;
      const resp = await ctx.http.fetch(pageUrl, {
        headers: { "User-Agent": BROWSER_UA },
      });
      if (isAlbumChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404) {
        if (page === 1) {
          throw new Error("album not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`fileditch album returned HTTP ${resp.status}`);
      }

      if (!packageName) {
        packageName = extractAlbumTitle(ctx, resp.text, albumId);
      }

      const prevCount = links.length;
      for (const card of ctx.html.select(resp.text, "article.card")) {
        const cls = card.attrs.class ?? "";
        if (/\bgone\b/i.test(cls)) {
          continue;
        }
        const nameLink = ctx.html.select(card.html, "a.name")[0];
        const rawHref = nameLink?.attrs.href?.trim();
        if (!rawHref) {
          continue;
        }
        const itemUrl = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(rawHref));
        if (!itemUrl || seenUrls.has(itemUrl)) {
          continue;
        }
        seenUrls.add(itemUrl);

        const filename = nameLink.text.trim() || nameLink.attrs.title?.trim() || undefined;
        const sizeText = ctx.html.select(card.html, "span.size")[0]?.text;
        links.push({
          url: itemUrl,
          filename,
          sizeBytes: parseHumanSize(sizeText),
        });
      }

      if (links.length === prevCount || !hasNextPage(ctx, resp.text, page + 1)) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in album");
    }

    return {
      packageName: packageName ?? albumId,
      links,
    };
  },
});
