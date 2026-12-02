import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const TALK_URL_RE = /^https?:\/\/(?:www\.)?ted\.com\/talks\/[^/?#]+/i;
const NEXT_DATA_RE = /id="__NEXT_DATA__" type="application\/json">(\{[\s\S]*?\})<\/script>/;

interface StreamResource {
  readonly bitrate?: string | number;
  readonly file?: string;
}

interface VideoData {
  readonly title?: string;
  readonly videoPlayerData?: {
    readonly resources?: { readonly h264?: readonly StreamResource[] };
  };
}

async function fetchVideoData(ctx: HostContext, url: string): Promise<VideoData | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ted.com returned HTTP ${resp.status}`);
  }
  const json = NEXT_DATA_RE.exec(resp.text)?.[1];
  if (!json) {
    return null;
  }
  const root = parseJsonObject<{
    readonly props?: { readonly pageProps?: { readonly videoData?: VideoData } };
  }>(json, "ted.com");
  return root.props?.pageProps?.videoData ?? null;
}

/** Highest-bitrate progressive h264 resource of the talk. */
function bestStream(video: VideoData): string | null {
  let best: { readonly bitrate: number; readonly url: string } | null = null;
  for (const stream of video.videoPlayerData?.resources?.h264 ?? []) {
    if (typeof stream.file !== "string" || stream.file.length === 0) {
      continue;
    }
    const bitrate = Number.parseFloat(String(stream.bitrate ?? "0")) || 0;
    if (best === null || bitrate > best.bitrate) {
      best = { bitrate, url: stream.file };
    }
  }
  return best?.url ?? null;
}

function filenameFor(video: VideoData): string | undefined {
  const title = decodeHtmlEntities((video.title ?? "").trim());
  return title.length > 0 ? `${title}.mp4` : undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "ted-talks",
    name: "TED Talks",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:www\\.)?ted\\.com/talks/[^/?#]+.*$"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return TALK_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const video = await fetchVideoData(ctx, url);
    if (!video || !bestStream(video)) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFor(video) };
  },

  async resolveDownload(ctx, url) {
    const video = await fetchVideoData(ctx, url);
    const stream = video ? bestStream(video) : null;
    if (!video || !stream) {
      throw new Error("talk not found");
    }
    return { url: stream, filename: filenameFor(video) };
  },
});
