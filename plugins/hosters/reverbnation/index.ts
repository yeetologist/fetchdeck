import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?reverbnation\\.com/([^/?#]+)/song/(\\d+)-([a-z0-9\\-]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const CONFIG_RE = /var config\s*=\s*(\{[\s\S]*?\});/;

interface Song {
  readonly name?: string;
  readonly url?: string;
  readonly duration?: number;
  readonly bitrate?: number;
  readonly artist?: { readonly name?: string };
}

interface Config {
  readonly PRIMARY_SONG?: Song | null;
}

type Info =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly url: string;
      readonly filename: string;
      readonly sizeBytes?: number;
    };

async function info(ctx: HostContext, url: string): Promise<Info> {
  if (!URL_RE.test(url)) {
    throw new Error("invalid reverbnation url");
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`reverbnation returned HTTP ${resp.status}`);
  }
  const json = CONFIG_RE.exec(resp.text)?.[1];
  if (!json) {
    return { found: false };
  }
  const song = parseJsonObject<Config>(json, "reverbnation").PRIMARY_SONG;
  if (!song?.url) {
    return { found: false };
  }
  const id = URL_RE.exec(url)?.[2] ?? "song";
  const artist = song.artist?.name ?? URL_RE.exec(url)?.[1] ?? "reverbnation";
  const duration = Number(song.duration ?? 0);
  const bitrate = Number(song.bitrate ?? 0);
  // ReverbNation reports kbit/s, so the estimate is (seconds * kbit/s * 1024) / 8.
  const sizeBytes =
    duration > 0 && bitrate > 0 ? Math.round((duration * bitrate * 1024) / 8) : undefined;
  return {
    found: true,
    url: song.url,
    filename: safeName(`${artist} - ${song.name ?? id}`, id, ".mp3"),
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "reverbnation",
    name: "ReverbNation",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: r.filename, sizeBytes: r.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("reverbnation song not found");
    }
    return { url: r.url, filename: r.filename };
  },
});
