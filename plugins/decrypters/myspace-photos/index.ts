import { decodeHtmlEntities } from "../../lib/common.ts";
import { type DecryptedLink, defineDecrypterPlugin } from "../../sdk/index.ts";

const PHOTOS_URL_RE = /^https?:\/\/(?:www\.)?myspace\.com\/([^/?#]+)\/photos/i;
const ITEM_RE = /<li[^>]*class="[^"]*item media photo[^"]*"[^>]*>[\s\S]*?<\/li>/g;

interface PhotoItem {
  readonly id: string;
  readonly url: string;
  readonly title?: string;
}

function attributes(block: string): PhotoItem | null {
  const id = /data-photoId\s*=\s*"(\d+)"/.exec(block)?.[1];
  const url = /data-image-url\s*=\s*"(https?:\/\/[^"]+)"/.exec(block)?.[1];
  if (!id || !url) {
    return null;
  }
  const title = /data-title\s*=\s*"([^"]+)"/.exec(block)?.[1];
  return { id, url, title: title ? decodeHtmlEntities(title).trim() : undefined };
}

/** `…/300x300.jpg` thumbnails become the full-size `…/full.jpg` of the same photo. */
function fullSize(url: string): string {
  return url.replace(/\/\d+x\d+\.jpg$/i, "/full.jpg");
}

function sequence(index: number): string {
  return String(index).padStart(4, "0");
}

/** Public photo stream of a myspace profile (`myspace.com/<user>/photos`). */
export default defineDecrypterPlugin({
  manifest: {
    id: "myspace-photos",
    name: "Myspace Photos",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?myspace\\.com/[^/?#]+/photos.*$"],
  },

  canHandle(url: string): boolean {
    return PHOTOS_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const username = PHOTOS_URL_RE.exec(url)?.[1];
    if (!username) {
      throw new Error("invalid myspace photos url");
    }
    const resp = await ctx.http.fetch(url);
    if (resp.status === 404) {
      throw new Error("myspace profile not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`myspace returned HTTP ${resp.status}`);
    }
    // shortcut: first page only; the stream paginates through `POST /ajax/<user>/photosStream`.
    const items = [...resp.text.matchAll(ITEM_RE)]
      .map((match) => attributes(match[0]))
      .filter((item): item is PhotoItem => item !== null);
    if (items.length === 0) {
      throw new Error("no photos found on this myspace profile");
    }
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    for (const item of items) {
      if (seen.has(item.id)) {
        continue;
      }
      seen.add(item.id);
      const suffix = item.title && item.title.length > 0 ? `_${item.title}` : "";
      links.push({
        url: fullSize(item.url),
        filename: `${username}_${sequence(links.length + 1)}${suffix}.jpg`,
      });
    }
    return { packageName: username, links };
  },
});
