import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VOD_URL_RE = /^https?:\/\/(?:www\.|m\.)?twitch\.tv\/videos\/(\d+)/i;
const CLIP_URL_RE =
  /^https?:\/\/(?:clips\.twitch\.tv\/([A-Za-z0-9_-]+)|(?:www\.|m\.)?twitch\.tv\/[^/]+\/clip\/([A-Za-z0-9_-]+))/i;

/** Public web client id; the player sends the same value. */
const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const GQL_URL = "https://gql.twitch.tv/gql";
const VOD_QUERY =
  'query($id:ID!){video(id:$id){title playbackAccessToken(params:{platform:"web",playerBackend:"mediaplayer",playerType:"site"}){signature value}}}';

type JsonObject = Record<string, unknown>;

interface Media {
  readonly url: string;
  readonly filename: string;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function nested(value: unknown, ...keys: readonly string[]): unknown {
  let current = value;
  for (const key of keys) {
    current = isObject(current) ? current[key] : undefined;
  }
  return current;
}

/** The usher playlist needs the signed playback token of the requested VOD. */
async function vod(ctx: HostContext, id: string): Promise<Media | null> {
  const resp = await ctx.http.fetch(GQL_URL, {
    method: "POST",
    headers: { "Client-ID": CLIENT_ID, "Content-Type": "application/json" },
    body: JSON.stringify({ query: VOD_QUERY, variables: { id } }),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`twitch returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<JsonObject>(resp.text, "twitch");
  const video = nested(body, "data", "video");
  const token = str(nested(video, "playbackAccessToken", "value"));
  const signature = str(nested(video, "playbackAccessToken", "signature"));
  if (!isObject(video) || !token || !signature) {
    return null;
  }
  const title = decodeHtmlEntities(str(video.title) ?? id).trim();
  const query = `allow_source=true&allow_audio_only=true&nauth=${encodeURIComponent(token)}&nauthsig=${signature}&player=twitchweb&type=any`;
  return { url: `https://usher.ttvnw.net/vod/${id}.m3u8?${query}`, filename: `${title}.mp4` };
}

/** Clips expose their mp4 in the page metadata; no signed token is needed for that file. */
async function clip(ctx: HostContext, slug: string, pageUrl: string): Promise<Media | null> {
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`twitch returned HTTP ${resp.status}`);
  }
  const direct = /<meta[^>]+property="og:video"[^>]+content="([^"]+)"/i.exec(resp.text)?.[1];
  const rawTitle = /<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i.exec(resp.text)?.[1];
  if (!direct) {
    return null;
  }
  const title = decodeHtmlEntities(rawTitle ?? slug).trim() || slug;
  return { url: direct, filename: `${title}.mp4` };
}

async function probe(ctx: HostContext, url: string): Promise<Media | null> {
  const vodId = VOD_URL_RE.exec(url)?.[1];
  if (vodId) {
    return vod(ctx, vodId);
  }
  const clipMatch = CLIP_URL_RE.exec(url);
  const slug = clipMatch?.[1] ?? clipMatch?.[2];
  if (slug) {
    return clip(ctx, slug, `https://clips.twitch.tv/${slug}`);
  }
  // Live channels have no finite stream; only VODs and clips are downloadable.
  throw new Error("needs a vod or clip url");
}

export default defineHosterPlugin({
  manifest: {
    id: "twitch",
    name: "Twitch",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.|m\\.)?twitch\\.tv/videos/\\d+",
      "^https?://clips\\.twitch\\.tv/[A-Za-z0-9_-]+",
      "^https?://(?:www\\.|m\\.)?twitch\\.tv/[^/]+/clip/[A-Za-z0-9_-]+",
    ],
  },

  canHandle(url: string): boolean {
    return VOD_URL_RE.test(url) || CLIP_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const media = await probe(ctx, url);
    if (!media) {
      return { state: "offline" };
    }
    return { state: "online", filename: media.filename };
  },

  async resolveDownload(ctx, url) {
    const media = await probe(ctx, url);
    if (!media) {
      throw new Error(CLIP_URL_RE.test(url) ? "clip not found" : "video not found");
    }
    return media;
  },
});
