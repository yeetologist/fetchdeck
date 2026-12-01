import type { HostContext } from "../sdk/index.ts";
import { blockedError, isChallenge } from "../sdk/index.ts";
import { utf8Bytes } from "./common.ts";
import { bytesToBase64 } from "./mega.ts";
import { hmacSha1 } from "./sha1.ts";

export const API_BASE = "https://api.audiomack.com/v1";
const CONSUMER_KEY = "audiomack-js";
const CONSUMER_SECRET = "f3ac5b086f3eab260520d8e3049561e6";
const OG_URL_RE = /"og:url"\s+content="([^"]+)"/i;
const OG_SONG_RE = /\/([^/]+)\/song\/([^/?#]+)/i;
const OG_LIST_RE = /\/([^/]+)\/(album|playlist)\/([^/?#]+)/i;

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** RFC 3986 percent-encoding, as OAuth 1.0 requires (`encodeURIComponent` leaves four extras). */
function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()}`,
  );
}

function nonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/**
 * Signed API url: OAuth 1.0 HMAC-SHA1 over the final query string, in the site's parameter order.
 * `singleSong` adds the `hq`/`section` parameters its player sends for the play endpoint.
 */
function signedUrl(
  params: readonly (readonly [string, string])[],
  url: string,
  singleSong: boolean,
): string {
  const pairs: (readonly [string, string])[] = [
    ...params,
    ["environment", "desktop-web"],
    ...(singleSong ? ([["hq", "true"]] as (readonly [string, string])[]) : []),
    ["oauth_consumer_key", CONSUMER_KEY],
    ["oauth_nonce", nonce()],
    ["oauth_signature_method", "HMAC-SHA1"],
    ["oauth_timestamp", Math.floor(Date.now() / 1000).toString()],
    ["oauth_version", "1.0"],
    ...(singleSong ? ([["section", "Song Page"]] as (readonly [string, string])[]) : []),
  ];
  const query = pairs.map(([key, value]) => `${key}=${rfc3986(value)}`).join("&");
  const base = `GET&${rfc3986(url)}&${rfc3986(query)}`;
  const signature = bytesToBase64(hmacSha1(utf8Bytes(`${CONSUMER_SECRET}&`), utf8Bytes(base)));
  return `${url}?${query}&oauth_signature=${rfc3986(signature)}`;
}

export async function apiGet(
  ctx: HostContext,
  path: string,
  params: readonly (readonly [string, string])[],
  singleSong: boolean,
): Promise<JsonObject | undefined> {
  const resp = await ctx.http.fetch(signedUrl(params, `${API_BASE}${path}`, singleSong));
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`audiomack api returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("audiomack api returned invalid JSON");
  }
  if (!isObject(parsed)) {
    throw new Error("audiomack api returned invalid JSON");
  }
  return parsed;
}

export interface SongData {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly downloadUrl?: string;
  readonly streamingUrl?: string;
  readonly trackId?: string;
  readonly albumId?: string;
}

export function parseSong(track: JsonObject, playlistPosition?: number): SongData {
  const artist = stringField(track, "artist") ?? "";
  const title = stringField(track, "title") ?? "";
  let filename = `${artist} - ${title}`;
  if (playlistPosition !== undefined && !/^\d+\..+/.test(title)) {
    filename = `${playlistPosition}. ${artist} - ${title}`;
  } else if (/^\d+\..+/.test(title)) {
    filename = title;
  }
  const feat = stringField(track, "featuring");
  if (feat) {
    filename = `${filename} (feat. ${feat.replace(/, ([^,]+)$/, " & $1")})`;
  }
  const duration = Number(track.duration);
  return {
    filename: `${filename}.m4a`,
    sizeBytes:
      Number.isFinite(duration) && duration > 0
        ? Math.round((256 * 1024 * duration) / 8)
        : undefined,
    downloadUrl: stringField(track, "download_url"),
    streamingUrl: stringField(track, "streaming_url"),
    trackId: track.id === undefined ? undefined : String(track.id),
    albumId:
      isObject(track.album_details) && track.album_details.id !== undefined
        ? String(track.album_details.id)
        : undefined,
  };
}

interface MediaPage {
  readonly found: boolean;
  readonly kind: "song" | "album" | "playlist";
  readonly artist?: string;
  readonly slug?: string;
}

/** Fetch a media page and read the canonical kind/artist/slug from its `og:url` head. */
export async function fetchMediaPage(ctx: HostContext, url: string): Promise<MediaPage> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    /(?:This song cannot be found or has been removed|page not found)/i.test(resp.text)
  ) {
    return { found: false, kind: "song" };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`audiomack returned HTTP ${resp.status}`);
  }
  const ogUrl = OG_URL_RE.exec(resp.text)?.[1];
  if (!ogUrl) {
    return { found: false, kind: "song" };
  }
  const song = OG_SONG_RE.exec(ogUrl);
  if (song) {
    return { found: true, kind: "song", artist: song[1], slug: song[2] };
  }
  const list = OG_LIST_RE.exec(ogUrl);
  if (list) {
    return {
      found: true,
      kind: list[2].toLowerCase() === "playlist" ? "playlist" : "album",
      artist: list[1],
      slug: list[3],
    };
  }
  return { found: false, kind: "song" };
}

/** Album/playlist or single-song metadata; `results` of the API response. */
export async function fetchResults(
  ctx: HostContext,
  media: MediaPage,
): Promise<JsonObject | undefined> {
  if (!media.found || !media.artist || !media.slug) {
    return undefined;
  }
  const path =
    media.kind === "song"
      ? `/music/song/${media.artist}/${media.slug}`
      : `/${media.kind}/${media.artist}/${media.slug}`;
  const data = await apiGet(ctx, path, [], false);
  const results = data && isObject(data.results) ? data.results : undefined;
  if (!results || (stringField(results, "status") ?? "").toLowerCase() === "suspended") {
    return undefined;
  }
  return results;
}

export async function fetchSong(ctx: HostContext, artist: string, slug: string) {
  const results = await fetchResults(ctx, {
    found: true,
    kind: "song",
    artist,
    slug,
  });
  return results ? parseSong(results) : undefined;
}
