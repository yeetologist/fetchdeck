import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const ALBUM_PATTERN = "^https?://(?:www\\.)?erome\\.com/a/([A-Za-z0-9]+)(?:[/?#].*)?$";
const PROFILE_PATTERN =
  "^https?://(?:www\\.)?erome\\.com/([\\w-]+)(?:\\?page=(\\d+))?(?:[/?#].*)?$";
const ALBUM_RE = new RegExp(ALBUM_PATTERN, "i");
const PROFILE_RE = new RegExp(PROFILE_PATTERN, "i");
const MAX_PROFILE_PAGES = 20;

export default defineDecrypterPlugin({
  manifest: {
    id: "erome",
    name: "Erome",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [ALBUM_PATTERN, PROFILE_PATTERN],
  },

  canHandle(url: string): boolean {
    return ALBUM_RE.test(url) || PROFILE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const normalized = url.replace(/^http:\/\//i, "https://");
    const albumMatch = ALBUM_RE.exec(normalized);

    if (albumMatch) {
      const albumId = albumMatch[1];
      const resp = await ctx.http.fetch(normalized);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("album not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`erome returned HTTP ${resp.status}`);
      }

      const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content;
      const h1Title = ctx.html.select(resp.text, ".page-content h1, h1")[0]?.text;
      const title = decodeHtmlEntities((ogTitle || h1Title || "").trim());
      const uploader = ctx.html.select(resp.text, "#user_name")[0]?.text.trim();

      const seen = new Set<string>();
      const links: DecryptedLink[] = [];
      for (const group of ctx.html.select(resp.text, "div.media-group")) {
        for (const img of ctx.html.select(group.html, "img.img[data-src]")) {
          const src = img.attrs["data-src"]?.trim();
          if (src && !seen.has(src)) {
            seen.add(src);
            links.push(src);
          }
        }
        for (const source of ctx.html.select(group.html, "source[src]")) {
          const src = source.attrs.src?.trim();
          if (src && !seen.has(src)) {
            seen.add(src);
            links.push(src);
          }
        }
      }

      if (links.length === 0) {
        throw new Error("no media found in erome album");
      }

      const packageName =
        uploader && title
          ? `${uploader} - ${albumId} - ${title}`
          : title
            ? `${albumId} - ${title}`
            : albumId;
      return { packageName, links };
    }

    const profileMatch = PROFILE_RE.exec(normalized);
    if (!profileMatch) {
      throw new Error("invalid erome url");
    }
    const username = profileMatch[1];
    const startPage = profileMatch[2] ? Number.parseInt(profileMatch[2], 10) : 1;
    const singlePageOnly = profileMatch[2] !== undefined;

    const seen = new Set<string>();
    const links: string[] = [];
    let currentUrl = normalized;

    for (let page = startPage; page < startPage + MAX_PROFILE_PAGES; page += 1) {
      const resp = await ctx.http.fetch(currentUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (page === startPage) {
          throw new Error("profile not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`erome profile returned HTTP ${resp.status}`);
      }
      if (resp.text.includes("<p>No albums</p>")) {
        break;
      }

      let addedThisPage = 0;
      for (const anchor of ctx.html.select(resp.text, 'a[href*="/a/"]')) {
        const href = anchor.attrs.href;
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(resp.finalUrl || currentUrl, href);
        if (resolved && ALBUM_RE.test(resolved) && !seen.has(resolved)) {
          seen.add(resolved);
          links.push(resolved);
          addedThisPage += 1;
        }
      }

      if (singlePageOnly || addedThisPage === 0) {
        break;
      }

      const nextPage = page + 1;
      const nextHref = ctx.html.select(resp.text, `a[href*="${username}?page=${nextPage}"]`).at(0)
        ?.attrs.href;
      if (!nextHref) {
        break;
      }
      const nextUrl = resolveRelativeUrl(resp.finalUrl || currentUrl, nextHref);
      if (!nextUrl) {
        break;
      }
      currentUrl = nextUrl;
    }

    if (links.length === 0) {
      throw new Error("no albums found on erome profile");
    }
    return { packageName: username, links };
  },
});
