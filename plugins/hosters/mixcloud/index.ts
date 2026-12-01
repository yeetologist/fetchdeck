import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const STREAM_RE = /^https?:\/\/(?:stream\d+|thumbnailer)\.mixcloud\.com\/.+/i;
const DEFAULT_EXT = ".m4a";

/** Last path segment of a direct stream URL, used as the file name. */
function nameFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0].replace(/\/+$/, "");
  const segment = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeHtmlEntities(decodeURIComponent(segment));
  } catch {
    return decodeHtmlEntities(segment);
  }
}

function extensionFor(url: string): string {
  const name = nameFromUrl(url);
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot >= name.length - 6) {
    return name.slice(dot).toLowerCase();
  }
  return DEFAULT_EXT;
}

async function probe(
  ctx: HostContext,
  url: string,
): Promise<{ missing: boolean; sizeBytes?: number }> {
  const resp = await ctx.http.fetch(url, { method: "HEAD" });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { missing: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mixcloud stream returned HTTP ${resp.status}`);
  }
  const raw = resp.headers["content-length"];
  const size = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return { missing: false, sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined };
}

export default defineHosterPlugin({
  manifest: {
    id: "mixcloud",
    name: "Mixcloud (direct stream)",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://stream\\d+\\.mixcloud\\.com/.+",
      "^https?://thumbnailer\\.mixcloud\\.com/unsafe/.+",
    ],
  },

  canHandle(url: string): boolean {
    return STREAM_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await probe(ctx, url);
    if (info.missing) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: nameFromUrl(url),
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await probe(ctx, url);
    if (info.missing) {
      throw new Error("mixcloud stream not found");
    }
    const name = nameFromUrl(url);
    const ext = extensionFor(url);
    return {
      url,
      filename: name.toLowerCase().endsWith(ext) ? name : `${name}${ext}`,
    };
  },
});
