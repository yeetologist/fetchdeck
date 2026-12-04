import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:[a-z0-9]+\.)?(?:ok\.ru|odnoklassniki\.ru)\/(?:video|videoembed|web-api\/video\/moviePlayer|live)\/(\d+(?:-\d+)?)/i;
const OKVIDEO_RE =
  /data-module="OKVideo"[^>]*data-options="([^<>]+)"[^>]*data-player-container-id=/;
const METADATA_BODY = "st.location=AutoplayLayerMovieRBlock%2FanonymVideo%2Fanonym";
const QUALITY_HEIGHTS: Readonly<Record<string, number>> = {
  full: 1080,
  hd: 720,
  sd: 480,
  low: 360,
  lowest: 240,
  mobile: 144,
};

interface Flashvars {
  readonly metadata?: unknown;
  readonly metadataUrl?: string;
}

interface OkVideo {
  readonly title?: string;
}

interface OkQuality {
  readonly name?: string;
  readonly url?: string;
}

interface OkMetadata {
  readonly movie?: OkVideo;
  readonly videos?: readonly OkQuality[];
  readonly ondemandHls?: string;
  readonly hlsManifestUrl?: string;
}

interface OkPage {
  readonly metadata: OkMetadata | null;
  readonly offline: boolean;
}

function extractVideoId(url: string): string | null {
  const match = VIDEO_URL_RE.exec(url);
  return match ? match[1] : null;
}

function isOfflinePage(status: number, text: string): boolean {
  return (
    status === 404 ||
    text.includes('error-page"') ||
    text.includes("Access to this video has been restricted") ||
    text.includes("Access to the video has been restricted") ||
    text.includes(">Video not found<") ||
    text.includes(">Видео не найдено<")
  );
}

async function metadataFromFlashvars(
  ctx: HostContext,
  flashvars: Flashvars,
): Promise<OkMetadata | null> {
  if (flashvars.metadata !== null && flashvars.metadata !== undefined) {
    if (typeof flashvars.metadata === "object") {
      return flashvars.metadata as OkMetadata;
    }
    if (typeof flashvars.metadata === "string" && flashvars.metadata.trim().length > 0) {
      return parseMetadata(flashvars.metadata);
    }
  }
  const metadataUrl = flashvars.metadataUrl;
  if (!metadataUrl) {
    return null;
  }
  const resp = await ctx.http.fetch(decodeHtmlEntities(metadataUrl), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: METADATA_BODY,
  });
  if (resp.status < 200 || resp.status >= 300) {
    return null;
  }
  return parseMetadata(resp.text);
}

function parseMetadata(text: string): OkMetadata | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" ? (parsed as OkMetadata) : null;
  } catch {
    return null;
  }
}

async function fetchPage(ctx: HostContext, videoId: string): Promise<OkPage> {
  const resp = await ctx.http.fetch(`https://ok.ru/video/${videoId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isOfflinePage(resp.status, resp.text)) {
    return { metadata: null, offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ok.ru returned HTTP ${resp.status}`);
  }
  const options = OKVIDEO_RE.exec(resp.text)?.[1];
  if (!options) {
    return { metadata: null, offline: false };
  }
  let flashvars: Flashvars;
  try {
    const parsed = JSON.parse(decodeHtmlEntities(options)) as { readonly flashvars?: Flashvars };
    flashvars = parsed.flashvars ?? {};
  } catch {
    throw new Error("ok.ru returned invalid player JSON");
  }
  return { metadata: await metadataFromFlashvars(ctx, flashvars), offline: false };
}

function bestHttpUrl(metadata: OkMetadata): string | undefined {
  let best: { readonly height: number; readonly url: string } | null = null;
  for (const quality of metadata.videos ?? []) {
    const name = (quality.name ?? "").toLowerCase();
    const url = quality.url;
    if (!url) {
      continue;
    }
    const height = QUALITY_HEIGHTS[name] ?? 1;
    if (best === null || height > best.height) {
      best = { height, url };
    }
  }
  return best?.url;
}

function titleFor(metadata: OkMetadata): string | undefined {
  const title = (metadata.movie?.title ?? "").trim();
  return title.length > 0 ? decodeHtmlEntities(title) : undefined;
}

async function streamFor(
  ctx: HostContext,
  videoId: string,
): Promise<{ readonly url: string; readonly filename?: string; readonly hls: boolean }> {
  const page = await fetchPage(ctx, videoId);
  if (page.offline) {
    throw new Error("video not found");
  }
  const metadata = page.metadata;
  if (!metadata) {
    throw new Error("ok.ru did not expose any player data");
  }
  const filename = titleFor(metadata) ? `${titleFor(metadata)}.mp4` : `${videoId}.mp4`;
  const httpUrl = bestHttpUrl(metadata);
  if (httpUrl) {
    return { url: httpUrl, filename, hls: false };
  }
  const hlsMaster = metadata.ondemandHls ?? metadata.hlsManifestUrl ?? "";
  if (hlsMaster.length === 0) {
    throw new Error("ok.ru has no playable stream for this video");
  }
  return { url: hlsMaster, filename, hls: !/\.m3u8(?:[?#]|$)/i.test(hlsMaster) };
}

export default defineHosterPlugin({
  manifest: {
    id: "okru",
    name: "Odnoklassniki",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:[a-z0-9]+\\.)?(?:ok\\.ru|odnoklassniki\\.ru)/(?:video|videoembed|web-api/video/moviePlayer|live)/\\d+(?:-\\d+)?.*(?:[/?#].*)?$",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return extractVideoId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid ok.ru video url");
    }
    const page = await fetchPage(ctx, videoId);
    if (page.offline) {
      return { state: "offline" };
    }
    const metadata = page.metadata;
    if (
      !metadata ||
      (!bestHttpUrl(metadata) && !metadata.ondemandHls && !metadata.hlsManifestUrl)
    ) {
      return { state: "unknown" };
    }
    const title = titleFor(metadata);
    return { state: "online", filename: title ? `${title}.mp4` : undefined };
  },

  async resolveDownload(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid ok.ru video url");
    }
    return streamFor(ctx, videoId);
  },
});
