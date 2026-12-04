import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?(?:filmexnxx\\.net|bluevideos\\.net|pornoxnxx\\.video|videospornograficos\\.net|rubias19\\.red|redporn\\.video|voglioporno\\.gratis|vogliosesso\\.org|xnxxvideos\\.gratis|pretoporno\\.com|xxxbucetas\\.net)/(.+\\.html)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VideoInfo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function titleFromPath(pathSlug: string): string {
  const cleaned = decodeURIComponent(pathSlug)
    .replace(/\.html?$/i, "")
    .replace(/\//g, "_")
    .replace(/-/g, " ")
    .trim();
  return `${cleaned || "video"}.mp4`;
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: VideoInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid sexcake url");
  }
  const filename = titleFromPath(match[1]);

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`sexcake returned HTTP ${resp.status}`);
  }

  const srcEl = ctx.html.select(resp.text, 'source[type="video/mp4"][src], source[src]')[0];
  const rawUrl =
    srcEl?.attrs.src?.trim() ??
    /source\s+src="([^"]+)"[^>]*type="video\/mp4"/i.exec(resp.text)?.[1]?.trim();
  if (!rawUrl) {
    return { found: false };
  }

  return {
    found: true,
    info: {
      downloadUrl: decodeHtmlEntities(rawUrl),
      filename,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sexcake",
    name: "SexCake Network",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      throw new Error("video not found");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
