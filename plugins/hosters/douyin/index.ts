import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.)?(?:douyin\.com|iesdouyin\.com)\/(?:share\/)?video\/(\d+)/i;
const API_BASE = "https://www.iesdouyin.com/web/api/v2/aweme/iteminfo/?item_ids=";

interface AwemeVideo {
  readonly play_addr?: { readonly url_list?: readonly string[] };
}

interface Aweme {
  readonly author?: { readonly nickname?: string };
  readonly create_time?: number;
  readonly video?: AwemeVideo;
}

interface AwemeResponse {
  readonly item_list?: readonly Aweme[];
}

interface DouyinItem {
  readonly aweme: Aweme;
  readonly videoUrl: string;
}

function extractVideoId(url: string): string | null {
  const match = VIDEO_URL_RE.exec(url);
  return match ? match[1] : null;
}

async function fetchItem(ctx: HostContext, videoId: string): Promise<DouyinItem | null> {
  const resp = await ctx.http.fetch(`${API_BASE}${videoId}`, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`douyin api returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<AwemeResponse>(resp.text, "douyin api");
  const aweme = data.item_list?.[0];
  const videoUrl = aweme?.video?.play_addr?.url_list?.[0];
  if (!aweme || !videoUrl) {
    return null;
  }
  return { aweme, videoUrl };
}

function filenameFor(item: DouyinItem, videoId: string): string {
  const created = typeof item.aweme.create_time === "number" ? item.aweme.create_time : 0;
  const date = created > 0 ? new Date(created * 1000).toISOString().slice(0, 10) : "";
  const author = (item.aweme.author?.nickname ?? "").trim();
  return `${[date, author, videoId].filter((part) => part.length > 0).join("_")}.mp4`;
}

export default defineHosterPlugin({
  manifest: {
    id: "douyin",
    name: "Douyin",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:www\\.)?(?:douyin\\.com|iesdouyin\\.com)/(?:share/)?video/\\d+.*$"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return extractVideoId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid douyin video url");
    }
    // shortcut: the item-info API only; the website's RENDER_DATA player carries extra formats.
    const item = await fetchItem(ctx, videoId);
    if (!item) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFor(item, videoId) };
  },

  async resolveDownload(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid douyin video url");
    }
    const item = await fetchItem(ctx, videoId);
    if (!item) {
      throw new Error("video not found");
    }
    // The play url is short-lived and single-use: the host must open it right away.
    return { url: item.videoUrl, filename: filenameFor(item, videoId) };
  },
});
