import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_PATTERN = "^https?://(?:www\\.)?focus\\.de/.+";
const VIDEO_URL_RE = new RegExp(VIDEO_URL_PATTERN, "i");

interface VideoRendition {
  readonly url?: string;
  readonly fileSize?: number;
  readonly width?: number;
  readonly height?: number;
  readonly format?: string;
}

interface DelightApiResponse {
  readonly result?: {
    readonly isLiveVideo?: boolean;
    readonly title?: string;
    readonly videoRenditions?: readonly VideoRendition[];
  };
}

async function fetchFocusVideo(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; filename: string; sizeBytes?: number; downloadUrl: string }
> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`focus.de returned HTTP ${resp.status}`);
  }

  const licenseKey =
    /videoplayer\.focus\.de\/p\/(?:abtest|player)\/latest\/tfa\.js\?key=([a-f0-9]+)/i.exec(
      resp.text,
    )?.[1];
  const vmsId =
    /"vms_id"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1] ??
    /contentId\s*:\s*'([^']+)'/.exec(resp.text)?.[1];

  if (!licenseKey || !vmsId) {
    return { found: false };
  }

  const apiResp = await ctx.http.fetch(
    `https://media-api-prod.delight-vr.com/api/v1/content/${encodeURIComponent(vmsId)}`,
    {
      headers: {
        Accept: "*/*",
        Origin: "https://www.focus.de",
        Referer: "https://www.focus.de/",
        "X-Dl8-Licensekey": licenseKey,
      },
    },
  );
  if (isChallenge(apiResp)) {
    throw blockedError();
  }
  if (apiResp.status === 404) {
    return { found: false };
  }
  if (apiResp.status < 200 || apiResp.status >= 300) {
    throw new Error(`focus.de media API returned HTTP ${apiResp.status}`);
  }

  const data = parseJsonObject<DelightApiResponse>(apiResp.text, "focus media API");
  const result = data.result;
  if (!result || result.isLiveVideo) {
    return { found: false };
  }

  let bestUrl: string | null = null;
  let bestScore = -1;
  let bestSize: number | undefined;
  for (const rendition of result.videoRenditions ?? []) {
    if (!rendition.url || !/\.mp4(?:[?#]|$)/i.test(rendition.url)) {
      continue;
    }
    const score = (rendition.width ?? 0) * (rendition.height ?? 0) || rendition.fileSize || 0;
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = rendition.url;
      bestSize =
        typeof rendition.fileSize === "number" && rendition.fileSize > 0
          ? Math.round(rendition.fileSize)
          : undefined;
    }
  }

  if (!bestUrl) {
    return { found: false };
  }

  const pageTitle = ctx.html.select(resp.text, "title")[0]?.text.trim();
  const title = decodeHtmlEntities((result.title || pageTitle || vmsId).trim());
  const filename = title.toLowerCase().endsWith(".mp4") ? title : `${title}.mp4`;

  return {
    found: true,
    filename,
    sizeBytes: bestSize,
    downloadUrl: bestUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "focus",
    name: "Focus.de",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [VIDEO_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchFocusVideo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchFocusVideo(ctx, url);
    if (!info.found) {
      throw new Error("video not found");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
