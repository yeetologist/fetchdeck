import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_RE = /^https?:\/\/(?:www\.|m\.)?tmz\.com\/videos\/([A-Za-z0-9_-]+)/i;

interface PageInfo {
  readonly title: string;
  readonly url: string | null;
}

function pageUrl(url: string): string {
  return url.replace(/^https?:\/\/m\.tmz\.com\//i, "https://www.tmz.com/");
}

async function readPage(ctx: HostContext, url: string): Promise<PageInfo | null> {
  const resp = await ctx.http.fetch(pageUrl(url));
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`tmz page returned HTTP ${resp.status}`);
  }
  const id = VIDEO_RE.exec(url)?.[1] ?? "video";
  const og = /property="og:title" content="([^"]*)"/i.exec(resp.text)?.[1];
  const inline = /class="main-title video-title" itemprop="name">([^<]*)</i.exec(resp.text)?.[1];
  const title = decodeHtmlEntities((og ?? inline ?? id).trim());
  const metaUrl = /name="VideoURL" content="(https?:\/\/[^"]*)"/i.exec(resp.text)?.[1];
  const jsonUrl = /"contentUrl"\s*:\s*"([^"]+)"/i.exec(resp.text)?.[1];
  return { title, url: metaUrl ?? jsonUrl ?? null };
}

export default defineHosterPlugin({
  manifest: {
    id: "tmz",
    name: "TMZ",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.|m\\.)?tmz\\.com/videos/[A-Za-z0-9_-]+"],
  },

  canHandle(url: string): boolean {
    return VIDEO_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await readPage(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: `${info.title}.mp4` };
  },

  async resolveDownload(ctx, url) {
    const info = await readPage(ctx, url);
    if (!info?.url) {
      throw new Error("tmz video not found");
    }
    return { url: info.url, filename: `${info.title}.mp4` };
  },
});
