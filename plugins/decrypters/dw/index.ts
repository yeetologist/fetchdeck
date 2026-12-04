import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE = /^https?:\/\/(?:www\.)?dw\.com\/[a-z]{2}\/([^/?#]+)\/(?:av|video)-(\d+)/i;
const OG_TITLE_RES = [
  /<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i,
  /<meta[^>]+content="([^"]*)"[^>]+property="og:title"/i,
];
const HLS_MASTER_RE = /src="(https?:\/\/[^"]+master\.m3u8)"\s+type="application\/x-mpegURL"/g;
const MP4_RE = /(https?:\/\/[^"]+\.mp4)/g;

function titleFromPage(page: string, url: string): string {
  for (const pattern of OG_TITLE_RES) {
    const title = pattern.exec(page)?.[1];
    if (title) {
      return decodeHtmlEntities(title).trim();
    }
  }
  const slug = VIDEO_URL_RE.exec(url)?.[1] ?? "";
  return decodeHtmlEntities(slug).replace(/-/g, " ").trim();
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dw",
    name: "Deutsche Welle",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?dw\\.com/[a-z]{2}/[^/?#]+/(?:av|video)-\\d+.*(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const video = VIDEO_URL_RE.exec(url);
    if (!video) {
      throw new Error("invalid dw.com video url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || /404 - Page not found/.test(resp.text)) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dw.com returned HTTP ${resp.status}`);
    }
    const title = titleFromPage(resp.text, url);
    const links: DecryptedLink[] = [];
    for (const match of resp.text.matchAll(HLS_MASTER_RE)) {
      links.push({ url: match[1], filename: title.length > 0 ? `${title}.mp4` : undefined });
    }
    if (links.length > 0) {
      return { packageName: title.length > 0 ? title : undefined, links };
    }
    const sources = await ctx.http.fetch(`https://www.dw.com/playersources/v-${video[2]}`);
    if (sources.status === 404) {
      throw new Error("video not found");
    }
    if (sources.status < 200 || sources.status >= 300) {
      throw new Error(`dw.com player sources returned HTTP ${sources.status}`);
    }
    for (const match of sources.text.matchAll(MP4_RE)) {
      const quality = /(_[a-z]+_[a-z]+\.mp4)/.exec(match[1])?.[1];
      links.push({
        url: match[1],
        filename: title.length > 0 ? `${title}${quality ?? ".mp4"}` : undefined,
      });
    }
    if (links.length === 0) {
      throw new Error("dw.com has no downloadable stream for this video");
    }
    return { packageName: title.length > 0 ? title : undefined, links };
  },
});
