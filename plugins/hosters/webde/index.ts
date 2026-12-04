import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?web\\.de/magazine/.+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface WebDeVideo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function extractVideo(html: string, url: string): WebDeVideo | null {
  const urlMatch = /"contentUrl"\s*:\s*"(https?:[^"]+\.mp4(?:[^"]*)?)"/i.exec(html);
  if (!urlMatch) {
    return null;
  }
  const downloadUrl = urlMatch[1].replace(/\\\//g, "/");
  const titleMatch = /<title>([^<>]+?)\s*(?:-|\|)\s*WEB\.DE<\/title>/i.exec(html);
  let baseName = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : "";
  if (!baseName) {
    const pathMatch = /\/magazine\/([^?#]+)/i.exec(url);
    baseName = pathMatch ? pathMatch[1].replace(/[/-]+/g, " ").trim() : "webde-video";
  }
  const filename = baseName.toLowerCase().endsWith(".mp4") ? baseName : `${baseName}.mp4`;
  return { downloadUrl, filename };
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; video: WebDeVideo }> {
  const normalized = url.replace(/^http:\/\//i, "https://");
  const resp = await ctx.http.fetch(normalized);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`web.de returned HTTP ${resp.status}`);
  }
  const video = extractVideo(resp.text, normalized);
  if (!video) {
    return { found: false };
  }
  return { found: true, video };
}

export default defineHosterPlugin({
  manifest: {
    id: "webde",
    name: "WEB.DE Magazine",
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
    return {
      state: "online",
      filename: result.video.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      throw new Error("video not found on web.de");
    }
    return {
      url: result.video.downloadUrl,
      filename: result.video.filename,
    };
  },
});
