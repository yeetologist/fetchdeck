import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?baddiesonly\\.tv/(?:videos/(\\d+)/([^/?#]+)|embed/(\\d+))";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const id = m[1] ?? m[3];
  const page = `https://baddiesonly.tv/videos/${id}/${m[2] ?? "x"}/`;
  const resp = await ctx.http.fetch(page);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // Best quality first: video_alt_url carries 720p, video_url 480p.
  const mediaUrl =
    /video_alt_url:\s*'(https?:\/\/[^']+)'/.exec(resp.text)?.[1] ??
    /video_url:\s*'(https?:\/\/[^']+)'/.exec(resp.text)?.[1];
  if (resp.status !== 200 || !mediaUrl) {
    return { found: false };
  }
  const title = /video_title:\s*'([^']*)'/.exec(resp.text)?.[1];
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl),
    filename: `${title ? decodeHtmlEntities(title).trim() : id}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "baddiesonly",
    name: "BaddiesOnly",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("video not found on baddiesonly");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
