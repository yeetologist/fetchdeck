import { decodeHtmlEntities } from "../../lib/common.ts";
import { kvsRealUrl } from "../../lib/kvs.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?pornve\\.com/(?:video/(\\d+)(?:/[^/?#]*)?|embed/(\\d+))";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const page = `https://pornve.com/video/${m[1] ?? m[2]}/`;
  const resp = await ctx.http.fetch(page);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const license = /license_code:\s*'([^']+)'/.exec(resp.text)?.[1];
  // Best quality first: video_alt_url2 is 1080p, video_alt_url 720p, video_url 480p.
  const raw =
    /video_alt_url2:\s*'([^']+)'/.exec(resp.text)?.[1] ??
    /video_alt_url:\s*'([^']+)'/.exec(resp.text)?.[1] ??
    /video_url:\s*'([^']+)'/.exec(resp.text)?.[1];
  if (resp.status !== 200 || !raw || !license) {
    return { found: false };
  }
  const title = /video_title:\s*'([^']*)'/.exec(resp.text)?.[1];
  const id = /video_id:\s*'(\d+)'/.exec(resp.text)?.[1] ?? "video";
  return {
    found: true,
    mediaUrl: kvsRealUrl(decodeHtmlEntities(raw), license),
    filename: `${title ? decodeHtmlEntities(title).trim() : id}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornve",
    name: "PornVe",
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
      throw new Error("video not found on pornve");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
