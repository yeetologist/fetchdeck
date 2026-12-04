import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PHOTO_URL_PATTERN =
  "^https?://(?:www\\.)?imagefap\\.com/photo/(\\d+)(?:/|[?#].*)?(?:[/?#].*)?$";
const PHOTO_URL_RE = new RegExp(PHOTO_URL_PATTERN, "i");

async function fetchPhotoInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string }> {
  const match = PHOTO_URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid imagefap photo url");
  }
  const photoId = match[1];

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.text.includes("The image you are trying to access does not exist") ||
    resp.text.includes("<title> (Picture 1) uploaded by  on ImageFap.com</title>")
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imagefap returned HTTP ${resp.status}`);
  }

  let downloadUrl: string | null = null;
  const fullRe = /(https?:\/\/[^/"']+\/images\/full\/[^"']+)/gi;
  let m = fullRe.exec(resp.text);
  while (m !== null) {
    const candidate = decodeHtmlEntities(m[1]);
    if (candidate.includes(photoId)) {
      downloadUrl = candidate;
      break;
    }
    if (!downloadUrl) {
      downloadUrl = candidate;
    }
    m = fullRe.exec(resp.text);
  }

  if (!downloadUrl) {
    const mainImg = ctx.html.select(resp.text, "#mainPhoto[src]")[0]?.attrs.src?.trim();
    if (mainImg && /^https?:\/\//i.test(mainImg)) {
      downloadUrl = decodeHtmlEntities(mainImg);
    }
  }

  if (!downloadUrl) {
    return { found: false };
  }

  const titleMatch = /<title>\s*([^<]+?)\s*(?:in gallery|uploaded by|Porn Pic)/i.exec(resp.text);
  const baseName = titleMatch ? decodeHtmlEntities(titleMatch[1].trim()) : photoId;
  const extMatch = /\.(jpe?g|png|gif|webp)(?:[?#]|$)/i.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  const filename = /\.(?:jpe?g|png|gif|webp)$/i.test(baseName) ? baseName : `${baseName}${ext}`;

  return {
    found: true,
    filename,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imagefap",
    name: "ImageFap",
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
    };
  },
});
