import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z]{2}\\.)?porndoe\\.com/(?:video(?:/embed)?/(\\d+)|watch)(?:/([a-z0-9\\-]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PorndoeMp4Source {
  readonly height?: number;
  readonly link?: string;
}

interface PorndoeServiceResponse {
  readonly payload?: {
    readonly player?: {
      readonly sources?: {
        readonly mp4?: readonly PorndoeMp4Source[];
      };
    };
  };
}

async function fetchVideoPage(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; html: string; finalUrl: string; filename: string; videoId?: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const normalizedUrl = url.replace("/embed/", "/");
  const resp = await ctx.http.fetch(normalizedUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || normalizedUrl;
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    (!finalUrl.includes("/video/") && !finalUrl.includes("/watch/")) ||
    resp.text.includes("/deleted-scenes/")
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`porndoe returned HTTP ${resp.status}`);
  }

  const h1 = /<h1[^>]*>\s*([^<>]+)\s*<\/h1>/i.exec(resp.text)?.[1];
  const slug = /\/(?:watch|video)\/([^/?#]+)/i.exec(finalUrl)?.[1];
  const rawTitle = h1 ? decodeHtmlEntities(h1).trim() : (slug ?? match[1] ?? "video");
  const filename = rawTitle.toLowerCase().endsWith(".mp4") ? rawTitle : `${rawTitle}.mp4`;
  const videoId = /"id"\s*:\s*"?(\d+)"?/i.exec(resp.text)?.[1] ?? match[1];

  return {
    found: true,
    html: resp.text,
    finalUrl,
    filename,
    videoId,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "porndoe",
    name: "PornDoe",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchVideoPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: page.filename };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchVideoPage(ctx, url);
    if (!page.found) {
      throw new Error("video not found on porndoe");
    }
    if (!page.videoId) {
      throw new Error("porndoe video id not found");
    }

    const originMatch = /^(https?:\/\/[^/?#]+)/i.exec(page.finalUrl);
    const origin = originMatch ? originMatch[1] : "https://porndoe.com";
    const serviceUrl = `${origin}/service/index?device=desktop&page=video&id=${encodeURIComponent(page.videoId)}`;
    const svcResp = await ctx.http.fetch(serviceUrl, {
      headers: {
        Accept: "application/json, text/plain, */*",
        Referer: page.finalUrl,
      },
    });
    if (isChallenge(svcResp)) {
      throw blockedError();
    }
    if (svcResp.status < 200 || svcResp.status >= 300) {
      throw new Error(`porndoe service API returned HTTP ${svcResp.status}`);
    }

    const parsed = parseJsonObject<PorndoeServiceResponse>(svcResp.text, "porndoe service API");
    const sources = parsed.payload?.player?.sources?.mp4 ?? [];
    let bestUrl: string | undefined;
    let bestHeight = -1;
    for (const src of sources) {
      const link = src.link?.trim();
      if (!link?.toLowerCase().includes(".mp4")) {
        continue;
      }
      const height = typeof src.height === "number" ? src.height : 0;
      if (height > bestHeight) {
        bestHeight = height;
        bestUrl = link;
      }
    }
    if (!bestUrl) {
      throw new Error("porndoe mp4 stream url not found");
    }
    return {
      url: bestUrl,
      filename: page.filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
