import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const INDEX_URL_RE =
  /^https?:\/\/(?:www\.)?imdb\.com\/(?:(?:name|title)\/(?:nm|tt)\d+\/(?:mediaindex|videogallery)|media\/index\/rg\d+)/i;
const OWNER_RE = /itemprop='url'>([^<>"]*?)<\/a>/i;
const VIDEO_ANCHOR_RE = /<a\b[^>]*href="([^"]*(?:video\/imdb|videoplayer)\/vi\d+[^"]*)"/g;
const PHOTO_ANCHOR_RE = /<a\b[^>]*href="([^"]*mediaviewer\/rm\d+[^"]*)"[^>]*>/g;

function pageCount(page: string): number {
  let max = 1;
  for (const match of page.matchAll(/\?page=(\d+)&ref_=/g)) {
    const value = Number.parseInt(match[1], 10);
    if (Number.isFinite(value) && value > max) {
      max = value;
    }
  }
  return max;
}

function pageUrl(base: string, index: number): string {
  return index === 1 ? base : `${base}?page=${index}`;
}

function videoLinks(page: string) {
  const paths = [...page.matchAll(VIDEO_ANCHOR_RE)].map((match) => match[1].split("?")[0]);
  return [...new Set(paths)].map((path) => ({ url: `https://www.imdb.com${path}` }));
}

function photoLinks(page: string, packageName: string) {
  const links: { url: string; filename?: string }[] = [];
  const seen = new Set<string>();
  for (const match of page.matchAll(PHOTO_ANCHOR_RE)) {
    const path = match[1].split("?")[0].replace(/\/$/, "");
    const url = `https://www.imdb.com${path}`;
    if (seen.has(url)) {
      continue;
    }
    seen.add(url);
    const id = /mediaviewer\/rm(\d+)/.exec(path)?.[1] ?? "";
    const subtitle = decodeHtmlEntities(/title="([^"]*)"/.exec(match[0])?.[1] ?? "").trim();
    links.push({
      url,
      filename:
        subtitle.length > 0 ? `${packageName}_${id}_${subtitle}.jpg` : `${packageName}_${id}.jpg`,
    });
  }
  return links;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imdb-media",
    name: "IMDb Media Index",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?imdb\\.com/(?:(?:name|title)/(?:nm|tt)\\d+/(?:mediaindex|videogallery)|media/index/rg\\d+)",
    ],
  },

  canHandle(url: string): boolean {
    return INDEX_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const first = await ctx.http.fetch(url);
    if (isChallenge(first)) {
      throw blockedError();
    }
    if (
      first.status === 404 ||
      first.status === 410 ||
      first.text.includes('id="no_content"') ||
      first.text.includes('class="ilm_notice"')
    ) {
      throw new Error("media index not found");
    }
    if (first.status < 200 || first.status >= 300) {
      throw new Error(`imdb returned HTTP ${first.status}`);
    }

    const owner = OWNER_RE.exec(first.text)?.[1];
    const packageName = decodeHtmlEntities(owner?.trim() ?? "").trim() || `imdb.com - ${url}`;
    const isVideoGallery = /videogallery/i.test(url);

    const links: { url: string; filename?: string }[] = [];
    let page = first;
    const pages = pageCount(first.text);
    for (let index = 1; index <= pages; index++) {
      if (index > 1) {
        page = await ctx.http.fetch(pageUrl(url, index));
        if (page.status < 200 || page.status >= 300) {
          break;
        }
      }
      const found = isVideoGallery ? videoLinks(page.text) : photoLinks(page.text, packageName);
      links.push(...found);
    }

    if (links.length === 0) {
      throw new Error("media index has no entries");
    }
    return { packageName, links };
  },
});
