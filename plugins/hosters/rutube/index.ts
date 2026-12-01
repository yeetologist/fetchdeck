import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE = /^https?:\/\/(?:www\.|video\.)?rutube\.ru\/video\/([a-f0-9]{32}|\d{3,})/i;
const API_BASE = "https://rutube.ru/api/play/options/";

interface PlayOptions {
  readonly has_video?: boolean;
  readonly effective_video?: string;
  readonly title?: string;
  readonly author?: { readonly name?: string };
  readonly video_balancer?: { readonly default?: string; readonly m3u8?: string };
  readonly detail?: {
    readonly type?: string;
    readonly languages?: readonly { readonly title?: string }[];
  };
}

function extractVideoId(url: string): string | null {
  const match = VIDEO_URL_RE.exec(url);
  return match ? match[1] : null;
}

async function fetchOptions(
  ctx: HostContext,
  videoId: string,
  url: string,
): Promise<PlayOptions | null> {
  const api =
    `${API_BASE}${videoId}/?no_404=true&referer=${encodeURIComponent(url)}` +
    "&pver=v2&client=wdp&mq=all&av1=1&ac_client=web&ver=2.117.0&ad_ver=v2&cvid=&ac_request_id=";
  const resp = await ctx.http.fetch(api, { headers: { Accept: "application/json" } });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rutube api returned HTTP ${resp.status}`);
  }
  return parseJsonObject<PlayOptions>(resp.text, "rutube api");
}

function unavailableReason(options: PlayOptions): string {
  const title = options.detail?.languages?.[0]?.title;
  const type = options.detail?.type ?? "";
  if (type.toLowerCase() === "blocking_rule") {
    return `geo-blocked: ${title ?? "not available in your country"}`;
  }
  return title ? `video offline: ${title}` : "video not found";
}

export default defineHosterPlugin({
  manifest: {
    id: "rutube",
    name: "RUTUBE",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:www\\.|video\\.)?rutube\\.ru/video/(?:[a-f0-9]{32}|\\d{3,}).*$"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return extractVideoId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid rutube video url");
    }
    const options = await fetchOptions(ctx, videoId, url);
    if (!options || options.has_video === false || !options.effective_video) {
      return { state: "offline" };
    }
    const title = (options.title ?? "").trim();
    return { state: "online", filename: title.length > 0 ? `${title}.mp4` : undefined };
  },

  async resolveDownload(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid rutube video url");
    }
    const options = await fetchOptions(ctx, videoId, url);
    if (!options || options.has_video === false) {
      throw new Error(options ? unavailableReason(options) : "video not found");
    }
    const master = options.video_balancer?.m3u8 ?? "";
    if (master.length === 0) {
      // The desktop plugin falls back to Adobe HDS (`.f4m`), which the core does not download.
      throw new Error("rutube only offers an HDS/DASH stream for this video: needs DASH");
    }
    const title = (options.title ?? "").trim();
    return {
      url: master,
      filename: title.length > 0 ? `${title}.mp4` : undefined,
      hls: !/\.m3u8(?:[?#]|$)/i.test(master),
    };
  },
});
