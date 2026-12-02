import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|old\\.)?bitchute\\.com/video/([A-Za-z0-9\\-_]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const INFO_API = "https://api.bitchute.com/api/beta9/video";
const MEDIA_API = "https://api.bitchute.com/api/beta/video/media";
const HEADERS = {
  Accept: "*/*",
  "Content-Type": "application/json",
  Origin: "https://www.bitchute.com",
  Referer: "https://www.bitchute.com/",
};

interface Video {
  readonly video_name?: string;
  readonly description?: string;
}

interface Media {
  readonly media_url?: string;
}

type Info =
  | { readonly found: false }
  | { readonly found: true; readonly title: string; readonly filename: string };

async function post<T>(ctx: HostContext, api: string, id: string, label: string): Promise<T> {
  const resp = await ctx.http.fetch(api, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ video_id: id }),
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`${label} returned HTTP ${resp.status}`);
  }
  return parseJsonObject<T>(resp.text, label);
}

async function info(ctx: HostContext, url: string): Promise<Info> {
  const id = URL_RE.exec(url)?.[1];
  if (!id) {
    throw new Error("invalid bitchute url");
  }
  const resp = await ctx.http.fetch(INFO_API, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ video_id: id }),
  });
  // 403 means the video is restricted in the current region; both count as offline.
  if (resp.status === 403 || resp.status === 404) {
    return { found: false };
  }
  if (resp.status === 503) {
    throw new Error("bitchute is temporarily unavailable");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bitchute returned HTTP ${resp.status}`);
  }
  const video = parseJsonObject<Video>(resp.text, "bitchute video");
  if (!video.video_name) {
    return { found: false };
  }
  return {
    found: true,
    title: video.video_name,
    filename: safeName(video.video_name, id, ".mp4"),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "bitchute",
    name: "BitChute",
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
      throw new Error("bitchute video not found");
    }
    const id = URL_RE.exec(url)?.[1] ?? "";
    const media = await post<Media>(ctx, MEDIA_API, id, "bitchute media");
    if (!media.media_url) {
      throw new Error("bitchute video has no media url");
    }
    return { url: media.media_url, filename: r.filename };
  },
});
