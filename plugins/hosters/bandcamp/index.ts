import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const TRACK_URL_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?bandcamp\.com\/track\/([a-z0-9\-_]+)/i;
const TRALBUM_RE = /data-tralbum="([^"]+)"/;
const TRACK_ID_RE = /<!-- track id (\d+) -->/;

interface TrackFile {
  readonly "mp3-128"?: string;
}

interface TrackInfo {
  readonly id?: number;
  readonly track_id?: number;
  readonly artist?: string;
  readonly title?: string;
  readonly track_num?: number;
  readonly duration?: number;
  readonly file?: TrackFile;
}

interface Tralbum {
  readonly artist?: string;
  readonly trackinfo?: readonly TrackInfo[];
}

interface BandcampTrack {
  readonly url: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

function findTrack(tralbum: Tralbum, page: string): TrackInfo | null {
  const tracks = tralbum.trackinfo ?? [];
  const wanted = TRACK_ID_RE.exec(page)?.[1];
  const match = wanted
    ? tracks.find((track) => String(track.id ?? track.track_id ?? "") === wanted)
    : undefined;
  return match ?? tracks[0] ?? null;
}

function clean(value: string | undefined): string {
  return decodeHtmlEntities(value ?? "").trim();
}

async function fetchTrack(ctx: HostContext, url: string): Promise<BandcampTrack | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || /Sorry\s*,\s*that something isn(?:'|’)t here/i.test(resp.text)) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bandcamp returned HTTP ${resp.status}`);
  }
  const raw = TRALBUM_RE.exec(resp.text)?.[1];
  if (!raw) {
    return null;
  }
  const tralbum = parseJsonObject<Tralbum>(decodeHtmlEntities(raw), "bandcamp");
  const track = findTrack(tralbum, resp.text);
  const directUrl = track?.file?.["mp3-128"];
  if (!track || !directUrl) {
    throw new Error("this bandcamp track has no free mp3 stream (paid release)");
  }
  const artist = clean(track.artist) || clean(tralbum.artist);
  const title = clean(track.title) || "track";
  const duration = typeof track.duration === "number" ? track.duration : 0;
  return {
    url: directUrl,
    // shortcut: the fixed `artist - title` name; the desktop plugin exposes a configurable pattern.
    filename: `${artist.length > 0 ? `${artist} - ` : ""}${title}.mp3`,
    sizeBytes: duration > 0 ? duration * 16 * 1024 : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "bandcamp",
    name: "Bandcamp",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:[a-z0-9-]+\\.)?bandcamp\\.com/track/[a-z0-9\\-_]+.*$"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return TRACK_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (!TRACK_URL_RE.test(url)) {
      throw new Error("invalid bandcamp track url");
    }
    const track = await fetchTrack(ctx, url);
    if (!track) {
      return { state: "offline" };
    }
    return { state: "online", filename: track.filename, sizeBytes: track.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    if (!TRACK_URL_RE.test(url)) {
      throw new Error("invalid bandcamp track url");
    }
    const track = await fetchTrack(ctx, url);
    if (!track) {
      throw new Error("track not found");
    }
    return { url: track.url, filename: track.filename };
  },
});
