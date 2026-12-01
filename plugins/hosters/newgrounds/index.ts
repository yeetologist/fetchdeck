import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ENTRY_RE = /^https?:\/\/(?:www\.)?newgrounds\.com\/(portal\/view|audio\/listen)\/(\d+)/i;

interface VideoResponse {
  readonly title?: string;
  readonly sources?: Record<string, readonly { readonly src?: string }[]>;
}

interface EntryInfo {
  readonly title: string;
  readonly url: string;
}

function htmlMeta(html: string, property: string): string | null {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)="${property}"[^>]+content="([^"]*)"`,
    "i",
  );
  const reversed = new RegExp(
    `<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${property}"`,
    "i",
  );
  return pattern.exec(html)?.[1] ?? reversed.exec(html)?.[1] ?? null;
}

function artist(html: string): string {
  const raw = /<h4[^>]*>\s*<[^>]+>([^<]*)<\/a>[^~]*?<em>(?:Artist|Author|Programming)/i.exec(
    html,
  )?.[1];
  return raw ? decodeHtmlEntities(raw).trim() : "";
}

function qualityOf(key: string, url: string): number {
  const direct = /^(\d+)p$/i.exec(key)?.[1];
  if (direct) {
    return Number.parseInt(direct, 10);
  }
  if (key === "4k") {
    return 2160;
  }
  if (key === "2k") {
    return 1440;
  }
  return Number.parseInt(/(\d{3,4})p\.mp4/i.exec(url)?.[1] ?? "0", 10);
}

async function bestVideo(ctx: HostContext, id: string): Promise<EntryInfo | null> {
  const resp = await ctx.http.fetch(`https://www.newgrounds.com/portal/video/${id}`, {
    headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" },
  });
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`newgrounds video returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<VideoResponse>(resp.text, "newgrounds");
  let bestQuality = 0;
  let bestUrl: string | null = null;
  for (const [key, list] of Object.entries(data.sources ?? {})) {
    const src = list?.[0]?.src;
    if (!src) {
      continue;
    }
    const quality = qualityOf(key, src);
    if (quality > bestQuality) {
      bestQuality = quality;
      bestUrl = src;
    }
  }
  if (!bestUrl) {
    return null;
  }
  const title = decodeHtmlEntities(data.title ?? "").trim() || id;
  return { title: `${title}_${id}`, url: bestUrl };
}

async function readEntry(ctx: HostContext, url: string): Promise<EntryInfo | null> {
  const match = ENTRY_RE.exec(url);
  if (!match) {
    return null;
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`newgrounds page returned HTTP ${resp.status}`);
  }
  if (/>\s*This entry was/i.test(resp.text) || /class="adult-only-error"/i.test(resp.text)) {
    return null;
  }

  const kind = match[1].toLowerCase();
  const id = match[2];
  const rawTitle = htmlMeta(resp.text, "og:title") ?? id;
  if (kind === "audio/listen") {
    const by = artist(resp.text);
    const title = decodeHtmlEntities(by ? `${rawTitle} by ${by}` : rawTitle).trim();
    // Audio downloads only work through this endpoint (one download per minute server-side).
    return { title: `${title}_${id}`, url: `https://www.newgrounds.com/audio/download/${id}` };
  }
  const embed = /embedController\s*\(\s*\[\s*\{\s*"url"\s*:\s*"(https?:[^"]*)"/i.exec(
    resp.text,
  )?.[1];
  if (embed) {
    const title = decodeHtmlEntities(rawTitle).trim();
    return { title: `${title}_${id}`, url: embed.replace(/\\\//g, "/") };
  }
  const video = await bestVideo(ctx, id);
  if (!video) {
    return null;
  }
  return { title: video.title, url: video.url };
}

export default defineHosterPlugin({
  manifest: {
    id: "newgrounds",
    name: "Newgrounds",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?newgrounds\\.com/(?:portal/view|audio/listen)/\\d+"],
  },

  canHandle(url: string): boolean {
    return ENTRY_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await readEntry(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    const ext = /audio\/listen/i.test(url) ? ".mp3" : ".mp4";
    return { state: "online", filename: `${info.title}${ext}` };
  },

  async resolveDownload(ctx, url) {
    const info = await readEntry(ctx, url);
    if (!info) {
      throw new Error("newgrounds entry not found");
    }
    const ext = /audio\/listen/i.test(url) ? ".mp3" : ".mp4";
    return { url: info.url, filename: `${info.title}${ext}` };
  },
});
