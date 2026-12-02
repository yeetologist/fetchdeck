import { headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const MEDIA_URL_RE =
  /^https?:\/\/[a-z0-9]+\.media\.tumblr\.com\/.+|^https?:\/\/vt\.tumblr\.com\/tumblr_[A-Za-z0-9]+\.mp4$/i;

function filenameFromUrl(url: string): string {
  const path = url.split("?")[0].split("#")[0];
  const last = path.slice(path.lastIndexOf("/") + 1);
  return last.length > 0 ? decodeURIComponent(last) : "tumblr-media";
}

/** gifv and webp renditions only answer when the request looks like it comes from the post page. */
function downloadHeaders(url: string): Readonly<Record<string, string>> {
  return {
    Referer: url,
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  };
}

async function probe(ctx: HostContext, url: string): Promise<number | undefined> {
  const resp = await ctx.http.fetch(url, { method: "HEAD", headers: downloadHeaders(url) });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  const contentType = (headerValue(resp.headers, "content-type") ?? "").toLowerCase();
  if (resp.status !== 200 || contentType.includes("text/html")) {
    throw new Error(`tumblr returned HTTP ${resp.status}`);
  }
  const length = headerValue(resp.headers, "content-length");
  const size = length === undefined ? Number.NaN : Number.parseInt(length, 10);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

export default defineHosterPlugin({
  manifest: {
    id: "tumblr",
    name: "Tumblr",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://[a-z0-9]+\\.media\\.tumblr\\.com/.+",
      "^https?://vt\\.tumblr\\.com/tumblr_[A-Za-z0-9]+\\.mp4$",
    ],
  },

  canHandle(url: string): boolean {
    return MEDIA_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const sizeBytes = await probe(ctx, url);
    if (sizeBytes === undefined) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFromUrl(url), sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const sizeBytes = await probe(ctx, url);
    if (sizeBytes === undefined) {
      throw new Error("media not found");
    }
    return { url, filename: filenameFromUrl(url), headers: downloadHeaders(url) };
  },
});
