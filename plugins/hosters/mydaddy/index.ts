import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?mydaddy\\.cc/video/([a-z0-9]+)(?:/?)(?:[/?#].*)?$";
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
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*This domain has been blocked\s*</i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mydaddy.cc returned HTTP ${resp.status}`);
  }

  const unescaped = resp.text.replace(/\\\//g, "/").replace(/\\"/g, '"');
  let serverReal: string | undefined;
  let internalId: string | undefined;
  const varsMatch = /"nrpuv"\s*,\s*([a-z0-9]+)\+"pubs\/"\+([a-z0-9]+)/i.exec(unescaped);
  if (varsMatch) {
    serverReal = new RegExp(`${varsMatch[1]}="(\\/\\/[^"]+)"`, "i").exec(unescaped)?.[1];
    internalId = new RegExp(`${varsMatch[2]}="([^"]+)"`, "i").exec(unescaped)?.[1];
  }

  let bestQuality = -1;
  let bestUrl: string | null = null;
  for (const m of unescaped.matchAll(/<source\b[^>]*\bsrc="([^"]*?(\d+)\.mp4[^"]*)"/gi)) {
    let candidate = decodeHtmlEntities(m[1]);
    if (serverReal && internalId) {
      candidate = candidate.replace("nrpuv", `${serverReal}pubs/${internalId}/`);
    }
    const quality = Number.parseInt(m[2], 10);
    if (quality > bestQuality) {
      bestQuality = quality;
      bestUrl = candidate;
    }
  }

  if (!bestUrl) {
    return { found: false };
  }
  const resolved = resolveRelativeUrl(resp.finalUrl || url, bestUrl);
  if (!resolved) {
    return { found: false };
  }

  return {
    found: true,
    filename: `${videoId}.mp4`,
    downloadUrl: resolved,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mydaddy",
    name: "MyDaddy.cc",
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
      throw new Error("video not found on mydaddy.cc");
    }
    return {
      url: video.downloadUrl,
      filename: video.filename,
    };
  },
});
