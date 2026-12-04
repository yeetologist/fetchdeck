import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?pimpandhost\\.com/album/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 100;
const PER_PAGE = 100;

export default defineDecrypterPlugin({
  manifest: {
    id: "pimpandhost-album",
    name: "PimpAndHost Albums",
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
      throw new Error("invalid pimpandhost album url");
    }
    const albumId = match[1];
    const baseUrl = `https://pimpandhost.com/album/${albumId}`;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let packageName = albumId;

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const pageUrl = `${baseUrl}?page=${page}&per-page=${PER_PAGE}`;
      const resp = await ctx.http.fetch(pageUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || />\s*Album not found/i.test(resp.text)) {
        throw new Error("pimpandhost album not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`pimpandhost album returned HTTP ${resp.status}`);
      }

      if (page === 1) {
        const title = /album-name"[^>]*>\s*<span>([^<]+)<\/span>/i.exec(resp.text)?.[1];
        if (title) {
          packageName = decodeHtmlEntities(title).trim() || albumId;
        }
      }

      const filenames: string[] = [];
      for (const m of resp.text.matchAll(/data-filename="([^"]+)"/gi)) {
        filenames.push(decodeHtmlEntities(m[1]).trim());
      }
      const sizes: number[] = [];
      for (const m of resp.text.matchAll(/data-filename=[^>]*data-size="(\d+)"/gi)) {
        sizes.push(Number.parseInt(m[1], 10));
      }

      const pageLinks: string[] = [];
      for (const m of resp.text.matchAll(/(\/image\/\d+)"/gi)) {
        const path = m[1];
        if (!seen.has(path)) {
          seen.add(path);
          pageLinks.push(path);
        }
      }

      if (pageLinks.length === 0) {
        break;
      }

      const finalUrl = resp.finalUrl || pageUrl;
      const hasNames = filenames.length === pageLinks.length;
      const hasSizes = sizes.length === pageLinks.length;
      for (let i = 0; i < pageLinks.length; i += 1) {
        const resolved = resolveRelativeUrl(finalUrl, pageLinks[i]);
        if (!resolved) {
          continue;
        }
        links.push({
          url: resolved,
          filename: hasNames ? filenames[i] : undefined,
          sizeBytes: hasSizes && Number.isFinite(sizes[i]) ? sizes[i] : undefined,
        });
      }

      if (pageLinks.length < PER_PAGE) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no images found in pimpandhost album");
    }

    return { packageName, links };
  },
});
