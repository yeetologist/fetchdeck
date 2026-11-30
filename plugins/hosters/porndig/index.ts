import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?porndig\\.com/videos/(\\d+)/([a-z0-9\\-]+)\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PlayerSource {
  readonly src?: string;
  readonly res?: number;
  readonly label?: string;
}

function findOfficialDownload(
  ctx: HostContext,
  html: string,
  baseUrl: string,
): { url: string; sizeBytes?: number } | null {
  let bestUrl: string | null = null;
  let bestSize = -1;
  for (const anchor of ctx.html.select(html, 'a[href*="/download/"]')) {
    const href = anchor.attrs.href?.trim();
    if (!href) {
      continue;
    }
    const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
    if (!resolved) {
      continue;
    }
    const sizeText = /class=["']file_size["'][^>]*>([^<]+)<\/span>/i.exec(anchor.html)?.[1];
    const sizeBytes = parseHumanSize(sizeText ? decodeHtmlEntities(sizeText) : undefined) ?? 0;
    if (sizeBytes > bestSize || !bestUrl) {
      bestSize = sizeBytes;
      bestUrl = resolved;
    }
  }
  return bestUrl ? { url: bestUrl, sizeBytes: bestSize > 0 ? bestSize : undefined } : null;
}

function findPlayerSource(ctx: HostContext, html: string, baseUrl: string): string | null {
  const sourcesJson = /"sources"\s*:\s*(\[[\s\S]*?\])/.exec(html)?.[1];
  if (sourcesJson) {
    try {
      const parsed: unknown = JSON.parse(sourcesJson);
      if (Array.isArray(parsed)) {
        let bestUrl: string | null = null;
        let bestRes = -1;
        for (const item of parsed as PlayerSource[]) {
          if (!item?.src || /\.m3u8\b/i.test(item.src)) {
            continue;
          }
          const res = typeof item.res === "number" ? item.res : 0;
          if (res > bestRes || !bestUrl) {
            bestRes = res;
            bestUrl = resolveRelativeUrl(baseUrl, decodeHtmlEntities(item.src));
          }
        }
        if (bestUrl) {
          return bestUrl;
        }
      }
    } catch {
      // Fall through to <source> tags.
    }
  }

  let bestUrl: string | null = null;
  let bestHeight = -1;
  for (const srcEl of ctx.html.select(html, "source[src]")) {
    const src = srcEl.attrs.src?.trim();
    if (!src || /\.m3u8\b/i.test(src)) {
      continue;
    }
    const label = srcEl.attrs.label ?? "";
    const heightMatch = /(\d+)/.exec(label);
    const height = heightMatch ? Number.parseInt(heightMatch[1], 10) : 0;
    if (height > bestHeight || !bestUrl) {
      bestHeight = height;
      bestUrl = resolveRelativeUrl(baseUrl, decodeHtmlEntities(src));
    }
  }
  return bestUrl;
}

async function resolveVideo(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; filename: string; downloadUrl: string; sizeBytes?: number; referer: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const filename = `${match[2].replace(/-/g, " ").trim()}.mp4`;
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`porndig returned HTTP ${resp.status}`);
  }
  const pageUrl = resp.finalUrl || url;
  const official = findOfficialDownload(ctx, resp.text, pageUrl);
  if (official) {
    return {
      found: true,
      filename,
      downloadUrl: official.url,
      sizeBytes: official.sizeBytes,
      referer: pageUrl,
    };
  }

  const embedSrc = ctx.html
    .select(resp.text, "iframe[src]")
    .map((el) => el.attrs.src?.trim())
    .find((src): src is string => Boolean(src && /player\//i.test(src)));
  if (!embedSrc) {
    throw new Error("porndig player iframe not found");
  }
  const embedUrl = resolveRelativeUrl(pageUrl, decodeHtmlEntities(embedSrc));
  if (!embedUrl) {
    throw new Error("invalid porndig player url");
  }
  const playerResp = await ctx.http.fetch(embedUrl, { headers: { Referer: pageUrl } });
  if (isChallenge(playerResp)) {
    throw blockedError();
  }
  if (
    playerResp.status === 404 ||
    playerResp.status === 410 ||
    />\s*This video has been removed/i.test(playerResp.text)
  ) {
    return { found: false };
  }
  if (playerResp.status < 200 || playerResp.status >= 300) {
    throw new Error(`porndig player returned HTTP ${playerResp.status}`);
  }
  const streamUrl = findPlayerSource(ctx, playerResp.text, playerResp.finalUrl || embedUrl);
  if (!streamUrl) {
    throw new Error("porndig mp4 stream not found");
  }
  return {
    found: true,
    filename,
    downloadUrl: streamUrl,
    referer: playerResp.finalUrl || embedUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "porndig",
    name: "PornDig",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await resolveVideo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const info = await resolveVideo(ctx, url);
    if (!info.found) {
      throw new Error("video not found on porndig");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
      headers: { Referer: info.referer },
    };
  },
});
