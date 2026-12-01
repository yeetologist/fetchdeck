import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://public-api.wordpress.com/rest/v1.1/videos/";
const VIDEO_URL_RE = /^https?:\/\/(?:www\.)?videopress\.com\/(?:embed|v)\/([A-Za-z0-9]+)/i;

interface VideoResponse {
  readonly title?: string;
  readonly original?: string;
}

type VideoInfo =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly privateVideo: boolean;
      readonly title?: string;
      readonly originalUrl?: string;
    };

function extractVideoId(url: string): string | null {
  return VIDEO_URL_RE.exec(url)?.[1] ?? null;
}

function extensionFor(url: string | undefined): string {
  const path = url?.split(/[?#]/)[0].toLowerCase() ?? "";
  return path.endsWith(".flv") ? ".flv" : ".mp4";
}

async function fetchVideo(ctx: HostContext, id: string): Promise<VideoInfo> {
  const resp = await ctx.http.fetch(`${API_BASE}${id}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status === 401) {
    // Private videos answer with 401; they exist but cannot be fetched anonymously.
    return { found: true, privateVideo: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`videopress returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<VideoResponse>(resp.text, "videopress");
  const title = typeof data.title === "string" ? decodeHtmlEntities(data.title).trim() : "";
  const original =
    typeof data.original === "string" ? decodeHtmlEntities(data.original) : undefined;
  return {
    found: true,
    privateVideo: false,
    title: title.length > 0 ? title : undefined,
    originalUrl: original && original.length > 0 ? original : undefined,
  };
}

function buildFilename(info: { title?: string; originalUrl?: string }, id: string): string {
  const ext = extensionFor(info.originalUrl);
  const base = info.title ?? id;
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

export default defineHosterPlugin({
  manifest: {
    id: "videopress",
    name: "VideoPress",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:www\\.)?videopress\\.com/(?:embed|v)/[A-Za-z0-9]+"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return extractVideoId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const id = extractVideoId(url);
    if (!id) {
      throw new Error("invalid videopress url");
    }
    const info = await fetchVideo(ctx, id);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: buildFilename(info, id) };
  },

  async resolveDownload(ctx, url) {
    const id = extractVideoId(url);
    if (!id) {
      throw new Error("invalid videopress url");
    }
    const info = await fetchVideo(ctx, id);
    if (!info.found) {
      throw new Error("video not found");
    }
    if (info.privateVideo) {
      throw new Error("private video");
    }
    if (!info.originalUrl) {
      throw new Error("videopress returned no video file");
    }
    return { url: info.originalUrl, filename: buildFilename(info, id) };
  },
});
