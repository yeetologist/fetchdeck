import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)(?:\/[0-9a-z]{6,})?(?:[/?#].*)?$/i;
const PLAYER_TITLE_RE = /<title>([^<]*)<\/title>/i;

interface ProgressiveFile {
  readonly quality?: string;
  readonly width?: number;
  readonly height?: number;
  readonly url?: string;
}

interface PlayerConfig {
  readonly video?: {
    readonly id?: number;
    readonly title?: string;
    readonly width?: number;
    readonly height?: number;
  };
  readonly request?: {
    readonly files?: {
      readonly progressive?: readonly ProgressiveFile[];
      readonly hls?: {
        readonly default_cdn?: string;
        readonly cdns?: Readonly<Record<string, { readonly url?: string }>>;
        readonly url?: string;
      };
    };
  };
}

export interface VideoInfo {
  readonly title: string;
  readonly progressive: readonly ProgressiveFile[];
  readonly hlsUrl?: string;
}

export function extractVideoId(url: string): string | null {
  const match = VIDEO_URL_RE.exec(url);
  return match ? match[1] : null;
}

/** The embedded player always ships its `playerConfig` JSON, which holds the file list. */
export function readPlayerConfig(page: string): PlayerConfig | null {
  const marker = page.indexOf("window.playerConfig = ");
  if (marker < 0) {
    return null;
  }
  const start = marker + "window.playerConfig = ".length;
  const end = page.indexOf("</script>", start);
  if (end < 0) {
    return null;
  }
  const raw = page.slice(start, end).trim().replace(/;$/, "");
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as PlayerConfig;
    }
  } catch {
    // Handled as "no config" below.
  }
  return null;
}

function hlsUrl(config: PlayerConfig): string | undefined {
  const hls = config.request?.files?.hls;
  if (!hls) {
    return undefined;
  }
  const cdns = hls.cdns ?? {};
  const preferred = hls.default_cdn ? cdns[hls.default_cdn]?.url : undefined;
  if (preferred) {
    return preferred;
  }
  for (const cdn of Object.values(cdns)) {
    if (typeof cdn?.url === "string" && cdn.url.length > 0) {
      return cdn.url;
    }
  }
  return typeof hls.url === "string" && hls.url.length > 0 ? hls.url : undefined;
}

function pageTitle(page: string): string | undefined {
  const match = PLAYER_TITLE_RE.exec(page);
  const title = match?.[1]?.trim();
  return title && title.length > 0 ? title : undefined;
}

/** `null` means the video is gone; a page without `playerConfig` is not a video page at all. */
export async function fetchVideoInfo(
  ctx: HostContext,
  videoId: string,
): Promise<{ readonly found: false } | { readonly found: true; readonly info: VideoInfo }> {
  const resp = await ctx.http.fetch(`https://player.vimeo.com/video/${videoId}`, {
    headers: { "Accept-Language": "en" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.status === 403) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vimeo player returned HTTP ${resp.status}`);
  }
  if (/This video does not exist|Private Video on Vimeo/i.test(resp.text)) {
    return { found: false };
  }
  const config = readPlayerConfig(resp.text);
  if (!config?.video) {
    if (resp.text.includes("window.playerConfig")) {
      return { found: false };
    }
    throw new Error("vimeo player page has no player config");
  }
  const title = config.video.title?.trim() || pageTitle(resp.text) || videoId;
  return {
    found: true,
    info: {
      title,
      progressive: config.request?.files?.progressive ?? [],
      hlsUrl: hlsUrl(config),
    },
  };
}

function bestProgressive(files: readonly ProgressiveFile[]): ProgressiveFile | undefined {
  let best: ProgressiveFile | undefined;
  for (const file of files) {
    if (typeof file.url !== "string" || file.url.length === 0) {
      continue;
    }
    const height = typeof file.height === "number" ? file.height : 0;
    const bestHeight = typeof best?.height === "number" ? best.height : -1;
    if (!best || height > bestHeight) {
      best = file;
    }
  }
  return best;
}

function videoFilename(title: string, fallback: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]+/g, " ").trim();
  return `${cleaned.length > 0 ? cleaned : fallback}.mp4`;
}

export default defineHosterPlugin({
  manifest: {
    id: "vimeo",
    name: "Vimeo",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.|player\\.)?vimeo\\.com/(?:video/)?\\d+(?:/[0-9a-z]{6,})?(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return extractVideoId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid vimeo url");
    }
    const result = await fetchVideoInfo(ctx, videoId);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: videoFilename(result.info.title, videoId) };
  },

  async resolveDownload(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid vimeo url");
    }
    const result = await fetchVideoInfo(ctx, videoId);
    if (!result.found) {
      throw new Error("video not found");
    }
    const filename = videoFilename(result.info.title, videoId);
    const progressive = bestProgressive(result.info.progressive);
    if (progressive?.url) {
      return { url: progressive.url, filename };
    }
    if (result.info.hlsUrl) {
      // HLS with separate audio tracks; the core downloads the playlist itself.
      return { url: result.info.hlsUrl, filename };
    }
    // shortcut: DASH-only videos (separate audio, no HLS playlist offered) need a muxer, add DASH support here.
    throw new Error("needs DASH: vimeo video only offers a DASH stream");
  },
});
