import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const GUID = "[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}";
const VIDEO_URL_RE = new RegExp(
  `^https?://(?:www\\.)?(?:(wsj|barrons)\\.com/video/[^/]+/${GUID}\\.html|(allthingsd)\\.com/video/\\?video_id=${GUID})(?:[?#].*)?$`,
  "i",
);
const API_BASE = "https://video-api.wsj.com/api-video/find_all_videos.asp";
const FIELDS = [
  "video174kMP4Url",
  "video320kMP4Url",
  "video664kMP4Url",
  "video1264kMP4Url",
  "video1864kMP4Url",
  "video2564kMP4Url",
  "hls",
  "guid",
  "name",
  "description",
  "formattedCreationDate",
].join(",");

interface VideoItem {
  readonly name?: string;
  readonly formattedCreationDate?: string;
  readonly [field: string]: unknown;
}

interface VideoSearch {
  readonly items?: readonly VideoItem[];
}

interface VideoTarget {
  readonly guid: string;
  readonly site: string;
}

function parseTarget(url: string): VideoTarget | null {
  const match = VIDEO_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const guid = new RegExp(GUID, "i").exec(url)?.[0];
  if (!guid) {
    return null;
  }
  return { guid: guid.toUpperCase(), site: (match[1] ?? match[2] ?? "").toLowerCase() };
}

/** `formattedCreationDate` is `MM/dd/yyyy HH:mm:ss aa`. */
function formatDate(raw: string | undefined): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})/.exec((raw ?? "").trim());
  if (!match) {
    return "";
  }
  return `${match[3]}-${match[1]}-${match[2]}`;
}

async function fetchItem(ctx: HostContext, target: VideoTarget): Promise<VideoItem | null> {
  const url = `${API_BASE}?type=guid&count=1&query=${encodeURIComponent(target.guid)}&fields=${FIELDS}`;
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`wsj video api returned HTTP ${resp.status}`);
  }
  if (resp.text.trim().length < 100) {
    return null;
  }
  const search = parseJsonObject<VideoSearch>(resp.text, "wsj video api");
  return search.items?.[0] ?? null;
}

/** Highest-bitrate progressive MP4, as the video api lists them. */
function pickMp4(item: VideoItem): { readonly url: string; readonly name: string } | null {
  let best: { readonly bitrate: number; readonly url: string; readonly name: string } | null = null;
  for (const [field, value] of Object.entries(item)) {
    const bitrate = /^video(\d+)kMP4Url$/.exec(field);
    if (!bitrate || typeof value !== "string" || value.length === 0) {
      continue;
    }
    const rate = Number.parseInt(bitrate[1], 10);
    if (best === null || rate > best.bitrate) {
      best = { bitrate: rate, url: value, name: field };
    }
  }
  return best === null ? null : { url: best.url, name: best.name };
}

function filenameFor(item: VideoItem, target: VideoTarget): string | undefined {
  const title = (item.name ?? "").trim();
  if (title.length === 0) {
    return undefined;
  }
  const prefix = [formatDate(item.formattedCreationDate), target.site].filter(
    (part) => part.length > 0,
  );
  return `${prefix.length > 0 ? `${prefix.join("_")}_` : ""}${title}.mp4`;
}

export default defineHosterPlugin({
  manifest: {
    id: "wsj",
    name: "The Wall Street Journal",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      `^https?://(?:www\\.)?(?:(?:wsj|barrons)\\.com/video/[^/]+/${GUID}\\.html|allthingsd\\.com/video/\\?video_id=${GUID}).*$`,
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return parseTarget(url) !== null;
  },

  async checkOnline(ctx, url) {
    const target = parseTarget(url);
    if (!target) {
      throw new Error("invalid wsj video url");
    }
    const item = await fetchItem(ctx, target);
    if (!item || !pickMp4(item)) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFor(item, target) };
  },

  async resolveDownload(ctx, url) {
    const target = parseTarget(url);
    if (!target) {
      throw new Error("invalid wsj video url");
    }
    const item = await fetchItem(ctx, target);
    const stream = item ? pickMp4(item) : null;
    if (!item || !stream) {
      throw new Error("video not found");
    }
    return { url: stream.url, filename: filenameFor(item, target) };
  },
});
