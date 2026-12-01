import { decodeHtmlEntities } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?cracked\\.com/video_(\\d+)_[a-z0-9\\-]+\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VIDEO_SRC_RE = /<video[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/i;
const OG_NAME_RE = /<meta\s+name=["']?og:name["']?\s+content=["']([^"']+)["']/i;

interface PageInfo {
  readonly found: boolean;
  readonly filename: string;
  readonly videoUrl: string | null;
}

async function inspect(ctx: HostContext, url: string): Promise<PageInfo> {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const fallback = safeName(undefined, id, ".mp4");
  if (resp.status === 404 || resp.status === 410) {
    return { found: false, filename: fallback, videoUrl: null };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`cracked returned HTTP ${resp.status}`);
  }
  if (resp.text.includes(" - Funny Videos | Cracked.com</title>")) {
    return { found: false, filename: fallback, videoUrl: null };
  }
  const videoUrl = VIDEO_SRC_RE.exec(resp.text)?.[1];
  if (!videoUrl) {
    // shortcut: no direct <video> tag is treated as gone; the original confirmed with a HEAD request.
    return { found: false, filename: fallback, videoUrl: null };
  }
  const title = OG_NAME_RE.exec(resp.text)?.[1];
  return {
    found: true,
    filename: safeName(decodeHtmlEntities(title ?? "").trim(), id, ".mp4"),
    videoUrl: decodeHtmlEntities(videoUrl),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "cracked",
    name: "Cracked",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await inspect(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await inspect(ctx, url);
    if (!info.found || !info.videoUrl) {
      throw new Error("cracked video not found");
    }
    return { url: info.videoUrl, filename: info.filename };
  },
});
