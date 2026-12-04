import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?eltrecetv\\.com\\.ar/.+\\d+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PLAYER_DATA_RE = /(playerId\/[^/]+\/contentId\/\d+)/;
const CONTENT_ID_RE = /data-content-id="(\d+)"/;
const SUBTITLE_RE = /class="article__dropline"[^>]*>([^<]+)/;

interface PlayerConfig {
  readonly qualities_array?: readonly { readonly src?: string }[];
  readonly sources?: readonly { readonly src?: string }[];
  readonly m3u8_url?: string;
  readonly video_name?: string;
}

interface VideoInfo {
  readonly found: boolean;
  readonly filename: string;
  readonly hlsUrl: string | null;
}

async function playerConfig(ctx: HostContext, apiUrl: string): Promise<PlayerConfig | null> {
  const resp = await ctx.http.fetch(apiUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`eltrece player API returned HTTP ${resp.status}`);
  }
  return parseJsonObject<PlayerConfig>(resp.text, "eltrece player");
}

async function inspect(ctx: HostContext, url: string): Promise<VideoInfo> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const fid = /(\d+)\/?$/.exec(url)?.[1] ?? "video";
  const fallback = safeName(undefined, fid, ".mp4");
  if (resp.status === 404 || resp.status === 410) {
    return { found: false, filename: fallback, hlsUrl: null };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`eltrecetv returned HTTP ${resp.status}`);
  }

  const subtitle = SUBTITLE_RE.exec(resp.text)?.[1];
  const playerData = PLAYER_DATA_RE.exec(resp.text)?.[1];
  const contentId = CONTENT_ID_RE.exec(resp.text)?.[1];
  let config: PlayerConfig | null = null;
  if (playerData) {
    config = await playerConfig(ctx, `https://api.vodgc.net/player/conf/${playerData}`);
  } else if (contentId) {
    config = await playerConfig(ctx, `https://genoa-player-api.vodgc.net/content/${contentId}`);
  }
  if (!config) {
    return { found: false, filename: fallback, hlsUrl: null };
  }

  const hlsUrl =
    config.qualities_array?.[0]?.src ?? config.sources?.[0]?.src ?? config.m3u8_url ?? null;
  const title = decodeHtmlEntities(config.video_name ?? "").trim();
  const cleanSubtitle = decodeHtmlEntities(subtitle ?? "").trim();
  const filename =
    title && cleanSubtitle
      ? safeName(`${title} - ${cleanSubtitle}`, fid, ".mp4")
      : safeName(title || cleanSubtitle, fid, ".mp4");
  return { found: hlsUrl !== null, filename, hlsUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "eltrece",
    name: "eltrece",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await inspect(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await inspect(ctx, url);
    if (!info.found || !info.hlsUrl) {
      throw new Error("eltrecetv video not found");
    }
    return {
      url: info.hlsUrl,
      filename: info.filename,
      hls: !/\.m3u8(?:[?#]|$)/i.test(info.hlsUrl),
    };
  },
});
