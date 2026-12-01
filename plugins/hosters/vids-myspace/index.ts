import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const VIDEO_PAGE_RE =
  /^https?:\/\/(?:www\.)?myspace\.com\/(?:[a-z0-9\-_.]+\/)?video\/[a-z0-9\-_]+\/\d+/i;
const EMBED_RE = /^https?:\/\/mediaservices\.myspace\.com\/services\/media\/embed\.aspx\/m=(\d+)/i;
const ALLOWED_URL_RE =
  /^https?:\/\/(?:www\.)?myspace\.com\/[a-z0-9\-_.]+\/video\/[a-z0-9\-_]+\/\d+/i;

function normalize(url: string): string | null {
  const embed = EMBED_RE.exec(url)?.[1];
  if (embed) {
    return `https://myspace.com/video/${embed}`;
  }
  return VIDEO_PAGE_RE.test(url) ? url.split(/[?#]/)[0] : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "vids-myspace",
    name: "Myspace Video",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.)?myspace\\.com/(?:[a-z0-9\\-_.]+/)?video/[a-z0-9\\-_]+/\\d+",
      "^https?://mediaservices\\.myspace\\.com/services/media/embed\\.aspx/m=\\d+",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return EMBED_RE.test(url) || VIDEO_PAGE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const pageUrl = normalize(url);
    if (!pageUrl) {
      throw new Error("invalid myspace video url");
    }
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 500) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`myspace returned HTTP ${resp.status}`);
    }
    if (!ALLOWED_URL_RE.test(resp.finalUrl) || resp.finalUrl.includes("myspace.com/error")) {
      return { state: "offline" };
    }
    const title = decodeHtmlEntities(
      /<meta property="og:title" content="([^"]+) Video by[^"]+"/.exec(resp.text)?.[1] ?? "",
    ).trim();
    if (!title) {
      // Videos marked 18+ only show a lock instead of the metadata.
      return { state: "online" };
    }
    return { state: "online", filename: `${title}.mp4` };
  },

  async resolveDownload(ctx, url) {
    const pageUrl = normalize(url);
    if (!pageUrl) {
      throw new Error("invalid myspace video url");
    }
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 500) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`myspace returned HTTP ${resp.status}`);
    }
    const html = resp.text;
    const stream = decodeHtmlEntities(
      /"mp4StreamUrl"\s*:\s*"(https?[^<>"]*?)"/.exec(html)?.[1] ?? "",
    );
    const title = decodeHtmlEntities(
      /<meta property="og:title" content="([^"]+) Video by[^"]+"/.exec(html)?.[1] ?? "",
    ).trim();
    if (!stream) {
      if (html.includes('class="lock_16"') || html.includes('"isExplicit" : false')) {
        throw new Error("18+ videos are only downloadable for registered users");
      }
      throw new Error("no myspace video stream found");
    }
    return {
      url: stream,
      filename: title ? `${title}.mp4` : undefined,
    };
  },
});
