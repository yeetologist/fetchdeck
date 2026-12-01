import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?tv\\.nrk\\.no/serie/([a-z0-9-]+)(?:/([A-Z]{4}\\d{8}))?/sesong[-/](\\d+)/episode[-/](\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const DEFAULT_API = "https://psapi.nrk.no";
const DEFAULT_KEY = "d1381d92278a47c09066460f2522a67d";

interface Program {
  readonly seriesTitle?: string;
  readonly title?: string;
  readonly availability?: { status?: string };
}

type Info =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly api: string;
      readonly clipId: string;
      readonly available: boolean;
      readonly filename: string;
    };

const pad = (n: string) => n.padStart(2, "0");

async function info(ctx: HostContext, url: string): Promise<Info> {
  const m = URL_RE.exec(url);
  if (!m) {
    throw new Error("invalid nrk url");
  }
  let clipId = m[2];
  let api = DEFAULT_API;
  let key = DEFAULT_KEY;
  if (!clipId) {
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404) {
      return { found: false };
    }
    clipId = /data-program-id="([^"]+)"/.exec(page.text)?.[1] ?? "";
    key = /data-key="([a-f0-9]{32})"/.exec(page.text)?.[1] ?? key;
    api = /data-psapi-base-url="(http[^"]+)"/.exec(page.text)?.[1] ?? api;
    if (!clipId) {
      throw new Error("nrk page has no program id");
    }
  }
  const resp = await ctx.http.fetch(`${api}/programs/${clipId}?apiKey=${key}`);
  if (resp.status === 404) {
    return { found: false };
  }
  const p = parseJsonObject<Program>(resp.text, "nrk program");
  const series = p.seriesTitle ?? m[1].replace(/-/g, " ");
  let filename = `${series}_S${pad(m[3])}E${pad(m[4])}`;
  if (p.title && p.title.toLowerCase() !== series.toLowerCase()) {
    filename += ` - ${p.title}`;
  }
  return {
    found: true,
    api,
    clipId,
    available: p.availability?.status?.toLowerCase() === "available",
    filename: `${filename}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "nrk",
    name: "NRK TV",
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
    return r.found ? { state: "online", filename: r.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("episode not found");
    }
    if (!r.available) {
      throw new Error("content is not downloadable or has not aired yet");
    }
    const resp = await ctx.http.fetch(
      `${r.api}/playback/manifest/program/${r.clipId}?eea-portability=true`,
    );
    const assets =
      parseJsonObject<{
        playable?: { assets?: { format?: string; url?: string; encrypted?: boolean }[] };
      }>(resp.text, "nrk manifest").playable?.assets ?? [];
    const hls = assets.find((a) => a.format?.toUpperCase() === "HLS" && a.url);
    const hds = assets.find((a) => a.format?.toUpperCase() === "HDS" && a.url);
    if (hls?.encrypted) {
      throw new Error("DRM unsupported");
    }
    const master =
      hls?.url ??
      hds?.url
        ?.replace("akamaihd.net/z/", "akamaihd.net/i/")
        .replace("/manifest.f4m", "/master.m3u8");
    if (!master) {
      throw new Error("nrk manifest has no stream");
    }
    return { url: master, filename: r.filename, hls: true };
  },
});
