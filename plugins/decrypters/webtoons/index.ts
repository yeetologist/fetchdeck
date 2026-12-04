import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?webtoons\\.com/[a-z\\-]+/[^/]+/[^/]+/(?:[^/]+/viewer\\?title_no=(\\d+)&episode_no=(\\d+)|list\\?title_no=(\\d+))(?:&.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const GDPR_COOKIE = "pagGDPR=true; atGDPR=AD_CONSENT; needGDPR=false";
const MAX_PAGES = 50;

function filenameFromImageUrl(imgUrl: string, index: number): string {
  const pathMatch = /^https?:\/\/[^/]+([^?#]*)/i.exec(imgUrl);
  const path = pathMatch?.[1] ?? "";
  const base = path.slice(path.lastIndexOf("/") + 1) || "page.jpg";
  const prefix = String(index).padStart(4, "0");
  return `${prefix}_${base}`;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "webtoons",
    name: "WEBTOON",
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
      throw new Error("invalid webtoons url");
    }
    const titleNo = match[1] ?? match[3];
    const episodeNo = match[2];

    const resp = await ctx.http.fetch(url, {
      headers: { Cookie: GDPR_COOKIE },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
      throw new Error("webtoons page not found");
    }
    if (resp.status === 429) {
      throw new Error("webtoons rate limit exceeded");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`webtoons returned HTTP ${resp.status}`);
    }

    const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"][content]')[0]?.attrs
      .content;
    if (ogTitle && /\(\s*locked\)/i.test(ogTitle)) {
      throw new Error("webtoons episode is locked");
    }
    const rawTitle = ogTitle ?? ctx.html.select(resp.text, "title")[0]?.text;
    const packageName = rawTitle
      ? decodeHtmlEntities(decodeHtmlEntities(rawTitle)).trim()
      : undefined;

    if (episodeNo) {
      const links: DecryptedLink[] = [];
      let index = 0;
      for (const img of ctx.html.select(resp.text, "img._images[data-url]")) {
        const imgUrl = img.attrs["data-url"]?.trim();
        if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) {
          continue;
        }
        index += 1;
        links.push({
          url: decodeHtmlEntities(imgUrl),
          filename: filenameFromImageUrl(imgUrl, index),
        });
      }
      if (links.length === 0) {
        throw new Error("no episode images found on webtoons");
      }
      return { packageName, links };
    }

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let currentHtml = resp.text;
    const baseListUrl = url.replace(/[&?]page=\d+/gi, "");

    for (let page = 1; page <= MAX_PAGES; page++) {
      let added = 0;
      for (const item of ctx.html.select(currentHtml, "li[id^='episode_']")) {
        const anchor = ctx.html.select(item.html, "a[href]")[0];
        const href = anchor?.attrs.href?.trim();
        if (!href?.includes(`title_no=${titleNo}`)) {
          continue;
        }
        const subj = ctx.html.select(item.html, "span.subj")[0]?.text ?? "";
        if (/locked\)/i.test(subj)) {
          continue;
        }
        const episodeUrl = decodeHtmlEntities(href);
        if (seen.has(episodeUrl)) {
          continue;
        }
        seen.add(episodeUrl);
        links.push({ url: episodeUrl });
        added += 1;
      }

      if (added === 0 || !currentHtml.includes(`page=${page + 1}`)) {
        break;
      }
      const nextUrl = `${baseListUrl}&page=${page + 1}`;
      const nextResp = await ctx.http.fetch(nextUrl, {
        headers: { Cookie: GDPR_COOKIE },
      });
      if (isChallenge(nextResp)) {
        throw blockedError();
      }
      if (nextResp.status < 200 || nextResp.status >= 300) {
        break;
      }
      currentHtml = nextResp.text;
    }

    if (links.length === 0) {
      throw new Error("no unlocked episodes found on webtoons");
    }
    return { packageName, links };
  },
});
