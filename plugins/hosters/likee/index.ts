import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const SHORT_RE = /^https?:\/\/l\.likee\.video\/v\/([A-Za-z0-9]+)/i;
const POST_RE = /^https?:\/\/(?:www\.)?likee\.video\/@([^/]+)\/video\/(\d+)/i;
const TRENDING_RE = /^https?:\/\/(?:www\.)?likee\.video\/trending\?postId=(\d+)/i;

const API_URL = "https://api.like-video.com/likee-activity-flow-micro/videoApi/getVideoInfo";

interface VideoInfo {
  readonly postId?: string;
  readonly title?: string;
  readonly nickname?: string;
  readonly postTime?: string;
  readonly videoUrl?: string;
}

interface ApiResponse {
  readonly data?: {
    readonly videoList?: readonly VideoInfo[];
  };
}

function extractPostId(url: string): string | null {
  return SHORT_RE.exec(url)?.[1] ?? POST_RE.exec(url)?.[2] ?? TRENDING_RE.exec(url)?.[1] ?? null;
}

async function resolvePostId(ctx: HostContext, url: string): Promise<string | null> {
  const raw = extractPostId(url);
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return raw;
  const redirect = await ctx.http.fetch(url);
  return redirect.finalUrl.match(/[?&]postId=(\d+)/i)?.[1] ?? null;
}

function parseJson<T>(text: string): T {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as T;
  }
  throw new Error("likee returned invalid JSON");
}

export default defineHosterPlugin({
  manifest: {
    id: "likee",
    name: "Likee Video",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://l\\.likee\\.video/v/[A-Za-z0-9]+",
      "^https?://(?:www\\.)?likee\\.video/(@[^/]+/video/\\d+|trending\\?postId=\\d+)",
    ],
  },

  canHandle(url: string): boolean {
    return SHORT_RE.test(url) || POST_RE.test(url) || TRENDING_RE.test(url);
  },

  async checkOnline(ctx: HostContext, url: string) {
    const postId = await resolvePostId(ctx, url);
    if (!postId) {
      return { state: "offline" };
    }

    const resp = await ctx.http.fetch(API_URL, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        Origin: "https://likee.video",
        Referer: "https://likee.video/",
      },
      body: JSON.stringify({ postIds: postId }),
    });

    if (resp.status !== 200) {
      return { state: "offline" };
    }

    const data = parseJson<ApiResponse>(resp.text);
    const video = data.data?.videoList?.[0];
    if (!video?.videoUrl) {
      return { state: "offline" };
    }

    const title = video.title || video.postId || postId;
    const nickname = video.nickname ? `@${video.nickname}` : "";
    const filename = nickname ? `${nickname} - ${title}.mp4` : `${title}.mp4`;

    return { state: "online", filename };
  },

  async resolveDownload(ctx: HostContext, url: string) {
    const postId = await resolvePostId(ctx, url);
    if (!postId) {
      throw new Error("could not find post id");
    }

    const resp = await ctx.http.fetch(API_URL, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        Origin: "https://likee.video",
        Referer: "https://likee.video/",
      },
      body: JSON.stringify({ postIds: postId }),
    });

    if (resp.status !== 200) {
      throw new Error(`likee API returned HTTP ${resp.status}`);
    }

    const data = parseJson<ApiResponse>(resp.text);
    const video = data.data?.videoList?.[0];
    if (!video?.videoUrl) {
      throw new Error("video not found");
    }

    // Strip watermark: replace `_4.mp4` suffix with `.mp4`.
    const mediaUrl = video.videoUrl.replace(/_4\.mp4$/, ".mp4");
    const title = video.title || video.postId || postId;
    const nickname = video.nickname ? `@${video.nickname}` : "";

    return {
      url: mediaUrl,
      filename: nickname ? `${nickname} - ${title}.mp4` : `${title}.mp4`,
    };
  },
});
