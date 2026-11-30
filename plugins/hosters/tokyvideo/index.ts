import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?tokyvideo\\.com/(video/([\\w-]+)|embed/(\\d+))(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchTokyvideo(
  ctx: HostContext,
  url: string,
  fallbackId: string,
): Promise<{ found: false } | { found: true; videoUrl: string; filename: string }> {
  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "lang=en_US" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`tokyvideo returned HTTP ${resp.status}`);
  }

  const videoUrl =
    ctx.html.select(resp.text, 'source[type="video/mp4"][src]')[0]?.attrs.src ??
    /<source\s+src=["'](https?:\/\/[^"']+)["'][^>]*type=["']video\/mp4["']/i.exec(resp.text)?.[1];
  if (!videoUrl) {
    return { found: false };
  }

  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"][content]')[0]?.attrs
    .content;
  const embedTitle = /global_tokyvideo_endcard_title\s*=\s*"([^"]+)"/i.exec(resp.text)?.[1];
  const rawTitle = ogTitle || embedTitle || fallbackId;
  const title = decodeHtmlEntities(rawTitle).trim() || fallbackId;

  return {
    found: true,
    videoUrl: decodeHtmlEntities(videoUrl).trim(),
    filename: `${title}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "tokyvideo",
    name: "Tokyvideo",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const result = await fetchTokyvideo(ctx, url, match[2] ?? match[3]);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid tokyvideo url");
    }
    const result = await fetchTokyvideo(ctx, url, match[2] ?? match[3]);
    if (!result.found) {
      throw new Error("video not found on tokyvideo");
    }
    return {
      url: result.videoUrl,
      filename: result.filename,
    };
  },
});
