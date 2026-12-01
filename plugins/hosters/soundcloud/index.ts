import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://api-v2.soundcloud.com";
const TRACK_PAGE_RE =
  /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)(?:[/?#]|$)/i;
const RESERVED_PATHS = new Set([
  "discover",
  "search",
  "stream",
  "upload",
  "you",
  "pages",
  "imprint",
  "terms-of-use",
  "community-guidelines",
  "jobs",
  "press",
  "mobile",
  "people",
  "settings",
  "messages",
  "notifications",
  "premium",
  "charts",
]);
/** Second path segment of a playlist/user listing, which the set crawler owns. */
const RESERVED_SECTIONS = new Set([
  "sets",
  "albums",
  "tracks",
  "likes",
  "reposts",
  "popular-tracks",
  "comments",
  "followers",
  "following",
]);
const HYDRATION_RE = /window\.__sc_hydration\s*=\s*(\[.*?\]);/;
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|]+/g;
const PREFERRED_PRESETS = ["mp3_128", "mp3_64", "aac_160k", "aac_96k"];

interface Transcoding {
  readonly url?: string;
  readonly preset?: string;
  readonly protocol?: string;
  readonly quality?: string;
  readonly format?: { readonly mime_type?: string };
}

interface Sound {
  readonly id?: number;
  readonly kind?: string;
  readonly title?: string;
  readonly state?: string;
  readonly policy?: string;
  readonly duration?: number;
  readonly secret_token?: string;
  readonly user?: { readonly username?: string };
  readonly media?: { readonly transcodings?: readonly Transcoding[] };
}

interface Hydratable {
  readonly hydratable?: string;
  readonly data?: unknown;
}

interface TrackPage {
  readonly clientId: string | null;
  readonly sound: Sound | null;
}

function pageUnusable(url: string): boolean {
  const match = TRACK_PAGE_RE.exec(url);
  if (!match || RESERVED_PATHS.has(match[1].toLowerCase())) {
    return true;
  }
  return RESERVED_SECTIONS.has(match[2].toLowerCase());
}

function parseHydration(text: string): TrackPage {
  const raw = HYDRATION_RE.exec(text);
  if (!raw) {
    return { clientId: null, sound: null };
  }
  const entries = JSON.parse(raw[1]) as readonly Hydratable[];
  let clientId: string | null = null;
  let sound: Sound | null = null;
  for (const entry of entries) {
    if (entry.hydratable === "apiClient") {
      const data = entry.data as { readonly id?: string } | undefined;
      clientId = data?.id ?? null;
    } else if (entry.hydratable === "sound") {
      sound = (entry.data as Sound | undefined) ?? null;
    }
  }
  return { clientId, sound };
}

async function fetchTrackPage(ctx: HostContext, url: string): Promise<TrackPage> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { clientId: null, sound: null };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`soundcloud returned HTTP ${resp.status}`);
  }
  return parseHydration(resp.text);
}

/** Page hydration carries no transcoding protocol, so the full track comes from the API. */
async function fetchTrack(ctx: HostContext, trackId: number, clientId: string): Promise<Sound> {
  const resp = await ctx.http.fetch(`${API_BASE}/tracks/${trackId}?client_id=${clientId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error("soundcloud track not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`soundcloud api returned HTTP ${resp.status}`);
  }
  return parseJsonObject<Sound>(resp.text, "soundcloud api");
}

function chooseTranscoding(transcodings: readonly Transcoding[]): Transcoding | undefined {
  const usable = transcodings.filter(
    (transcoding) =>
      transcoding.url && !(transcoding.protocol ?? "").toLowerCase().includes("encrypted"),
  );
  const progressive = usable.filter(
    (transcoding) => (transcoding.protocol ?? "").toLowerCase() === "progressive",
  );
  for (const preset of PREFERRED_PRESETS) {
    const hit = progressive.find((transcoding) => transcoding.preset === preset);
    if (hit) {
      return hit;
    }
  }
  if (progressive.length > 0) {
    return progressive[0];
  }
  // Only HLS left: adaptive ("abr") first, then the highest named bitrate.
  const hls = usable.filter((transcoding) =>
    (transcoding.protocol ?? "").toLowerCase().includes("hls"),
  );
  return hls.find((transcoding) => transcoding.preset === "abr_sq") ?? hls[0];
}

function filenameFor(sound: Sound, transcoding: Transcoding | undefined): string {
  const clean = (value: string | undefined) =>
    (value ?? "")
      .replace(ILLEGAL_FILENAME_CHARS, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80)
      .trim();
  const title = clean(sound.title);
  const artist = clean(sound.user?.username);
  const mime = transcoding?.format?.mime_type ?? "";
  const extension = mime.includes("mp4") ? "m4a" : "mp3";
  const base = title.length > 0 ? title : `soundcloud_${sound.id ?? "track"}`;
  return `${artist.length > 0 ? `${artist} - ` : ""}${base}.${extension}`;
}

export default defineHosterPlugin({
  manifest: {
    id: "soundcloud",
    name: "SoundCloud",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.|m\\.)?soundcloud\\.com/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+(?:[/?#].*)?$",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return !pageUnusable(url);
  },

  async checkOnline(ctx, url) {
    const { sound } = await fetchTrackPage(ctx, url);
    if (sound?.kind !== "track") {
      return { state: "offline" };
    }
    const state = (sound.state ?? "").toLowerCase();
    if (state.length > 0 && state !== "finished") {
      return { state: "offline" };
    }
    if ((sound.policy ?? "").toUpperCase() === "BLOCK") {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFor(sound, undefined) };
  },

  async resolveDownload(ctx, url) {
    const { clientId, sound } = await fetchTrackPage(ctx, url);
    if (!sound?.id || sound.kind !== "track") {
      throw new Error("soundcloud track not found");
    }
    if (!clientId) {
      throw new Error("soundcloud did not expose a client id");
    }
    const secret = sound.secret_token
      ? `&secret_token=${encodeURIComponent(sound.secret_token)}`
      : "";
    const track = await fetchTrack(ctx, sound.id, clientId);
    const transcoding = chooseTranscoding(track.media?.transcodings ?? []);
    if (!transcoding?.url) {
      throw new Error("soundcloud track has no playable stream (DRM protected or premium only)");
    }
    const resp = await ctx.http.fetch(`${transcoding.url}?client_id=${clientId}${secret}`, {
      headers: { Accept: "application/json" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`soundcloud stream returned HTTP ${resp.status}`);
    }
    const stream = parseJsonObject<{ readonly url?: string }>(resp.text, "soundcloud stream");
    if (!stream.url) {
      throw new Error("soundcloud did not return a stream url");
    }
    return { url: stream.url, filename: filenameFor(track, transcoding) };
  },
});
