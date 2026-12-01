import { decodeHtmlEntities } from "../../lib/common.ts";
import { kvsRealUrl } from "../../lib/kvs.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?sexalarab\\.com/(?:embed/\\d+|[^/?#]+)/?(?:[?#]|$)";
const URL_RE = new RegExp(URL_PATTERN, "i");
// Site sections, not videos (kept out of URL_PATTERN: the host regex has no lookahead).
const SECTION_RE =
  /^https?:\/\/[^/]+\/(?:categories|category|latest-updates|models|most-popular|search|tags?|top-rated|get_file|rss|login-required|signup|login|feedback|terms|dmca|2257)(?:[/?#]|$)/i;

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
  if (!URL_RE.test(url) || SECTION_RE.test(url)) {
    return { found: false };
  }
  const page = url.replace(/^https?:\/\/(?:www\.)?/i, "https://");
  const resp = await ctx.http.fetch(page);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const license = /license_code:\s*'([^']+)'/.exec(resp.text)?.[1];
  // Best quality first: video_alt_url2 carries 720p, video_alt_url 480p, video_url 360p.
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
    id: "sexalarab",
    name: "SexAlArab",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url) && !SECTION_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("video not found on sexalarab");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
