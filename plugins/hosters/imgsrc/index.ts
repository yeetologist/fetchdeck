import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PHOTO_URL_PATTERN =
  "^https?://(?:www\\.)?imgsrc\\.(?:ru|su|ro)/[^/]+/(\\d+)\\.html(?:[/?#].*)?$";
const PHOTO_URL_RE = new RegExp(PHOTO_URL_PATTERN, "i");
const DEFAULT_COOKIES = "iamlegal=yeah; over18=yeah; lang=en; per_page=48";

function extractImageUrl(baseUrl: string, html: string): string | null {
  const gifMatch = /'big-pic-webp'\)\.srcset='([^']+\.gif)'/i.exec(html);
  if (gifMatch?.[1]) {
    return resolveRelativeUrl(baseUrl, decodeHtmlEntities(gifMatch[1]));
  }
  for (const format of ["jpeg", "webp"]) {
    const match = new RegExp(
      `id=['"]big-pic-${format}['"][^>]*srcset=['"]([^<>"']+)['"]`,
      "i",
    ).exec(html);
    if (match?.[1]) {
      return resolveRelativeUrl(baseUrl, decodeHtmlEntities(match[1]));
    }
  }
  return null;
}

async function fetchPhotoInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string }> {
  const match = PHOTO_URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid imgsrc photo url");
  }
  const photoId = match[1];

  const resp = await ctx.http.fetch(url, {
    headers: {
      Cookie: DEFAULT_COOKIES,
      "Accept-Language": "en-gb, en;q=0.9",
      Referer: "https://imgsrc.ru/",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || /\/main\/search\.php/i.test(resp.finalUrl)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imgsrc returned HTTP ${resp.status}`);
  }

  const downloadUrl = extractImageUrl(resp.finalUrl || url, resp.text);
  if (!downloadUrl) {
    return { found: false };
  }

  const altMatch = /fetchpriority=['"]high['"][^>]*alt=['"]([^'"]+)['"]/i.exec(resp.text);
  const rawName = altMatch ? `${photoId}_${decodeHtmlEntities(altMatch[1].trim())}` : photoId;
  const extMatch = /\.(jpe?g|webp|gif|png)(?:[?#]|$)/i.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  const filename = /\.(?:jpe?g|webp|gif|png)$/i.test(rawName) ? rawName : `${rawName}${ext}`;

  return {
    found: true,
    filename,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imgsrc",
    name: "ImgSrc",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [PHOTO_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return PHOTO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchPhotoInfo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchPhotoInfo(ctx, url);
    if (!info.found) {
      throw new Error("photo not found");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
      headers: { Referer: url },
    };
  },
});
