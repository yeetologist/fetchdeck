import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_PATH = "/([a-z]{2})/videos/(\\d{6}-\\d{3}-[A-Z])";
const EMBED_PATH = "/embeds/([a-z]{2})/(\\d{6}-\\d{3}-[A-Z])";
const URL_PATTERNS = [
  `^https?://(?:www\\.)?arte\\.tv${VIDEO_PATH}(?:[/?#].*)?$`,
  `^https?://(?:www\\.)?arte\\.tv${EMBED_PATH}(?:[/?#].*)?$`,
];
const URL_RES = URL_PATTERNS.map((p) => new RegExp(p, "i"));
const OPA_BASE = "https://api.arte.tv/api/opa/v3/programs";
const PLAYER_BASE = "https://api.arte.tv/api/player/v2/config";

interface Video {
  readonly programId?: string;
  readonly kind?: string;
  readonly language?: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly firstBroadcastDate?: string;
  readonly creationDate?: string;
}

interface Program {
  readonly firstBroadcastDate?: string;
  readonly availability?: { readonly hasVideoStreams?: boolean };
  readonly mainVideo?: Video;
}

interface Player {
  readonly data?: {
    readonly attributes?: {
      readonly live?: boolean;
      readonly metadata?: { readonly title?: string; readonly subtitle?: string };
      readonly streams?: readonly { readonly url?: string }[];
    };
  };
}

type Found =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly url: string;
      readonly filename: string;
    };

function parseUrl(url: string): { lang: string; id: string } | null {
  for (const re of URL_RES) {
    const m = re.exec(url);
    if (m) {
      return { lang: m[1], id: m[2] };
    }
  }
  return null;
}

async function info(ctx: HostContext, url: string): Promise<Found> {
  const parsed = parseUrl(url);
  if (!parsed) {
    throw new Error("invalid arte url");
  }
  const programsResp = await ctx.http.fetch(`${OPA_BASE}/${parsed.lang}/${parsed.id}`);
  if (isChallenge(programsResp)) {
    throw blockedError();
  }
  if (programsResp.status === 404) {
    return { found: false };
  }
  if (programsResp.status < 200 || programsResp.status >= 300) {
    throw new Error(`arte programs returned HTTP ${programsResp.status}`);
  }
  const programs =
    parseJsonObject<{ programs?: readonly Program[] }>(programsResp.text, "arte programs")
      .programs ?? [];
  // A program can carry several parts; the first one with a video is the main one.
  const program = programs.find((p) => p.mainVideo && (p.availability?.hasVideoStreams ?? true));
  const video = program?.mainVideo;
  if (!program || !video?.programId) {
    return { found: false };
  }
  if (video.kind?.toUpperCase() === "LIVE") {
    throw new Error("arte livestreams are not supported");
  }
  const language = video.language || parsed.lang;
  const configResp = await ctx.http.fetch(`${PLAYER_BASE}/${language}/${video.programId}`);
  if (configResp.status === 404) {
    return { found: false };
  }
  if (configResp.status < 200 || configResp.status >= 300) {
    throw new Error(`arte player returned HTTP ${configResp.status}`);
  }
  const attributes = parseJsonObject<Player>(configResp.text, "arte player").data?.attributes;
  if (attributes?.live) {
    throw new Error("arte livestreams are not supported");
  }
  // XQ is the highest quality tier; other tiers only appear for older items.
  const streams = attributes?.streams ?? [];
  const stream = streams.find((s) => s.url?.includes("/XQ+")) ?? streams[0];
  if (!stream?.url) {
    return { found: false };
  }
  const date = /^\d{4}-\d{2}-\d{2}/.exec(
    video.firstBroadcastDate ?? video.creationDate ?? program.firstBroadcastDate ?? "",
  )?.[0];
  const title = attributes?.metadata?.title ?? video.title ?? parsed.id;
  const subtitle = attributes?.metadata?.subtitle ?? video.subtitle;
  const name = `${date ? `${date}_` : ""}arte_${title}${subtitle ? ` - ${subtitle}` : ""}`;
  return { found: true, url: stream.url, filename: safeName(name, parsed.id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "arte",
    name: "ARTE",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: URL_PATTERNS,
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RES.some((re) => re.test(url));
  },

  async checkOnline(ctx, url) {
    const r = await info(ctx, url);
    return r.found ? { state: "online", filename: r.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("arte video not found");
    }
    // The player delivers one HLS master whose audio tracks are separate renditions,
    // so a single stream cannot be expressed as a direct mp4.
    return { url: r.url, filename: r.filename, hls: !/\.m3u8(?:$|\?)/i.test(r.url) };
  },
});
