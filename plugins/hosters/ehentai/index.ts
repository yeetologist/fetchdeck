import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const IMAGE_URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?e-hentai\\.org/s/([a-f0-9]{10})/(\\d+)-(\\d+)(?:[/?#].*)?$";
const IMAGE_URL_RE = new RegExp(IMAGE_URL_PATTERN, "i");

async function fetchImageInfo(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; filename: string; sizeBytes?: number; downloadUrl: string }
> {
  const match = IMAGE_URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid e-hentai image url");
  }
  const galleryId = match[2];
  const pageNum = match[3];

  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "nw=1" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || /^Invalid page\.?/i.test(resp.text.trim())) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`e-hentai returned HTTP ${resp.status}`);
  }

  const imgSrc =
    ctx.html.select(resp.text, "#i3 img[src]")[0]?.attrs.src?.trim() ??
    ctx.html.select(resp.text, "img#img[src]")[0]?.attrs.src?.trim();
  if (!imgSrc) {
    return { found: false };
  }
  if (/\/(?:img|g)\/509\.gif$/i.test(imgSrc)) {
    throw new Error("e-hentai image view limit reached (509)");
  }

  const infoMatch =
    /<div>([^<>]*\.(?:jpe?g|png|gif|webp))\s*::\s*\d+\s*x\s*\d+\s*::\s*([^<]+)<\/div>/i.exec(
      resp.text,
    );
  const filename = infoMatch
    ? decodeHtmlEntities(infoMatch[1].trim())
    : `${galleryId}_${pageNum}.jpg`;
  const sizeBytes = infoMatch ? parseHumanSize(infoMatch[2]) : undefined;

  return {
    found: true,
    filename,
    sizeBytes,
    downloadUrl: decodeHtmlEntities(imgSrc),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "ehentai",
    name: "E-Hentai",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [IMAGE_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return IMAGE_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchImageInfo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchImageInfo(ctx, url);
    if (!info.found) {
      throw new Error("image not found");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
