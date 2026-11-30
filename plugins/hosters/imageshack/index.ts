import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?imageshack\\.(?:com|us)/(?:i|f)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface ImageshackSingleResponse {
  readonly result?: {
    readonly error?: unknown;
    readonly hidden?: boolean;
    readonly direct_link?: string;
    readonly original_filename?: string;
    readonly filesize?: number;
  };
}

async function fetchImage(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; downloadUrl: string; filename?: string; sizeBytes?: number }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid imageshack url");
  }
  const imageId = match[1];
  const resp = await ctx.http.fetch(
    `https://api.imageshack.com/v2/images/${encodeURIComponent(imageId)}?next_prev_limit=0&related_images_limit=0`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 500) {
    return { found: false };
  }
  if (resp.status === 401) {
    throw new Error("imageshack image is password protected");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imageshack api returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<ImageshackSingleResponse>(resp.text, "imageshack image");
  const result = data.result;
  if (!result || result.error || result.hidden || !result.direct_link) {
    return { found: false };
  }
  const downloadUrl = result.direct_link.startsWith("http")
    ? result.direct_link
    : `https://${result.direct_link}`;
  return {
    found: true,
    downloadUrl,
    filename: result.original_filename || `${imageId}.jpg`,
    sizeBytes:
      typeof result.filesize === "number" && result.filesize > 0 ? result.filesize : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imageshack",
    name: "ImageShack",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const res = await fetchImage(ctx, url);
    if (!res.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: res.filename,
      sizeBytes: res.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const res = await fetchImage(ctx, url);
    if (!res.found) {
      throw new Error("image not found on imageshack");
    }
    return {
      url: res.downloadUrl,
      filename: res.filename,
    };
  },
});
