import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// shortcut: /embedframe/<n> URLs are not handled, add them if users paste embeds.
const URL_PATTERN = "^https?://(?:www\\.)?xnxx\\.(?:com|cc)/video-[a-z0-9]+/[^/?#]+";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ url: string; filename: string } | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`xnxx returned HTTP ${resp.status}`);
  }
  // shortcut: progressive MP4 only (setVideoUrlHigh/Low); HLS qualities are left to yt-dlp.
  const media = (/setVideoUrlHigh\('([^']+)'\)/.exec(resp.text) ??
    /setVideoUrlLow\('([^']+)'\)/.exec(resp.text))?.[1];
  if (!media) {
    throw new Error("xnxx video has no progressive MP4");
  }
  const title = /setVideoTitle\('([^']*)'\)/.exec(resp.text)?.[1]?.trim();
  return {
    url: decodeHtmlEntities(media),
    filename: `${decodeHtmlEntities(title || "video").replace(/[\\/:*?"<>|]/g, "_")}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "xnxx",
    name: "XNXX",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const video = await fetchVideo(ctx, url);
    return video ? { state: "online", filename: video.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const video = await fetchVideo(ctx, url);
    if (!video) {
      throw new Error("video not found");
    }
    return video;
  },
});
