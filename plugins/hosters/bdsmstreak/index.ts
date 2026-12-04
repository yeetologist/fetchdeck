import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?bdsmstreak\\.com/(?:embed/(\\d+)|video/(\\d+)(?:/([a-z0-9-]+))?)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VideoInfo {
  readonly downloadUrl?: string;
  readonly filename: string;
  readonly finalUrl: string;
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: VideoInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1] ?? match[2];
  const slug = match[3];
  const pageUrl = match[1]
    ? `https://bdsmstreak.com/video/${fid}`
    : url.replace(/^http:\/\//i, "https://");

  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.status === 500 ||
    /"Video not found|>\s*This video doesn't exist/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bdsmstreak returned HTTP ${resp.status}`);
  }

  const finalUrl = resp.finalUrl || pageUrl;
  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const baseName = ogTitle
    ? decodeHtmlEntities(ogTitle).trim()
    : slug
      ? slug.replace(/-/g, " ").trim()
      : fid;
  const filename = baseName.toLowerCase().endsWith(".mp4") ? baseName : `${baseName}.mp4`;

  const rawMp4 =
    /["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, "video source[src]")[0]?.attrs.src?.trim();
  const downloadUrl = rawMp4
    ? (resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawMp4)) ?? undefined)
    : undefined;

  return {
    found: true,
    info: { downloadUrl, filename, finalUrl },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "bdsmstreak",
    name: "BDSMStreak",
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
      throw new Error("video not found on bdsmstreak");
    }
    if (!result.info.downloadUrl) {
      throw new Error("bdsmstreak video url not found");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
      headers: { Referer: result.info.finalUrl },
    };
  },
});
