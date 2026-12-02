import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?younow\\.com/[^/?#]+/(\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VideoPath {
  readonly errorCode?: number;
  readonly videoAvailable?: boolean;
  readonly profileUrlString?: string;
  readonly broadcastTitle?: string;
  readonly hls?: string;
}

type Info =
  | { readonly found: false }
  | { readonly found: true; readonly data: VideoPath; readonly filename: string };

async function info(ctx: HostContext, url: string): Promise<Info> {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    throw new Error("invalid younow url");
  }
  const resp = await ctx.http.fetch(
    `https://cdn2.younow.com/php/api/broadcast/videoPath/broadcastId=${fid}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  const data = parseJsonObject<VideoPath>(resp.text, "younow videoPath");
  const code = data.errorCode ?? 0;
  if (code === 247) {
    // Private broadcast: exists, but cannot be downloaded.
    return { found: true, data, filename: `${fid}.mp4` };
  }
  if (code > 0 || data.videoAvailable !== true) {
    return { found: false };
  }
  return {
    found: true,
    data,
    filename: `${data.profileUrlString}_${fid} - ${data.broadcastTitle}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "younow",
    name: "YouNow",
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
      throw new Error("broadcast not found");
    }
    if (r.data.errorCode === 247) {
      throw new Error("private broadcast");
    }
    if (!r.data.hls) {
      throw new Error("younow broadcast has no HLS stream");
    }
    return { url: r.data.hls, filename: r.filename, hls: true };
  },
});
