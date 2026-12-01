import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const NORMAL_RE = /^https?:\/\/(?:www\.)?video\.mediaset\.it\/video\/.+?\.html/i;
const EMBED_RE = /^https?:\/\/(?:www\.)?video\.mediaset\.it\/player\/playerIFrame\.shtml\?id=\d+/i;
const STREAM_ID_RE = /video\.mediaset\.it\/video\/[^<>/"]*?\/[^<>/"]*?\/(\d+)\//;
const HTML_ID_RE = /(\d+)\.html$/;
const CONFIG_URL = "http://www.video.mediaset.it/player/js/mediaset/Configuration.js";

interface MetaInfo {
  readonly title?: string;
  readonly "production-date"?: string;
}

interface CdnList {
  readonly videoList?: readonly string[];
}

function siteUrl(url: string): string {
  return url.replace(/^http:/i, "https:");
}

function streamId(url: string): string | null {
  return STREAM_ID_RE.exec(url)?.[1] ?? HTML_ID_RE.exec(url)?.[1] ?? null;
}

// dd/MM/yyyy -> yyyy-MM-dd, leaving unknown formats untouched.
function formatDate(input: string | undefined): string | null {
  if (!input) {
    return null;
  }
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input.trim());
  return parts ? `${parts[3]}-${parts[2]}-${parts[1]}` : input.trim();
}

function buildFilename(meta: MetaInfo): string {
  const title = (meta.title ?? "").trim() || "video";
  const date = formatDate(meta["production-date"]);
  return date ? `${date}_video_mediaset_it_${title}` : title;
}

type Info = { readonly found: false } | { readonly found: true; readonly meta: MetaInfo };

async function fetchMetaInfo(ctx: HostContext, id: string): Promise<Info> {
  const resp = await ctx.http.fetch(`http://plr.video.mediaset.it/html/metainfo.sjson?id=${id}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.text.trim() === "{}") {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mediaset metainfo returned HTTP ${resp.status}`);
  }
  return { found: true, meta: parseJsonObject<MetaInfo>(resp.text, "mediaset") };
}

async function pickStream(ctx: HostContext, id: string): Promise<string> {
  const config = await ctx.http.fetch(CONFIG_URL);
  const selector = /var CDN_SELECTOR_URL = (.*?);/.exec(config.text)?.[1] ?? "";
  const cdnBase = selector.includes("mediaset.net")
    ? "http://cdnsel01.mediaset.net/GetCdn.aspx"
    : "http://cdnselector.xuniplay.fdnames.com/GetCDN.aspx";
  const resp = await ctx.http.fetch(`${cdnBase}?format=json&streamid=${id}`);
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mediaset cdn returned HTTP ${resp.status}`);
  }
  const list = parseJsonObject<CdnList>(resp.text, "mediaset cdn").videoList ?? [];
  const usable = list.filter((entry) => typeof entry === "string" && entry.startsWith("http"));
  if (usable.length === 0) {
    throw new Error("mediaset returned no video streams");
  }
  // The list is ordered lowest to highest; prefer the third entry when present.
  return usable.length >= 3 ? usable[2] : usable[usable.length - 1];
}

export default defineHosterPlugin({
  manifest: {
    id: "video-mediaset",
    name: "Video Mediaset",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.)?video\\.mediaset\\.it/video/.+?\\.html",
      "^https?://(?:www\\.)?video\\.mediaset\\.it/player/playerIFrame\\.shtml\\?id=\\d+",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return NORMAL_RE.test(url) || EMBED_RE.test(url);
  },

  async checkOnline(ctx, url) {
    // The embedded player page is not supported by the site itself.
    if (EMBED_RE.test(url)) {
      return { state: "offline" };
    }
    const id = streamId(siteUrl(url));
    if (!id) {
      return { state: "offline" };
    }
    const info = await fetchMetaInfo(ctx, id);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: `${buildFilename(info.meta)}.mp4` };
  },

  async resolveDownload(ctx, url) {
    if (EMBED_RE.test(url)) {
      throw new Error("embedded mediaset videos are not supported");
    }
    const id = streamId(siteUrl(url));
    if (!id) {
      throw new Error("invalid mediaset url");
    }
    const info = await fetchMetaInfo(ctx, id);
    if (!info.found) {
      throw new Error("video not found");
    }
    const stream = await pickStream(ctx, id);
    if (
      stream.includes("Error400") ||
      stream.includes("/Cartello_NotAvailable.wmv") ||
      stream.includes("error/Not_Available.mp4")
    ) {
      throw new Error("geo-blocked or DRM protected");
    }
    const ext = /\.([A-Za-z0-9]{2,4})$/.exec(stream.split(/[?#]/)[0])?.[1] ?? "mp4";
    return { url: stream, filename: `${buildFilename(info.meta)}.${ext.toLowerCase()}` };
  },
});
