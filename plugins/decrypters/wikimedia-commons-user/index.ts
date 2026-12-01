import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const CATEGORY_RE =
  /^https?:\/\/commons\.wikimedia\.org\/wiki\/Category:Pictures_by_User:[A-Za-z0-9\-_]+/i;
const MAX_ITEMS_PER_PAGE = 200;
const MAX_PAGES = 100;

function userName(url: string): string | null {
  return /Category:Pictures_by_User:([A-Za-z0-9\-_]+)/.exec(url)?.[1] ?? null;
}

interface GalleryItem {
  readonly url: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

function parseGallery(html: string): GalleryItem[] {
  const items: GalleryItem[] = [];
  for (const match of html.matchAll(/<li class="gallerybox"[\s\S]*?<\/li>/g)) {
    const box = match[0];
    const name = decodeHtmlEntities(/title="File:([^<>"]*?)"/.exec(box)?.[1] ?? "").trim();
    const href = /"(\/wiki\/File:[^<>"]*?)"/.exec(box)?.[1];
    const size = /(\d+(?:\.\d{1,2})? (?:KB|MB|GB))/.exec(box)?.[1];
    if (!name || !href) {
      continue;
    }
    items.push({
      url: `https://commons.wikimedia.org${href}`,
      filename: name,
      sizeBytes: parseHumanSize(size),
    });
  }
  return items;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "wikimedia-commons-user",
    name: "Wikimedia Commons User Category",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://commons\\.wikimedia\\.org/wiki/Category:Pictures_by_User:[A-Za-z0-9\\-_]+",
    ],
  },

  canHandle(url: string): boolean {
    return CATEGORY_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const user = userName(url);
    if (!user) {
      throw new Error("invalid commons category url");
    }
    const base = `https://commons.wikimedia.org/w/index.php?title=Category:Pictures_by_User:${user}`;
    const links: GalleryItem[] = [];
    const seen = new Set<string>();
    let lastFile = "";
    let total = -1;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const pageUrl = `${base}&filefrom=${encodeURIComponent(lastFile)}`;
      const resp = await ctx.http.fetch(pageUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (page === 1 && resp.status === 404) {
        throw new Error("category not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`commons returned HTTP ${resp.status}`);
      }
      if (total < 0) {
        const rawTotal = /out of ([\d,]+) total/.exec(resp.text)?.[1];
        total = rawTotal ? Number.parseInt(rawTotal.replace(/,/g, ""), 10) : 0;
      }
      const items = parseGallery(resp.text).filter((item) => {
        if (seen.has(item.url)) {
          return false;
        }
        seen.add(item.url);
        return true;
      });
      for (const item of items) {
        links.push(item);
        lastFile = item.url.split("/wiki/File:")[1] ?? lastFile;
      }
      if (items.length < MAX_ITEMS_PER_PAGE || (total > 0 && links.length >= total)) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no files in category");
    }
    return { packageName: user, links };
  },
});
