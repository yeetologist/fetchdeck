import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?trendyporn\\.com/(?:video/([a-z0-9\\-]*)-(\\d+)\\.html|embed/(\\d+))(?:/?)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface SourceEntry {
  readonly src?: string;
  readonly label?: string | number;
}

function parseQuality(label: string | number | undefined): number {
  if (typeof label === "number") {
    return Number.isFinite(label) ? label : 0;
  }
  if (typeof label === "string") {
    const m = /(\d+)/.exec(label);
    return m ? Number.parseInt(m[1], 10) : 0;
  }
  return 0;
}

function pickBestSource(html: string): string | null {
  const arrMatch = /sources(?:"|')?\s*:\s*(\[[\s\S]*?\])/i.exec(html);
  if (arrMatch) {
    try {
      const normalized = arrMatch[1]
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/'/g, '"')
        .replace(/,\s*([}\]])/g, "$1");
      const parsed: unknown = JSON.parse(normalized);
      if (Array.isArray(parsed)) {
        let bestUrl: string | null = null;
        let bestQuality = -1;
        for (const item of parsed as readonly SourceEntry[]) {
          const src = item?.src?.trim();
          if (!src || src.includes(".m3u8")) {
            continue;
          }
          const q = parseQuality(item.label);
          if (q > bestQuality) {
            bestQuality = q;
            bestUrl = src;
          }
        }
        if (bestUrl) {
          return bestUrl;
        }
      }
    } catch {
      // Fallback below.
    }
  }
  const sourceTag = /<source[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1];
  if (sourceTag && !sourceTag.includes(".m3u8")) {
    return sourceTag;
  }
  return null;
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; streamUrl: string; filename: string; finalUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const slug = match[1];
  const fid = match[2] ?? match[3];
  const fetchUrl = match[3] ? `https://www.trendyporn.com/video/-${fid}.html` : url;

  const resp = await ctx.http.fetch(fetchUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`trendyporn returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || fetchUrl;
  const rawStream = pickBestSource(resp.text);
  if (!rawStream) {
    return { found: false };
  }
  const streamUrl = resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawStream));
  if (!streamUrl) {
    return { found: false };
  }

  const htmlSlug = /https?:\/\/[^/]+\/video\/([a-z0-9-]+)-\d+\.html/i.exec(resp.text)?.[1];
  const rawTitle = (htmlSlug || slug || fid).replace(/-/g, " ").trim() || fid;
  return {
    found: true,
    streamUrl,
    filename: `${rawTitle}.mp4`,
    finalUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "trendyporn",
    name: "TrendyPorn",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info.found) {
      throw new Error("video not found on trendyporn");
    }
    return {
      url: info.streamUrl,
      filename: info.filename,
      headers: { Referer: info.finalUrl },
    };
  },
});
