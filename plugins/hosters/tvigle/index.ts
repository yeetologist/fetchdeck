import { parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CLOUD_URL_RE = /^https?:\/\/cloud\.tvigle\.ru\/video\/(\d+)/i;
const PAGE_URL_RE = /^https?:\/\/www\.tvigle\.ru\/video\/[a-z0-9-]+\//i;
const VIDEO_ID_RES = [
  /"first_video_id"\s*:\s*(\d+)/i,
  /class="video-preview current_playing" id="(\d+)"/i,
  /api\/v1\/video\/(\d+)/i,
  /cloud\.tvigle\.ru\/video\/(\d+)/i,
];

interface VideoInfo {
  readonly name?: string;
  readonly content_id?: string | number;
}

interface PlayItem {
  readonly isGeoBlocked?: boolean;
  readonly errorType?: number;
  readonly errorMessage?: string;
  readonly videos?: { readonly mp4?: Readonly<Record<string, string>> };
  readonly video_files_size?: { readonly mp4?: Readonly<Record<string, number>> };
}

interface PlayResponse {
  readonly playlist?: { readonly items?: readonly PlayItem[] };
}

interface Item {
  readonly name?: string;
  readonly contentId: string;
  readonly url: string;
  readonly sizeBytes?: number;
}

function jsNumber(value: string): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Best mp4 entry by the numeric part of its quality key (`720p` -> 720). */
function pickBest(mp4: Readonly<Record<string, string>>): [string, string] | null {
  const entries = Object.entries(mp4).filter(([, url]) => url.length > 0);
  if (entries.length === 0) {
    return null;
  }
  const best = entries.sort(([left], [right]) => jsNumber(right) - jsNumber(left))[0];
  return [best[0], best[1]];
}

async function readText(ctx: HostContext, url: string, headers?: Record<string, string>) {
  const resp = await ctx.http.fetch(url, headers ? { headers } : undefined);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

async function fetchVideoInfo(
  ctx: HostContext,
  videoId: string,
  token: string,
): Promise<VideoInfo | null> {
  const resp = await readText(ctx, `https://www.tvigle.ru/api/video/${videoId}/`, {
    Authorization: `Token ${token}`,
  });
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    return null;
  }
  try {
    return parseJsonObject<VideoInfo>(resp.text, "tvigle video");
  } catch {
    return null;
  }
}

async function findVideo(ctx: HostContext, url: string): Promise<VideoInfo | null> {
  const tokenResp = await readText(ctx, "https://www.tvigle.ru/api/bff/updateAppToken");
  if (tokenResp.status < 200 || tokenResp.status >= 300) {
    throw new Error(`tvigle token returned HTTP ${tokenResp.status}`);
  }
  const token = parseJsonObject<{ readonly token?: string }>(tokenResp.text, "tvigle token").token;
  if (!token) {
    throw new Error("tvigle token missing");
  }

  const embedded = CLOUD_URL_RE.exec(url)?.[1];
  if (embedded) {
    return (await fetchVideoInfo(ctx, embedded, token)) ?? { content_id: embedded };
  }

  const page = await readText(ctx, url);
  if (page.status === 404) {
    return null;
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`tvigle page returned HTTP ${page.status}`);
  }
  for (const candidate of VIDEO_ID_RES) {
    const videoId = candidate.exec(page.text)?.[1];
    if (!videoId) {
      continue;
    }
    const info = await fetchVideoInfo(ctx, videoId, token);
    if (info) {
      return info;
    }
  }
  return null;
}

async function readItem(ctx: HostContext, url: string): Promise<Item | null> {
  const info = await findVideo(ctx, url);
  if (!info?.content_id) {
    return null;
  }
  const contentId = String(info.content_id);
  const resp = await readText(ctx, `https://cloud.tvigle.ru/api/play/video/${contentId}/`);
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`tvigle play returned HTTP ${resp.status}`);
  }
  const item = parseJsonObject<PlayResponse>(resp.text, "tvigle play").playlist?.items?.[0];
  if (!item) {
    return null;
  }
  if (item.isGeoBlocked === true) {
    throw new Error(`geo-blocked: ${item.errorMessage ?? "not available in your country"}`);
  }
  if (item.errorType === 1 || item.errorType === 7) {
    return null;
  }
  if (item.errorType !== undefined) {
    throw new Error(`tvigle error ${item.errorType}`);
  }
  const best = pickBest(item.videos?.mp4 ?? {});
  if (!best) {
    throw new Error("tvigle video has no mp4 stream");
  }
  const size = item.video_files_size?.mp4?.[best[0]];
  return {
    name: info.name,
    contentId,
    url: resolveRelativeUrl("https://cloud.tvigle.ru/", best[1]) ?? best[1],
    sizeBytes: typeof size === "number" && size > 0 ? size : undefined,
  };
}

function isTvigleUrl(url: string): boolean {
  return CLOUD_URL_RE.test(url) || PAGE_URL_RE.test(url);
}

export default defineHosterPlugin({
  manifest: {
    id: "tvigle",
    name: "Tvigle",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://cloud\\.tvigle\\.ru/video/\\d+",
      "^https?://www\\.tvigle\\.ru/video/[a-z0-9-]+/",
    ],
  },

  canHandle(url: string): boolean {
    return isTvigleUrl(url);
  },

  async checkOnline(ctx, url) {
    const item = await readItem(ctx, url);
    if (!item) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: safeName(item.name, item.contentId, ".mp4"),
      sizeBytes: item.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const item = await readItem(ctx, url);
    if (!item) {
      throw new Error("tvigle video not found");
    }
    return { url: item.url, filename: safeName(item.name, item.contentId, ".mp4") };
  },
});
