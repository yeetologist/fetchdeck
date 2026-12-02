import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?(?:svt|svtplay)\\.se/.+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VIDEO_API = "https://api.svt.se/video";

interface Reference {
  readonly url?: string;
  readonly format?: string;
}

interface Video {
  readonly programTitle?: string;
  readonly episodeTitle?: string;
  readonly live?: boolean;
  readonly firstPublished?: string;
  readonly rights?: {
    readonly date?: { readonly forDate?: string };
    readonly validFrom?: string;
  };
  readonly videoReferences?: readonly Reference[];
}

type Info =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly filename: string;
      readonly master: string | null;
      readonly live: boolean;
    };

function videoId(html: string): string | undefined {
  return (
    /"videoSvtId"\s*:\s*"([^"]+)"/.exec(html)?.[1] ??
    /\\"videoSvtId\\"\s*:\s*\\"([^"\\]+)\\"/.exec(html)?.[1] ??
    /data-video-id\s*=\s*"([^"]+)"/i.exec(html)?.[1]
  );
}

function datePart(value: string | undefined): string | undefined {
  return /^\d{4}-\d{2}-\d{2}/.exec(value ?? "")?.[0];
}

async function info(ctx: HostContext, url: string): Promise<Info> {
  if (!URL_RE.test(url)) {
    throw new Error("invalid svt url");
  }
  const page = await ctx.http.fetch(url);
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404) {
    return { found: false };
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`svt page returned HTTP ${page.status}`);
  }
  const id = videoId(page.text);
  if (!id) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(`${VIDEO_API}/${id}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`svt video api returned HTTP ${resp.status}`);
  }
  const video = parseJsonObject<Video>(resp.text, "svt video");
  // The API has moved the broadcast date around; accept the first one present.
  const date = datePart(
    video.rights?.date?.forDate ?? video.rights?.validFrom ?? video.firstPublished,
  );
  let name = date ? `${date}_svtplay_` : "svtplay_";
  name += video.programTitle ?? id;
  if (video.episodeTitle) {
    name += video.episodeTitle;
  }
  const master =
    video.videoReferences?.find((r) => r.format === "hls" && r.url)?.url ??
    video.videoReferences?.find((r) => r.url && /\.m3u8(?:$|\?)/i.test(r.url))?.url ??
    null;
  return {
    found: true,
    filename: safeName(name, id, ".mp4"),
    master,
    live: video.live === true,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "svt",
    name: "SVT Play",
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
      throw new Error("svt video not found");
    }
    if (r.live) {
      throw new Error("svt livestreams are not supported");
    }
    if (!r.master) {
      throw new Error("svt video has no HLS stream");
    }
    return { url: r.master, filename: r.filename, hls: !/\.m3u8(?:$|\?)/i.test(r.master) };
  },
});
