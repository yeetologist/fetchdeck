import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?mixupload\\.(?:org|com)/(?:[a-z]{2}/)?track/([\\w-]+)-(\\d+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TrackInfo {
  readonly artist?: string;
  readonly title?: string;
  readonly sizebyte?: string | number;
}

function parseTrackInfo(text: string): TrackInfo | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed === "[]") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.length === 0 ? null : (parsed[0] as TrackInfo);
    }
    if (parsed !== null && typeof parsed === "object") {
      return parsed as TrackInfo;
    }
  } catch {
    // Older responses wrap the JSON in extra markup; the regex fallback below covers it.
  }
  const artist = /"artist"\s*:\s*"([^"]*)"/i.exec(trimmed)?.[1];
  const title = /"title"\s*:\s*"([^"]*)"/i.exec(trimmed)?.[1];
  if (!artist && !title) {
    return null;
  }
  return {
    artist,
    title,
    sizebyte: /"sizebyte"\s*:\s*"?(\d+)/i.exec(trimmed)?.[1],
  };
}

async function fetchTrack(
  ctx: HostContext,
  trackId: string,
): Promise<{ filename: string; sizeBytes?: number } | null> {
  const resp = await ctx.http.fetch(`https://mixupload.org/player/getTrackInfo/${trackId}`, {
    headers: { Referer: `https://mixupload.org/track/x-${trackId}` },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    if (resp.status === 404 || resp.status === 410) {
      return null;
    }
    throw new Error(`mixupload.org returned HTTP ${resp.status}`);
  }
  const info = parseTrackInfo(resp.text);
  if (!info) {
    return null;
  }
  const filename =
    decodeHtmlEntities([info.artist, info.title].filter(Boolean).join(" - ").trim()) || trackId;
  const sizeRaw = info.sizebyte;
  const parsedSize = sizeRaw === undefined ? Number.NaN : Number.parseInt(String(sizeRaw), 10);
  return {
    filename: `${filename}.mp3`,
    sizeBytes: Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mixupload",
    name: "MixUpload",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const track = await fetchTrack(ctx, match[2]);
    if (!track) {
      return { state: "offline" };
    }
    return { state: "online", filename: track.filename, sizeBytes: track.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid mixupload url");
    }
    const track = await fetchTrack(ctx, match[2]);
    if (!track) {
      throw new Error("track not found on mixupload");
    }
    return {
      url: `https://mixupload.org/player/play/${match[2]}/0/track.mp3`,
      filename: track.filename,
      headers: { Referer: `https://mixupload.org/track/${match[1]}-${match[2]}` },
    };
  },
});
