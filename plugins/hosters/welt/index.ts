import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_PATTERN =
  "^https?://(?:www\\.)?welt\\.de/[^/]+/(?:video|sendung)(?:\\d+|[a-f0-9]{24})/([A-Za-z0-9-]+)\\.html(?:[?#].*)?$";
const VIDEO_URL_RE = new RegExp(VIDEO_URL_PATTERN, "i");

interface LdVideoInfo {
  readonly headline?: string;
  readonly datePublished?: string;
  readonly publisher?: { readonly name?: string };
}

function formatDate(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  return match ? match[1] : undefined;
}

function pickBestMp4(html: string): string | null {
  const re = /(https?:\/\/[^"'\\]*?[A-Za-z0-9_]+_(\d{3,4})\.mp4)/g;
  let bestUrl: string | null = null;
  let bestBitrate = -1;
  let match = re.exec(html);
  while (match !== null) {
    const bitrate = Number.parseInt(match[2], 10);
    if (bitrate > bestBitrate) {
      bestBitrate = bitrate;
      bestUrl = decodeHtmlEntities(match[1]);
    }
    match = re.exec(html);
  }
  return bestUrl;
}

async function fetchVideoInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string | null }> {
  const urlMatch = VIDEO_URL_RE.exec(url);
  if (!urlMatch) {
    throw new Error("invalid welt.de video url");
  }
  const urlSlug = urlMatch[1];

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`welt.de returned HTTP ${resp.status}`);
  }
  if (/"DreifaltigkeitLiveMarker"|"isLive"\s*:\s*true/i.test(resp.text)) {
    return { found: false };
  }

  let title = urlSlug;
  let datePrefix = "";
  let publisher = "DIE WELT";
  for (const script of ctx.html.select(resp.text, 'script[type="application/ld+json"]')) {
    try {
      const ld = parseJsonObject<LdVideoInfo>(script.text, "welt ld+json");
      if (ld.headline) {
        title = decodeHtmlEntities(ld.headline).trim();
        const date = formatDate(ld.datePublished);
        if (date) {
          datePrefix = `${date}_`;
        }
        if (ld.publisher?.name?.trim()) {
          publisher = decodeHtmlEntities(ld.publisher.name).trim();
        }
        break;
      }
    } catch {
      // Skip non-object or non-matching JSON-LD blocks.
    }
  }

  const downloadUrl = pickBestMp4(resp.text);
  return {
    found: true,
    filename: `${datePrefix}${publisher}_${title}.mp4`,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "welt",
    name: "Welt Mediathek",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [VIDEO_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideoInfo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideoInfo(ctx, url);
    if (!info.found) {
      throw new Error("video not found");
    }
    if (!info.downloadUrl) {
      throw new Error("no direct mp4 stream found (HLS-only or unavailable)");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
