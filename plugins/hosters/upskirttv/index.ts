import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?upskirt\\.tv/play/(\\d+)(?:/([a-z0-9-]+))?/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_URL = "https://api.upskirt.tv/hls";

interface UpskirtStream {
  readonly src?: string;
  readonly title?: string;
}

interface UpskirtResponse {
  readonly mp4?: readonly UpskirtStream[];
}

function buildFilename(fid: string, slug?: string): string {
  if (slug) {
    const clean = decodeHtmlEntities(slug).replace(/-/g, " ").trim();
    if (clean.length > 0) {
      return `${clean}.mp4`;
    }
  }
  return `${fid}.mp4`;
}

function pickBestMp4(streams: readonly UpskirtStream[]): string | undefined {
  let bestUrl: string | undefined;
  let bestQuality = -1;
  for (const entry of streams) {
    const src = entry.src?.trim();
    if (!src) {
      continue;
    }
    const qStr =
      (entry.title ? /(\d+)p/i.exec(entry.title)?.[1] : undefined) ??
      /\/(\d+)p\.mp4/i.exec(src)?.[1];
    const quality = qStr ? Number.parseInt(qStr, 10) : -1;
    if (quality < 0) {
      if (bestUrl === undefined) {
        bestUrl = src;
      }
      continue;
    }
    if (quality > bestQuality) {
      bestQuality = quality;
      bestUrl = src;
    }
  }
  return bestUrl;
}

async function checkPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; fid: string; filename: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`upskirt.tv returned HTTP ${resp.status}`);
  }
  const finalSlug = URL_RE.exec(resp.finalUrl || url)?.[2] ?? match[2];
  return {
    found: true,
    fid,
    filename: buildFilename(fid, finalSlug),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "upskirttv",
    name: "Upskirt TV",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await checkPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: page.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await checkPage(ctx, url);
    if (!page.found) {
      throw new Error("video not found on upskirt.tv");
    }
    const apiResp = await ctx.http.fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `id=${encodeURIComponent(page.fid)}`,
    });
    if (isChallenge(apiResp)) {
      throw blockedError();
    }
    if (apiResp.status === 404 || apiResp.status === 410) {
      throw new Error("video not found on upskirt.tv");
    }
    if (apiResp.status < 200 || apiResp.status >= 300) {
      throw new Error(`upskirt.tv API returned HTTP ${apiResp.status}`);
    }
    const data = parseJsonObject<UpskirtResponse>(apiResp.text, "upskirt.tv API");
    const bestUrl = pickBestMp4(data.mp4 ?? []);
    if (!bestUrl) {
      throw new Error("upskirt.tv API returned no mp4 stream");
    }
    return {
      url: bestUrl,
      filename: page.filename,
    };
  },
});
