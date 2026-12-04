import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:wallhaven\\.cc|whvn\\.cc)";
const URL_PATTERN = `^https?://(?:(?:www|w|th)\\.)?${HOSTS}/(?:w/[a-z0-9]+|[a-z0-9]+|full/[^/]+/wallhaven-[a-z0-9]+\\.[a-z0-9]+|small/[^/]+/[a-z0-9]+\\.[a-z0-9]+)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const NORMAL_RE = /^https?:\/\/[^/]+\/w\/([a-z0-9]+)/i;
const SHORT_RE = /^https?:\/\/whvn\.cc\/([a-z0-9]+)(?:[/?#].*)?$/i;
const DIRECT_FULL_RE = /^https?:\/\/w\.[^/]+\/full\/([^/]+)\/wallhaven-([a-z0-9]+)\.([a-z0-9]+)/i;
const DIRECT_THUMB_RE = /^https?:\/\/th\.[^/]+\/small\/([^/]+)\/([a-z0-9]+)\.([a-z0-9]+)/i;

function extractFid(url: string): string | undefined {
  return (
    NORMAL_RE.exec(url)?.[1] ??
    DIRECT_FULL_RE.exec(url)?.[2] ??
    DIRECT_THUMB_RE.exec(url)?.[2] ??
    SHORT_RE.exec(url)?.[1]
  );
}

type ProbeResult =
  | { readonly offline: true }
  | {
      readonly offline: false;
      readonly downloadUrl: string;
      readonly filename: string;
      readonly sizeBytes?: number;
    };

async function probeWallpaper(ctx: HostContext, url: string): Promise<ProbeResult> {
  const fid = extractFid(url);
  if (!fid) {
    return { offline: true };
  }

  if (DIRECT_FULL_RE.test(url)) {
    const clean = url.split(/[?#]/)[0];
    const ext = DIRECT_FULL_RE.exec(clean)?.[3] ?? "jpg";
    return { offline: false, downloadUrl: clean, filename: `${fid}.${ext}` };
  }

  const thumbMatch = DIRECT_THUMB_RE.exec(url);
  if (thumbMatch) {
    const directUrl = `https://w.wallhaven.cc/full/${thumbMatch[1]}/wallhaven-${thumbMatch[2]}.jpg`;
    const head = await ctx.http.fetch(directUrl, { method: "HEAD" });
    if (head.status >= 200 && head.status < 300) {
      return { offline: false, downloadUrl: directUrl, filename: `${fid}.jpg` };
    }
  }

  const pageUrl = `https://wallhaven.cc/w/${fid}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    /<title>\s*404\s*-\s*Not Found Sorry!\s*-\s*wallhaven\.cc\s*</i.test(resp.text)
  ) {
    return { offline: true };
  }
  if (resp.status === 403) {
    throw new Error("wallhaven.cc wallpaper requires an account");
  }
  if (resp.status === 429) {
    throw new Error("wallhaven.cc rate limited (HTTP 429)");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`wallhaven.cc returned HTTP ${resp.status}`);
  }

  const fullUrl = /(https?:\/\/[^"'\s<>]+\/full\/[^"'\s<>]+)/i.exec(resp.text)?.[1];
  if (!fullUrl) {
    throw new Error("wallhaven.cc full image URL not found");
  }
  const cleanUrl = decodeHtmlEntities(fullUrl);
  const extMatch = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(cleanUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";

  const sizeRaw = /<dt>\s*Size\s*<\/dt>\s*<dd>([^<]+)<\/dd>/i.exec(resp.text)?.[1];
  const sizeBytes = parseHumanSize(sizeRaw);

  return {
    offline: false,
    downloadUrl: cleanUrl,
    filename: `${fid}${ext}`,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "wallhaven",
    name: "Wallhaven",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeWallpaper(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeWallpaper(ctx, url);
    if (probed.offline) {
      throw new Error("wallhaven.cc wallpaper not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
    };
  },
});
