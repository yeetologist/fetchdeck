import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// Site pages that are not videos.
const EXCLUDES_RE =
  /^https?:\/\/[^/]+\/(?:terms-of-service|contact-us|privacy-policy|search|javascript|tos|flash|footer|display|videoList|embedcode_|categories|newest|toprated|mostviewed|pornstars|forgotpassword|ourfavorites|signup|contactus|community|tags)/i;
const URL_PATTERN = `^https?://(?:www\\.)?xxxbunker\\.com/(?:(?:embed|player)/\\d+|[a-z0-9_\\-]+)/?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

async function page(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || />\s*VIDEO NOT AVAILABLE/i.test(resp.text)) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`xxxbunker returned HTTP ${resp.status}`);
  }
  return resp;
}

// shortcut: only self-hosted videos; pages embedding other tubes are reported as missing, add a crawler if users ask.
async function fetchVideo(ctx: HostContext, url: string) {
  const resp = await page(ctx, url);
  const id = resp && /xxxbunker\.com\/(?:embed|player)\/(\d+)/.exec(resp.text)?.[1];
  if (!resp || !id) {
    return null;
  }
  const og = /property="og:title" content="([^<>"]*)"/.exec(resp.text)?.[1];
  const title = og ? decodeHtmlEntities(og).trim() : id;
  const playerUrl = `https://xxxbunker.com/player/${id}`;
  const player = await page(ctx, playerUrl);
  const src =
    player && /<source src="(https?:\/\/[^"]+)"[^>]*type="video\/mp4"/.exec(player.text)?.[1];
  if (!src) {
    return null;
  }
  return {
    url: decodeHtmlEntities(src),
    filename: `${title}.mp4`,
    referer: playerUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "xxxbunker",
    name: "XXXBunker",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url) && !EXCLUDES_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideo(ctx, url);
    return info ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info) {
      throw new Error("video not found");
    }
    return {
      url: info.url,
      filename: info.filename,
      headers: { Referer: info.referer },
    };
  },
});
