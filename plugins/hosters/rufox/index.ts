import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILES_PATTERN =
  "^https?://(?:www\\.)?files\\.rufox\\.ru/\\?(?:Act=byCategory&)?k=([a-z0-9]+)(?:&.*)?(?:[/?#].*)?$";
const VIDEO_PATTERN = "^https?://video\\.rufox\\.ru/play/(\\d+)(?:[/?#].*)?$";
const FILES_RE = new RegExp(FILES_PATTERN, "i");
const VIDEO_RE = new RegExp(VIDEO_PATTERN, "i");

function parseRuSize(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const normalized = decodeHtmlEntities(raw)
    .replace(/Г/g, "G")
    .replace(/М/g, "M")
    .replace(/[кК]/g, "k")
    .replace(/[Бб]/g, "B");
  return parseHumanSize(normalized);
}

function normalizeFilesUrl(url: string): string {
  if (FILES_RE.test(url) && !/Act=byCategory/i.test(url)) {
    return url.replace(/\?k=/i, "?Act=byCategory&k=");
  }
  return url;
}

async function fetchRufoxPage(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; kind: "file" | "video"; html: string; finalUrl: string; id: string }
> {
  const fileMatch = FILES_RE.exec(url);
  const videoMatch = VIDEO_RE.exec(url);
  if (!fileMatch && !videoMatch) {
    return { found: false };
  }
  const kind = fileMatch ? "file" : "video";
  const id = fileMatch ? fileMatch[1] : (videoMatch?.[1] ?? "");
  const targetUrl = kind === "file" ? normalizeFilesUrl(url) : url;

  const resp = await ctx.http.fetch(targetUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rufox returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || targetUrl;
  if (kind === "file" && !/class=["']fileName["']/i.test(resp.text)) {
    return { found: false };
  }
  if (kind === "video" && finalUrl.includes("/error/notfound")) {
    return { found: false };
  }
  return { found: true, kind, html: resp.text, finalUrl, id };
}

function extractMeta(
  kind: "file" | "video",
  html: string,
  id: string,
): { filename: string; sizeBytes?: number } {
  if (kind === "file") {
    const rawName =
      /<h2\s+class=["']fileName["']>([^<>"]+)<\/h2>/i.exec(html)?.[1] ??
      /<title>Файлы :: скачать ([^<>"]+) - RuFox<\/title>/i.exec(html)?.[1];
    const rawSize = /<tr\s+class=["']info["']>\s*<td>&nbsp;<\/td>\s*<td>([^<>"]+)<\/td>/i.exec(
      html,
    )?.[1];
    return {
      filename: rawName ? decodeHtmlEntities(rawName).trim() || id : id,
      sizeBytes: parseRuSize(rawSize),
    };
  }
  const rawName = /itemprop=["']name["']>([^<>"]+)</i.exec(html)?.[1];
  const rawSize = /class=["']size_video["']>([^<>"]+)</i.exec(html)?.[1];
  const baseName = rawName ? decodeHtmlEntities(rawName).trim() || id : id;
  return {
    filename: baseName.toLowerCase().endsWith(".mp4") ? baseName : `${baseName}.mp4`,
    sizeBytes: parseRuSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "rufox",
    name: "RuFox",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [FILES_PATTERN, VIDEO_PATTERN],
  },

  canHandle(url: string): boolean {
    return FILES_RE.test(url) || VIDEO_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchRufoxPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMeta(page.kind, page.html, page.id);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchRufoxPage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on rufox");
    }
    const { filename } = extractMeta(page.kind, page.html, page.id);

    if (page.kind === "file") {
      const rel = /["'](\/download\/[a-z0-9]{32})["']/i.exec(page.html)?.[1];
      if (!rel) {
        throw new Error("rufox download link not found");
      }
      return {
        url: `http://files.rufox.ru${rel}`,
        filename,
        headers: { Referer: page.finalUrl },
      };
    }

    const codeUrl = /["'](https?:\/\/videos?\.rufox\.ru\/code\/[^<>"]+)["']/i.exec(page.html)?.[1];
    if (!codeUrl) {
      throw new Error("rufox video code url not found");
    }
    const codeResp = await ctx.http.fetch(decodeHtmlEntities(codeUrl), {
      headers: { Referer: page.finalUrl },
    });
    if (isChallenge(codeResp)) {
      throw blockedError();
    }
    if (codeResp.status < 200 || codeResp.status >= 300) {
      throw new Error(`rufox video code returned HTTP ${codeResp.status}`);
    }
    const videoId = /video_([A-Za-z0-9]+)/i.exec(codeResp.text)?.[1];
    if (!videoId) {
      throw new Error("rufox video id not found");
    }
    return {
      url: `https://videos.rufox.ru/video/video_${videoId}.mp4`,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
