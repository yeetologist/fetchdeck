import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const ITEM_URL_RE = /^https?:\/\/(?:www\.)?ebay\.[a-z.]+\/itm\/(\d+)(?:[/?#].*)?$/i;

const MAX_IMAGE_RE = /"maxImageUrl":"([^"]+)"/g;
const ZOOM_IMAGE_RE = /"ZOOM_GUID","URL":"(https?:\/\/[^"]+)"/g;
const CAROUSEL_IMAGE_RE =
  /<div\s*class\s*=\s*"ux-image-carousel-item[^>]*>\s*<img[^>]*src\s*=\s*(https?[^" >]+)/g;

/** Media URLs inside the page JSON arrive escaped (`\/` and `\u002F`). */
function unescapeUrl(raw: string): string {
  return raw
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\\//g, "/");
}

function firstColumn(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1]);
}

/** Carousel slides list the same image in up to four sizes; the size is the trailing height. */
function bestImageLinks(page: string): string[] {
  let links = firstColumn(page, MAX_IMAGE_RE);
  if (links.length === 0) {
    links = firstColumn(page, ZOOM_IMAGE_RE);
  }
  if (links.length === 0) {
    links = firstColumn(page, CAROUSEL_IMAGE_RE);
  }
  const decoded = [...new Set(links.map((link) => unescapeUrl(link)))];

  let highestHeight = -1;
  for (const link of decoded) {
    const height = Number.parseInt(/(\d+)\.jpg$/i.exec(link)?.[1] ?? "", 10);
    if (Number.isFinite(height) && height > highestHeight) {
      highestHeight = height;
    }
  }
  if (highestHeight === -1) {
    return decoded;
  }
  return decoded.filter(
    (link) => Number.parseInt(/(\d+)\.jpg$/i.exec(link)?.[1] ?? "", 10) === highestHeight,
  );
}

function pageTitle(page: string): string | undefined {
  const raw = /<title>([^<]+?)<\/title>/i.exec(page)?.[1];
  if (!raw) {
    return undefined;
  }
  // The tail names the marketplace ("| eBay Germany"), never part of the listing title.
  const title = decodeHtmlEntities(raw)
    .trim()
    .replace(/\s*\| eBay\.\w+$/, "")
    .trim();
  return title.length > 0 ? title : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ebay",
    name: "eBay",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?ebay\\.[a-z.]+/itm/\\d+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return ITEM_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const articleId = ITEM_URL_RE.exec(url)?.[1];
    if (!articleId) {
      throw new Error("invalid ebay item url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
      throw new Error("listing not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`ebay returned HTTP ${resp.status}`);
    }

    const images = bestImageLinks(resp.text);
    if (images.length === 0) {
      throw new Error("listing not found");
    }

    // shortcut: numbered suffixes instead of a hash of the URL; rename only if order stability matters.
    const links = images.map((image, index) => ({
      url: image,
      filename: `${articleId}_${index + 1}.jpg`,
    }));

    return {
      packageName: pageTitle(resp.text) ?? articleId,
      links,
    };
  },
});
