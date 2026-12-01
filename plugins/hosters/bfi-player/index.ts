import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_RE = /^https?:\/\/(?:www\.)?player\.bfi\.org\.uk\/film\/[a-z0-9-]+/i;
const TITLE_RE = /property="og:title"\s+content="Watch ([^<>"]*?)"/i;
const SLUG_RE = /\/film\/(.+?)(?:[/?#].*)?$/i;

function pageTitle(html: string, url: string): string {
  const watched = TITLE_RE.exec(html)?.[1];
  const raw = watched ?? SLUG_RE.exec(url)?.[1] ?? "video";
  return decodeHtmlEntities(raw.trim()) || "video";
}

function filenameFor(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "video";
  return `bfiorguk_${clean}.mp4`;
}

export default defineHosterPlugin({
  manifest: {
    id: "bfi-player",
    name: "BFI Player",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:www\\.)?player\\.bfi\\.org\\.uk/film/[a-z0-9\\-]+"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`player.bfi.org.uk returned HTTP ${resp.status}`);
    }
    // No `data-video` means paid content, but the page itself exists.
    return { state: "online", filename: filenameFor(pageTitle(resp.text, url)) };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("film not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`player.bfi.org.uk returned HTTP ${resp.status}`);
    }
    const html = resp.text;
    const filename = filenameFor(pageTitle(html, url));
    const videoId = /data-video="([^<>"]*?)"/.exec(html)?.[1];
    if (!videoId) {
      throw new Error("paid content - you need to pay for this before you can download it");
    }

    const player = await ctx.http.fetch(
      `http://player.ooyala.com/player.js?embedCode=${encodeURIComponent(videoId)}`,
    );
    const mobilePrefix = /mobile_player_url="(http[^<>"]*?&device=)"/.exec(player.text)?.[1];
    if (!mobilePrefix) {
      throw new Error("bfi player returned no mobile player url");
    }
    const mobile = await ctx.http.fetch(`${mobilePrefix}unknown`);
    // The player embeds its stream map in a JavaScript eval; backslashes only quote the JSON.
    const streams = /var streams=window\.oo_testEnv\?\[\]:eval\((.*?)"\);/.exec(mobile.text)?.[1];
    if (!streams) {
      throw new Error("bfi player returned no stream map");
    }
    const ipad = /"ipad_url"\s*:\s*"([^"]+)"/.exec(streams.replace(/\\/g, ""))?.[1];
    if (!ipad) {
      throw new Error("bfi player returned no hls stream");
    }
    return { url: decodeHtmlEntities(ipad), filename, hls: true };
  },
});
