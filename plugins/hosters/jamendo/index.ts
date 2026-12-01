import { sha1Hex } from "../../lib/sha1.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API = "https://www.jamendo.com";
const URL_PATTERN =
  "^https?://(?:www\\.)?(?:jamendo\\.com|jamen\\.do)/(?:[a-z]{2}/)?(?:track|t)/\\d+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TRACK_ID_RE = /(?:track|t)\/(\d+)/i;

interface Track {
  readonly id?: number | string;
  readonly name?: string;
  readonly download?: { readonly mp3?: string };
  readonly status?: { readonly nonAvailabilityReason?: unknown };
}

async function fetchTrack(ctx: HostContext, id: string): Promise<Track | null> {
  const path = "/api/tracks";
  const stamp = Date.now();
  const resp = await ctx.http.fetch(`${API}${path}?id[]=${encodeURIComponent(id)}`, {
    headers: {
      "X-Jam-Call": `$${sha1Hex(path + stamp)}*${stamp}~`,
      "x-jam-version": "2udos4",
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`jamendo API returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("jamendo returned invalid JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("jamendo returned invalid JSON");
  }
  return (parsed as Track[]).find((track) => String(track.id) === id) ?? null;
}

export default defineHosterPlugin({
  manifest: {
    id: "jamendo",
    name: "Jamendo",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const id = TRACK_ID_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("invalid jamendo url");
    }
    const track = await fetchTrack(ctx, id);
    if (!track || track.status?.nonAvailabilityReason != null) {
      return { state: "offline" };
    }
    return { state: "online", filename: safeName(track.name, id, ".mp3") };
  },

  async resolveDownload(ctx, url) {
    const id = TRACK_ID_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("invalid jamendo url");
    }
    const track = await fetchTrack(ctx, id);
    if (!track || track.status?.nonAvailabilityReason != null) {
      throw new Error("jamendo track not found");
    }
    const dlUrl = track.download?.mp3;
    if (!dlUrl) {
      throw new Error("this jamendo track is not downloadable");
    }
    return { url: dlUrl, filename: safeName(track.name, id, ".mp3") };
  },
});
