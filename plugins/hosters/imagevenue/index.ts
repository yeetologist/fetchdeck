import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PAGE_PATTERN = "^https?://(?:www\\.)?imagevenue\\.com/([A-Za-z0-9]+)(?:[/?#].*)?$";
const VIEW_PATTERN =
  "^https?://(?:www\\.)?imagevenue\\.com/view/o/\\?i=[^&]+&h=[^&]+(?:[&#].*)?(?:[/?#].*)?$";
const IMGPHP_PATTERN =
  "^https?://img\\d+\\.imagevenue\\.com/img\\.php\\?(?:loc=[^&]+&)?image=.+(?:[/?#].*)?$";
const THUMB_OLD_PATTERN =
  "^https?://(img\\d+)\\.imagevenue\\.com/(loc\\d+)/th_(\\d+[^/?#]+)(?:[/?#].*)?$";
const THUMB_NEW_PATTERN =
  "^https?://cdn-thumbs\\.imagevenue\\.com/[^/]+/[^/]+/[^/]+/([A-Z0-9]+)_t\\.jpg(?:[/?#].*)?$";
const CDN_IMG_PATTERN =
  "^https?://cdn-images\\.imagevenue\\.com/[^/]+/[^/]+/[^/]+/([A-Za-z0-9]+)[^/?#]*\\.(?:png|jpe?g)(?:[/?#].*)?$";
const CDNO_PATTERN =
  "^https?://cdno-data\\.imagevenue\\.com/html\\.([^/]+)/upload\\d+/loc\\d+/([^/?#]+\\.(?:png|jpe?g))(?:[/?#].*)?$";

const PAGE_RE = new RegExp(PAGE_PATTERN, "i");
const VIEW_RE = new RegExp(VIEW_PATTERN, "i");
const IMGPHP_RE = new RegExp(IMGPHP_PATTERN, "i");
const THUMB_OLD_RE = new RegExp(THUMB_OLD_PATTERN, "i");
const THUMB_NEW_RE = new RegExp(THUMB_NEW_PATTERN, "i");
const CDN_IMG_RE = new RegExp(CDN_IMG_PATTERN, "i");
const CDNO_RE = new RegExp(CDNO_PATTERN, "i");

const RESERVED = new Set([
  "login",
  "register",
  "signup",
  "tos",
  "privacy",
  "dmca",
  "contact",
  "upload",
  "auth",
  "host",
]);

function normalizeContentUrl(url: string): string | null {
  const thumbOld = THUMB_OLD_RE.exec(url);
  if (thumbOld) {
    return `https://www.imagevenue.com/view/o/?i=${encodeURIComponent(thumbOld[3])}&h=${encodeURIComponent(thumbOld[1])}`;
  }
  const thumbNew = THUMB_NEW_RE.exec(url);
  if (thumbNew) {
    return `https://www.imagevenue.com/${thumbNew[1]}`;
  }
  const cdnImg = CDN_IMG_RE.exec(url);
  if (cdnImg) {
    return `https://www.imagevenue.com/${cdnImg[1]}`;
  }
  const cdno = CDNO_RE.exec(url);
  if (cdno) {
    return `https://www.imagevenue.com/view/o/?i=${encodeURIComponent(cdno[2])}&h=${encodeURIComponent(cdno[1])}`;
  }
  if (VIEW_RE.test(url) || IMGPHP_RE.test(url)) {
    return url;
  }
  const page = PAGE_RE.exec(url);
  if (page) {
    const id = page[1];
    if (/^GA/i.test(id) || RESERVED.has(id.toLowerCase())) {
      return null;
    }
    return `https://www.imagevenue.com/${id}`;
  }
  return null;
}

async function fetchImageVenue(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; imageUrl: string; filename: string }> {
  const contentUrl = normalizeContentUrl(url);
  if (!contentUrl) {
    return { found: false };
  }

  let resp = await ctx.http.fetch(contentUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.status === 500 ||
    /This image does not exist on this server|<title>404 Not Found<\/title>/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imagevenue returned HTTP ${resp.status}`);
  }

  if (/Continue to your image|Continue to ImageVenue/i.test(resp.text)) {
    resp = await ctx.http.fetch(contentUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
      return { found: false };
    }
  }

  const imageUrl =
    ctx.html.select(resp.text, '[data-toggle="full"] img[src]')[0]?.attrs.src ??
    ctx.html.select(resp.text, "img#main-image[src]")[0]?.attrs.src ??
    /data-toggle=["']full["']>\s*<img[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1];
  if (!imageUrl || /\/no_image\.jpg$/i.test(imageUrl)) {
    return { found: false };
  }

  const titleMatch = /<title>\s*(?:ImageVenue\.com\s*-\s*)?([^<]+?)\s*<\/title>/i.exec(resp.text);
  const alt = ctx.html.select(resp.text, "img#main-image[alt]")[0]?.attrs.alt;
  const rawName = titleMatch?.[1]?.trim() || alt?.trim();
  const filename = rawName
    ? decodeHtmlEntities(rawName)
    : decodeURIComponent(imageUrl.slice(imageUrl.lastIndexOf("/") + 1));

  return {
    found: true,
    imageUrl: decodeHtmlEntities(imageUrl).trim(),
    filename,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imagevenue",
    name: "ImageVenue",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      VIEW_PATTERN,
      IMGPHP_PATTERN,
      THUMB_OLD_PATTERN,
      THUMB_NEW_PATTERN,
      CDN_IMG_PATTERN,
      CDNO_PATTERN,
      PAGE_PATTERN,
    ],
  },

  canHandle(url: string): boolean {
    return normalizeContentUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const result = await fetchImageVenue(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchImageVenue(ctx, url);
    if (!result.found) {
      throw new Error("image not found on imagevenue");
    }
    return {
      url: result.imageUrl,
      filename: result.filename,
    };
  },
});
