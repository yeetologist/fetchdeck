import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:streamflash\\.sx|turbostream\\.tv)/(?:watch\\.php\\?(?:[^#]*?&)?v=|embed\\.php\\?v=)([A-Za-z0-9]+)(?:[&#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const SITE = "https://streamflash.sx";
const OFFLINE_RE = /Video unavailable|This video was deleted|This video is no longer available/i;

interface Video {
  readonly filename: string;
  readonly downloadUrl: string;
  readonly pageUrl: string;
}

function withMp4Extension(name: string): string {
  return /\.mp4$/i.test(name) ? name : `${name}.mp4`;
}

async function fetchVideo(ctx: HostContext, url: string): Promise<Video | null> {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fid = match[1];
  const pageUrl = `${SITE}/watch.php?v=${fid}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`streamflash.sx returned HTTP ${resp.status}`);
  }
  const title =
    /<h1>([^<]+)<\/h1>/i.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content;
  const rawSrc = /<source\s+src="([^"]+)"/i.exec(resp.text)?.[1];
  if (!rawSrc) {
    // Paid videos hide the player source until the visitor unlocks them.
    throw new Error("streamflash.sx video is locked or has no downloadable source");
  }
  if (/\.m3u8(?:[?#]|$)/i.test(rawSrc)) {
    throw new Error("streamflash.sx HLS streams are not supported");
  }
  const downloadUrl = resolveRelativeUrl(resp.finalUrl || pageUrl, decodeHtmlEntities(rawSrc));
  if (!downloadUrl) {
    throw new Error("invalid streamflash.sx video source");
  }
  const name = title === undefined ? fid : decodeHtmlEntities(title).trim() || fid;
  return { filename: withMp4Extension(name), downloadUrl, pageUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "streamflash",
    name: "Streamflash",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const video = await fetchVideo(ctx, url);
    if (video === null) {
      return { state: "offline" };
    }
    return { state: "online", filename: video.filename };
  },

  async resolveDownload(ctx, url) {
    const video = await fetchVideo(ctx, url);
    if (video === null) {
      throw new Error("video not found on streamflash.sx");
    }
    return {
      url: video.downloadUrl,
      filename: video.filename,
      headers: { Referer: video.pageUrl },
    };
  },
});
