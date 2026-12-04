import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?efukt\\.com/(?:(\\d+)([A-Za-z0-9_\\-]+)\\.html|view\\.gif\\.php\\?id=(\\d+))(?:[/?#&].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; mediaUrl: string; filename: string; finalUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const isGif = match[3] !== undefined;
  const fid = match[1] ?? match[3];
  const ext = isGif ? ".gif" : ".mp4";

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || url;
  if (resp.status === 404 || resp.status === 410 || !URL_RE.test(finalUrl)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`efukt returned HTTP ${resp.status}`);
  }

  let rawMedia: string | undefined;
  if (isGif) {
    rawMedia =
      ctx.html.select(resp.text, "a.image_anchor[href]")[0]?.attrs.href?.trim() ??
      /href=["'](https?:\/\/[^"']+\.gif)["']/i.exec(resp.text)?.[1];
  } else {
    rawMedia =
      /<source[^>]+src=["'](https?:\/\/[^"']+)["'][^>]*type=["']video/i.exec(resp.text)?.[1] ??
      ctx.html.select(resp.text, "video source[src]")[0]?.attrs.src?.trim() ??
      /(?:file|url)\s*:\s*["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1];
  }
  if (!rawMedia) {
    return { found: false };
  }
  const mediaUrl = resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawMedia));
  if (!mediaUrl) {
    return { found: false };
  }

  const rawTitle =
    ctx.html.select(resp.text, "h1.title")[0]?.text.trim() ??
    ctx.html.select(resp.text, "#movie_title")[0]?.text.trim() ??
    ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim() ??
    fid;
  const title = decodeHtmlEntities(rawTitle).trim() || fid;
  const filename = title.toLowerCase().endsWith(ext) ? title : `${title}${ext}`;

  return { found: true, mediaUrl, filename, finalUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "efukt",
    name: "eFukt",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("media not found on efukt");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.finalUrl },
    };
  },
});
