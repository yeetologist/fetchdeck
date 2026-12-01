import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:pornktube\\.(?:com|club|tv|vip)|pornktu\\.be)";
const URL_PATTERN = `^https?://(?:\\w+\\.)?${HOSTS}/(?:vid|view)/(\\d+)/(?:([\\w-]+)/)?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

function parseUrl(url: string): { id: string; slug?: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return { id: match[1], slug: match[2] };
}

function isOffline(status: number, html: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return /(?:>\s*Video removed at request of the owner|this video has been deleted|video not found)/i.test(
    html,
  );
}

function extractTitle(ctx: HostContext, html: string, fallback: string): string {
  const raw =
    ctx.html.select(html, "h1")[0]?.text.trim() ??
    ctx.html.select(html, "title")[0]?.text.trim() ??
    fallback;
  const clean =
    decodeHtmlEntities(raw)
      .replace(/\s*[-|]\s*PornKTube.*$/i, "")
      .trim() || fallback;
  return clean.toLowerCase().endsWith(".mp4") ? clean : `${clean}.mp4`;
}

function extractBestVideoUrl(html: string, videoId: string): string | null {
  const server = /data-n=["'](\w+)["']/i.exec(html)?.[1];
  if (!server) {
    return null;
  }
  const group = Math.floor(Number.parseInt(videoId, 10) / 1000) * 1000;
  let bestUrl: string | null = null;
  let bestQuality = -1;

  for (const match of html.matchAll(/data-c=["']([^"']+)["']/gi)) {
    const decoded = decodeHtmlEntities(match[1]);
    const parts = decoded.split(";");
    if (parts.length < 7) {
      continue;
    }
    const qualStr = parts[1];
    const number = parts[4];
    const ts = parts[5];
    const key = parts[6];
    const qNum = Number.parseInt(qualStr.replace(/p$/i, ""), 10);
    if (!Number.isFinite(qNum)) {
      continue;
    }
    const url =
      `https://${server}.vstor.top/whpvid/${ts}/${key}/${group}/${number}/${number}_${qualStr}.mp4`.replace(
        "_720p",
        "",
      );
    if (qNum > bestQuality) {
      bestQuality = qNum;
      bestUrl = url;
    }
  }

  return bestUrl;
}

export default defineHosterPlugin({
  manifest: {
    id: "pornktube",
    name: "PornKTube",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid pornktube url");
    }

    const pageUrl = `https://www.pornktube.com/view/${parsed.id}/${parsed.slug ? `${parsed.slug}/` : ""}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOffline(resp.status, resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pornktube returned HTTP ${resp.status}`);
    }
    if (!extractBestVideoUrl(resp.text, parsed.id)) {
      return { state: "offline" };
    }

    return {
      state: "online",
      filename: extractTitle(ctx, resp.text, parsed.slug ?? parsed.id),
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid pornktube url");
    }

    const pageUrl = `https://www.pornktube.com/view/${parsed.id}/${parsed.slug ? `${parsed.slug}/` : ""}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOffline(resp.status, resp.text)) {
      throw new Error("video not found on pornktube");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pornktube returned HTTP ${resp.status}`);
    }

    const mediaUrl = extractBestVideoUrl(resp.text, parsed.id);
    if (!mediaUrl) {
      throw new Error("pornktube video url not found");
    }

    return {
      url: mediaUrl,
      filename: extractTitle(ctx, resp.text, parsed.slug ?? parsed.id),
      headers: { Referer: resp.finalUrl || pageUrl },
    };
  },
});
