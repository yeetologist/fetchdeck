import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:pxp\\.news|pornxp\\.(?:net|cc|org|com))/videos/(\\d+)(?:/?)(?:[/?#].*)?$";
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
  const videoId = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || url;
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    (!URL_RE.test(finalUrl) && !finalUrl.includes(videoId))
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pornxp returned HTTP ${resp.status}`);
  }

  let bestHeight = -1;
  let bestUrl: string | null = null;
  for (const m of resp.text.matchAll(/<source\s+src="([^"]+)"[^>]*type="video\/mp4"/gi)) {
    const candidate = decodeHtmlEntities(m[1]).trim();
    const heightMatch = /(\d+)\.mp4(?:[?#]|$)/i.exec(candidate);
    const height = heightMatch ? Number.parseInt(heightMatch[1], 10) : 0;
    if (bestUrl === null || height > bestHeight) {
      bestHeight = height;
      bestUrl = candidate;
    }
  }
  if (!bestUrl) {
    return { found: false };
  }
  const resolved = resolveRelativeUrl(finalUrl, bestUrl);
  if (!resolved) {
    return { found: false };
  }

  const rawTitle =
    /class="player_details"[^>]*><h1>([^<]+)<\/h1>/i.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, "h1")[0]?.text;
  const title = rawTitle ? decodeHtmlEntities(rawTitle).trim() : videoId;
  const filename = title.toLowerCase().endsWith(".mp4") ? title : `${title || videoId}.mp4`;

  return {
    found: true,
    filename,
    downloadUrl: resolved,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornxp",
    name: "PornXP",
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
      throw new Error("video not found on pornxp");
    }
    return {
      url: video.downloadUrl,
      filename: video.filename,
    };
  },
});
