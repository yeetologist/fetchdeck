import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?rtbf\\.be/(?:video|auvio)/.+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const EMBED = "https://www.rtbf.be/auvio/embed/media";

interface Video {
  readonly title?: string;
  readonly subtitle?: string;
  readonly liveFrom?: string | number;
  readonly mobile?: string;
  readonly web?: string;
  readonly high?: string;
  readonly urlHls?: string;
}

function dateFrom(liveFrom: string | number | undefined): string | undefined {
  const seconds = Number(liveFrom ?? 0);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return undefined;
  }
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function embeddedVideo(html: string): Video | undefined {
  const raw =
    /<div class="js-player-embed[^"]*"[^>]*data-video="([^"]+)"/i.exec(html)?.[1] ??
    /data-video="([^"]+)"/i.exec(html)?.[1] ??
    /data-media="([^"]+)"/i.exec(html)?.[1];
  if (!raw) {
    return undefined;
  }
  try {
    return parseJsonObject<Video>(decodeHtmlEntities(raw), "rtbf video");
  } catch {
    return undefined;
  }
}

function categoryLinks(html: string) {
  const links: string[] = [];
  for (const match of html.matchAll(/"(https?:\/\/(?:www\.)?rtbf\.be\/auvio\/[^"]+\?id=\d+)"/g)) {
    const target = match[1];
    if (/(?:categorie\/|\/archives)/.test(target) || links.includes(target)) {
      continue;
    }
    links.push(target);
  }
  if (links.length === 0) {
    throw new Error("rtbf category has no videos");
  }
  return { links };
}

async function singleLink(ctx: HostContext, url: string, page: string): Promise<DecryptedLink> {
  const id = /(\d+)\/?(?:[?#].*)?$/.exec(url)?.[1] ?? /\/embed\/media\?id=(\d+)/.exec(page)?.[1];
  if (!id) {
    throw new Error("rtbf page has no video id");
  }
  const embed = await ctx.http.fetch(`${EMBED}?id=${id}&autoplay=1`);
  if (embed.status === 404) {
    throw new Error("rtbf video not found");
  }
  const video = embeddedVideo(embed.text);
  if (!video) {
    if (embed.text.includes("Ce contenu")) {
      throw new Error("rtbf content is geo-blocked");
    }
    throw new Error("rtbf embed has no video data");
  }
  const media = video.urlHls ?? video.high ?? video.web ?? video.mobile;
  if (!media) {
    throw new Error("rtbf video has no stream");
  }
  const date = dateFrom(video.liveFrom);
  const title = [video.title, video.subtitle].filter(Boolean).join("-") || `rtbf_${id}`;
  return {
    url: media,
    filename: safeName(`${date ? `${date}_` : ""}${title}`, `rtbf_${id}`, ".mp4"),
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "rtbf",
    name: "RTBF Auvio",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (
      page.status === 404 ||
      page.text.includes("Ce contenu n'est plus disponible") ||
      /\/auvio\/?$/i.test(page.finalUrl)
    ) {
      throw new Error("rtbf video not found");
    }
    if (/(?:categorie\/|\/archives)/i.test(url)) {
      return categoryLinks(page.text);
    }
    const link = await singleLink(ctx, url, page.text);
    return { links: [link] };
  },
});
