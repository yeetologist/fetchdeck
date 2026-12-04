import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?imagevenue\\.com/(GA[A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 100;

export default defineDecrypterPlugin({
  manifest: {
    id: "imagevenue-gallery",
    name: "ImageVenue Gallery",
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
      throw new Error("invalid imagevenue gallery url");
    }
    const galleryId = match[1];
    let currentUrl = `https://www.imagevenue.com/${galleryId}`;
    let packageName = galleryId;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(currentUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (page === 1) {
          throw new Error("imagevenue gallery not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`imagevenue gallery returned HTTP ${resp.status}`);
      }

      if (page === 1) {
        const titleMatch = /<title>\s*(?:ImageVenue\.com\s*-\s*)?([^<]+?)\s*<\/title>/i.exec(
          resp.text,
        );
        if (titleMatch?.[1]?.trim()) {
          packageName = decodeHtmlEntities(titleMatch[1]).trim();
        }
      }

      const duids = [...resp.text.matchAll(/data-duid=["']([A-Za-z0-9]+)["']/gi)].map((m) => m[1]);
      if (duids.length === 0) {
        break;
      }
      const filenames = [
        ...resp.text.matchAll(/class=["']filename[^"']*["'][^>]*title=["']([^"']+)["']/gi),
      ].map((m) => decodeHtmlEntities(m[1]).trim());
      const sizes = [...resp.text.matchAll(/<span class=["']size["']>([^<]+)<\/span>/gi)].map((m) =>
        parseHumanSize(m[1]),
      );
      const exts = [...resp.text.matchAll(/<span class=["']extension["']>([^<]+)<\/span>/gi)].map(
        (m) => m[1].trim(),
      );

      let added = 0;
      for (let i = 0; i < duids.length; i++) {
        const duid = duids[i];
        if (seen.has(duid)) {
          continue;
        }
        seen.add(duid);
        const filename =
          filenames.length === duids.length
            ? filenames[i]
            : `${duid}.${exts.length === duids.length ? exts[i] : "jpg"}`;
        const sizeBytes = sizes.length === duids.length ? sizes[i] : undefined;
        links.push({
          url: `https://www.imagevenue.com/${duid}`,
          filename,
          sizeBytes,
        });
        added++;
      }

      if (added === 0) {
        break;
      }

      const nextPage = page + 1;
      const nextRe = new RegExp(
        `<a[^>]*class=["']page-link["'][^>]*href=["']([^"']+\\?page=${nextPage})["']`,
        "i",
      );
      const nextHref = nextRe.exec(resp.text)?.[1];
      if (!nextHref) {
        break;
      }
      const resolved = resolveRelativeUrl(
        resp.finalUrl || currentUrl,
        decodeHtmlEntities(nextHref),
      );
      if (!resolved) {
        break;
      }
      currentUrl = resolved;
    }

    if (links.length === 0) {
      throw new Error("no images found in imagevenue gallery");
    }
    return { packageName, links };
  },
});
