import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?sendvid\\.com/(?:embed/)?([A-Za-z0-9]+)(?:/?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | { readonly found: true; readonly filename: string; readonly downloadUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const statusResp = await ctx.http.fetch(`https://sendvid.com/api/v1/videos/${fid}/status.json`);
  if (isChallenge(statusResp)) {
    throw blockedError();
  }
  if (statusResp.status === 404 || statusResp.status === 410) {
    return { found: false };
  }

  const pageResp = await ctx.http.fetch(url);
  if (isChallenge(pageResp)) {
    throw blockedError();
  }
  if (pageResp.status === 404 || pageResp.status === 410) {
    return { found: false };
  }
  if (pageResp.status < 200 || pageResp.status >= 300) {
    throw new Error(`sendvid returned HTTP ${pageResp.status}`);
  }

  const rawSrc = ctx.html.select(pageResp.text, "source[src]")[0]?.attrs.src?.trim();
  if (!rawSrc) {
    return { found: false };
  }
  if (/\.m3u8(?:[?#]|$)/i.test(rawSrc)) {
    throw new Error("sendvid HLS streams are not supported");
  }
  const downloadUrl = resolveRelativeUrl(pageResp.finalUrl || url, decodeHtmlEntities(rawSrc));
  if (!downloadUrl) {
    return { found: false };
  }

  const metaTitle =
    ctx.html.select(pageResp.text, 'meta[name="twitter:title"]')[0]?.attrs.content?.trim() ??
    ctx.html.select(pageResp.text, 'meta[name="og:title"]')[0]?.attrs.content?.trim() ??
    ctx.html.select(pageResp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const title = metaTitle ? decodeHtmlEntities(metaTitle).trim() : fid;
  const filename = title.toLowerCase().endsWith(".mp4") ? title : `${title || fid}.mp4`;

  return {
    found: true,
    filename,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sendvid",
    name: "Sendvid",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const video = await fetchVideo(ctx, url);
    if (!video.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: video.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const video = await fetchVideo(ctx, url);
    if (!video.found) {
      throw new Error("video not found on sendvid");
    }
    return {
      url: video.downloadUrl,
      filename: video.filename,
    };
  },
});
