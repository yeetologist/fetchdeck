import { headerValue, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const CDN_URL_RE =
  /^https?:\/\/(?:[a-z0-9-]+\.)*(?:bilivideo\.(?:com|cn)|szbdyd\.com|upos-hz-mirrorakam\.akamaized\.net)\//i;
const REFERER = "https://www.bilibili.com/";

/** The CDN only serves the file when the player page is the referer. */
const PLAYBACK_HEADERS = { Referer: REFERER } as const;

function fileName(url: string): string | undefined {
  const path = splitOriginAndPath(url)?.path ?? "";
  const segment = path.slice(path.lastIndexOf("/") + 1);
  return segment.length > 0 ? decodePathSegment(segment) : undefined;
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "bilibili-cdn",
    name: "Bilibili CDN",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:[a-z0-9-]+\\.)*(?:bilivideo\\.(?:com|cn)|szbdyd\\.com|upos-hz-mirrorakam\\.akamaized\\.net)/",
    ],
  },

  canHandle(url: string): boolean {
    return CDN_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url, { method: "HEAD", headers: PLAYBACK_HEADERS });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`bilibili cdn returned HTTP ${resp.status}`);
    }
    const size = Number.parseInt(headerValue(resp.headers, "content-length") ?? "", 10);
    return {
      state: "online",
      filename: fileName(url),
      sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined,
    };
  },

  async resolveDownload(_ctx, url) {
    return { url, filename: fileName(url), headers: { ...PLAYBACK_HEADERS } };
  },
});
