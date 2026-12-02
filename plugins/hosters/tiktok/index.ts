import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CONTENT_URL_RE =
  /^https?:\/\/(?:www\.|m\.)?tiktok\.com\/(?:(?:@[^/]+)\/(?:video|photo)\/(\d+)|(?:embed|video)\/(\d+)|v\/(\d+)\.html)/i;
const ISLAND_RE =
  /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">(\{.*?\})<\/script>/;
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|]+/g;

interface TikTokBitrate {
  readonly PlayAddr?: {
    readonly Width?: number;
    readonly Height?: number;
    readonly UrlList?: readonly string[];
  };
}

interface TikTokItem {
  readonly id?: string;
  readonly desc?: string;
  readonly video?: {
    readonly playAddr?: string;
    readonly downloadAddr?: string;
    readonly size?: number;
    readonly bitrateInfo?: readonly TikTokBitrate[];
  };
  readonly author?: { readonly uniqueId?: string };
  readonly imagePost?: {
    readonly images?: readonly { readonly imageURL?: { readonly urlList?: readonly string[] } }[];
  };
}

interface TikTokDetail {
  readonly statusCode?: number;
  readonly itemInfo?: { readonly itemStruct?: TikTokItem };
}

interface TikTokScope {
  readonly __DEFAULT_SCOPE__?: Readonly<Record<string, TikTokDetail | undefined>>;
}

function extractContentId(url: string): string | null {
  const match = CONTENT_URL_RE.exec(url);
  return match ? (match[1] ?? match[2] ?? match[3] ?? null) : null;
}

function filenameFor(item: TikTokItem, contentId: string, ext: string): string {
  const label = (item.desc ?? "")
    .replace(ILLEGAL_FILENAME_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  const prefix = item.author?.uniqueId ? `${item.author.uniqueId}_` : "";
  return `${prefix}${label.length > 0 ? label : contentId}${ext}`;
}

/** Highest resolution progressive file, then `playAddr` (watermarked), then `downloadAddr`. */
function pickVideoUrl(video: NonNullable<TikTokItem["video"]>): string | undefined {
  let best: { readonly area: number; readonly url: string } | null = null;
  for (const variant of video.bitrateInfo ?? []) {
    const url = variant.PlayAddr?.UrlList?.[0];
    if (!url) {
      continue;
    }
    const area = (variant.PlayAddr?.Width ?? 0) * (variant.PlayAddr?.Height ?? 0);
    if (best === null || area > best.area) {
      best = { area, url };
    }
  }
  return best?.url ?? video.playAddr ?? video.downloadAddr;
}

async function fetchItem(
  ctx: HostContext,
  contentId: string,
): Promise<{ readonly item: TikTokItem | null }> {
  // The video page ignores the handle in the path, so any placeholder resolves the same item.
  const resp = await ctx.http.fetch(`https://www.tiktok.com/@i/video/${contentId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { item: null };
  }
  if (resp.status < 200 || resp.status >= 400) {
    throw new Error(`tiktok returned HTTP ${resp.status}`);
  }
  const island = ISLAND_RE.exec(resp.text);
  if (!island) {
    return { item: null };
  }
  let scope: TikTokScope;
  try {
    scope = JSON.parse(island[1]) as TikTokScope;
  } catch {
    throw new Error("tiktok returned invalid JSON");
  }
  const detail = scope.__DEFAULT_SCOPE__?.["webapp.video-detail"];
  const item = detail?.itemInfo?.itemStruct;
  if (!item || (detail?.statusCode ?? -1) !== 0) {
    return { item: null };
  }
  if (!pickVideoUrl(item.video ?? {}) && !(item.imagePost?.images?.length ?? 0)) {
    return { item: null };
  }
  return { item };
}

export default defineHosterPlugin({
  manifest: {
    id: "tiktok",
    name: "TikTok",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.|m\\.)?tiktok\\.com/(?:(?:@[^/]+)/(?:video|photo)/\\d+|(?:embed|video)/\\d+|v/\\d+\\.html).*$",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return extractContentId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const contentId = extractContentId(url);
    if (!contentId) {
      throw new Error("invalid tiktok url");
    }
    const { item } = await fetchItem(ctx, contentId);
    if (!item) {
      return { state: "offline" };
    }
    const isPhoto = !pickVideoUrl(item.video ?? {}) && (item.imagePost?.images?.length ?? 0) > 0;
    return {
      state: "online",
      filename: filenameFor(item, contentId, isPhoto ? ".jpg" : ".mp4"),
      sizeBytes:
        typeof item.video?.size === "number" && Number.isFinite(item.video.size)
          ? item.video.size
          : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const contentId = extractContentId(url);
    if (!contentId) {
      throw new Error("invalid tiktok url");
    }
    const { item } = await fetchItem(ctx, contentId);
    if (!item) {
      throw new Error("video not found");
    }
    const videoUrl = pickVideoUrl(item.video ?? {});
    if (videoUrl) {
      return { url: videoUrl, filename: filenameFor(item, contentId, ".mp4") };
    }
    // Photo posts have no video; the first (largest) image stands in for the whole post.
    // shortcut: only the first image of a photo post, upgrade to a multi-link crawl when the core grows one.
    const image = item.imagePost?.images?.[0]?.imageURL?.urlList?.[0];
    if (!image) {
      throw new Error("no downloadable media in this tiktok post");
    }
    return { url: image, filename: filenameFor(item, contentId, ".jpg") };
  },
});
