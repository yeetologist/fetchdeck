import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?tranny\\.one/view/(\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const videoId = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`tranny.one returned HTTP ${resp.status}`);
  }
  const rawUrl =
    /data-videolink=["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, "video source[src]")[0]?.attrs.src?.trim();
  if (!rawUrl) {
    return { found: false };
  }
  const rawTitle = /data-title=["']([^"']+)["']/i.exec(resp.text)?.[1];
  const title = rawTitle ? decodeHtmlEntities(rawTitle).trim() : videoId;
  const filename = title.toLowerCase().endsWith(".mp4") ? title : `${title}.mp4`;
  return {
    found: true,
    filename,
    downloadUrl: decodeHtmlEntities(rawUrl),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "trannyone",
    name: "Tranny.one",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info.found) {
      throw new Error("video not found on tranny.one");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
