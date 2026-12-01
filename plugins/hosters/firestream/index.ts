import { decodeHtmlEntities, parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:firestream\\.to|frstream\\.life)/e/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VideoDataPayload {
  readonly video?: {
    readonly encodingStatus?: string;
    readonly originalName?: string;
    readonly title?: string;
  };
}

interface ResolvePayload {
  readonly signedVideoUrl?: string;
  readonly error?: string;
}

function ensureMp4Name(raw: string): string {
  const cleaned = decodeHtmlEntities(raw).trim();
  if (/\.(?:mp4|mkv|webm|mov|avi)$/i.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned}.mp4`;
}

function extractScriptText(ctx: HostContext, html: string, id: string): string | undefined {
  const selected = ctx.html.select(html, `script#${id}`)[0]?.text;
  if (selected !== undefined && selected.trim().length > 0) {
    return selected.trim();
  }
  const re = new RegExp(`<script[^>]+id=["']${id}["'][^>]*>([\\s\\S]*?)<\\/script>`, "i");
  return re.exec(html)?.[1]?.trim();
}

async function fetchVideoPage(
  ctx: HostContext,
  url: string,
  fid: string,
): Promise<
  | { readonly found: false }
  | {
      readonly found: true;
      readonly origin: string;
      readonly filename: string;
      readonly encodingStatus?: string;
      readonly tokenBlob?: string;
    }
> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`firestream returned HTTP ${resp.status}`);
  }

  const videoJson = extractScriptText(ctx, resp.text, "video-data");
  if (!videoJson) {
    throw new Error("firestream video metadata not found");
  }
  const payload = parseJsonObject<VideoDataPayload>(videoJson, "firestream video-data");
  if (!payload.video) {
    throw new Error("firestream video object missing");
  }

  const rawName = payload.video.originalName?.trim() || payload.video.title?.trim() || fid;
  const origin = splitOriginAndPath(resp.finalUrl || url)?.origin ?? "https://firestream.to";
  return {
    found: true,
    origin,
    filename: ensureMp4Name(rawName),
    encodingStatus: payload.video.encodingStatus,
    tokenBlob: extractScriptText(ctx, resp.text, "token-blob"),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "firestream",
    name: "FireStream",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const page = await fetchVideoPage(ctx, url, match[1]);
    if (!page.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: page.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid firestream url");
    }
    const fid = match[1];
    const page = await fetchVideoPage(ctx, url, fid);
    if (!page.found) {
      throw new Error("video not found on firestream");
    }
    if (page.encodingStatus !== "completed") {
      throw new Error(`firestream video is still processing (${page.encodingStatus ?? "unknown"})`);
    }
    if (!page.tokenBlob) {
      throw new Error("firestream token blob not found");
    }

    const resolveResp = await ctx.http.fetch(
      `${page.origin}/api/videos/${encodeURIComponent(fid)}/resolve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ blob: page.tokenBlob }),
      },
    );
    if (isChallenge(resolveResp)) {
      throw blockedError();
    }
    if (resolveResp.status < 200 || resolveResp.status >= 300) {
      throw new Error(`firestream resolve returned HTTP ${resolveResp.status}`);
    }
    const resolved = parseJsonObject<ResolvePayload>(resolveResp.text, "firestream resolve");
    const signedUrl = resolved.signedVideoUrl?.trim();
    if (!signedUrl) {
      throw new Error(resolved.error || "firestream returned no signed video url");
    }
    return {
      url: signedUrl,
      filename: page.filename,
    };
  },
});
