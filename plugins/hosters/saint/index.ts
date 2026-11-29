import { parseHumanSize, parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SAINT_URL_PATTERN =
  "^https?://(?:[A-Za-z0-9-]+\\.)?(?:turbo\\.cr|turbovid\\.cr|saint\\.to|saint2\\.(?:su|cr))/(?:v|d|embed)/([A-Za-z0-9_-]+)(?:[/?#].*)?$";
const SAINT_URL_RE = new RegExp(SAINT_URL_PATTERN, "i");

interface SignApiResponse {
  readonly success?: boolean;
  readonly error?: string;
  readonly url?: string;
  readonly filename?: string;
  readonly original_filename?: string;
}

interface PageResult {
  readonly found: boolean;
  readonly finalUrl: string;
  readonly html: string;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractVideoId(url: string): string | null {
  const match = SAINT_URL_RE.exec(url);
  return match ? match[1] : null;
}

function isOfflineHtml(html: string): boolean {
  return (
    /Video not found|Video has been removed|File not found in the database/i.test(html) ||
    /<title>\s*404\b/i.test(html)
  );
}

function parsePageMeta(
  ctx: HostContext,
  html: string,
  videoId: string,
): { filename: string; sizeBytes?: number } {
  let filename = ctx.html.select(html, "#videoTitle, #fileName")[0]?.text.trim();
  if (!filename) {
    const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
    if (ogTitle) {
      filename = ogTitle.replace(/\s+[—–-]\s+(?:turbo\.cr|saint[^\s]*)$/i, "").trim();
    }
  }
  if (!filename) {
    const title = ctx.html.select(html, "title")[0]?.text.trim();
    if (title) {
      filename = title.replace(/\s+[—–-]\s+(?:turbo\.cr|saint[^\s]*)$/i, "").trim();
    }
  }
  if (!filename) {
    filename = `${videoId}.mp4`;
  }

  const exactText = ctx.html.select(html, "#fileSizeBytes")[0]?.text.trim();
  const exactBytes =
    exactText && /^\d+$/.test(exactText) ? Number.parseInt(exactText, 10) : undefined;
  const vagueText = ctx.html.select(html, "#videoSize")[0]?.text.trim();
  const vagueBytes = parseHumanSize(vagueText);

  let sizeBytes: number | undefined;
  if (exactBytes !== undefined && vagueBytes !== undefined) {
    sizeBytes = Math.max(exactBytes, vagueBytes);
  } else {
    sizeBytes = exactBytes ?? vagueBytes;
  }

  return { filename, sizeBytes };
}

async function fetchVideoPage(ctx: HostContext, url: string, videoId: string): Promise<PageResult> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || isOfflineHtml(resp.text)) {
    return { found: false, finalUrl: resp.finalUrl, html: resp.text };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`saint returned HTTP ${resp.status}`);
  }
  const { filename, sizeBytes } = parsePageMeta(ctx, resp.text, videoId);
  return {
    found: true,
    finalUrl: resp.finalUrl,
    html: resp.text,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "saint",
    name: "Saint / Turbo",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [SAINT_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractVideoId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid saint video url");
    }
    const page = await fetchVideoPage(ctx, url, videoId);
    if (!page.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: page.filename,
      sizeBytes: page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid saint video url");
    }
    const page = await fetchVideoPage(ctx, url, videoId);
    if (!page.found) {
      throw new Error("video not found");
    }

    // Legacy embed / direct pages expose `<source>` or a direct download link.
    const sourceUrl = ctx.html.select(page.html, 'source[src][type="video/mp4"]')[0]?.attrs.src;
    if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
      return {
        url: sourceUrl,
        filename: page.filename,
        headers: { Referer: page.finalUrl },
      };
    }

    const parts = splitOriginAndPath(page.finalUrl);
    if (!parts) {
      throw new Error("invalid saint page url");
    }

    const signResp = await ctx.http.fetch(
      `${parts.origin}/api/sign?v=${encodeURIComponent(videoId)}`,
      {
        headers: {
          Accept: "*/*",
          Referer: page.finalUrl,
        },
      },
    );
    if (isChallenge(signResp)) {
      throw blockedError();
    }
    if (signResp.status === 404) {
      throw new Error("video not found");
    }
    if (signResp.status < 200 || signResp.status >= 300) {
      throw new Error(`saint sign API returned HTTP ${signResp.status}`);
    }

    const data = parseJsonObject<SignApiResponse>(signResp.text, "saint sign API");
    if (data.success === false) {
      throw new Error(data.error || "saint sign API error");
    }
    if (!data.url || !/^https?:\/\//i.test(data.url)) {
      throw new Error("saint sign API missing download url");
    }

    const filename =
      (typeof data.original_filename === "string" && data.original_filename.length > 0
        ? data.original_filename
        : undefined) ??
      (typeof data.filename === "string" && data.filename.length > 0 ? data.filename : undefined) ??
      page.filename;

    return {
      url: data.url,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
