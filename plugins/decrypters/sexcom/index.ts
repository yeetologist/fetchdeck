import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?sex\\.com/(?:(?:[a-z]{2}/)?shorts/(?:creator/)?(([\\w-]+)/video/([\\w-]+))|[a-z]{2}/pics/(\\d+)|(?:[a-z]{2}/)?gifs/(\\d+)/?|pin/(\\d+)(?:-[a-z0-9-]+)?/?|picture/(\\d+)/?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface ShortsSource {
  readonly fullPath?: string;
}

interface ShortsMediaResponse {
  readonly media?: {
    readonly subscriptionRequired?: boolean;
    readonly mediaPurchaseRequired?: boolean;
    readonly caption?: string;
    readonly sources?: readonly ShortsSource[];
  };
}

function cleanTitle(raw: string | undefined, fallback: string): string {
  if (!raw) {
    return fallback;
  }
  const cleaned = decodeHtmlEntities(raw)
    .replace(/\s*(?:\|?\s*(?:Sex Videos and Pictures|Gif|Pic)\s*)?\|\s*Sex\.com\s*$/i, "")
    .replace(/#\s*$/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function extFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0];
  const match = /\.(jpe?g|png|gif|webp|mp4)$/i.exec(path);
  return match ? `.${match[1].toLowerCase()}` : ".webp";
}

function applyExtension(title: string, ext: string): string {
  return /\.(?:jpe?g|png|gif|webp|mp4)$/i.test(title) ? title : `${title}${ext}`;
}

function extractMediaUrl(ctx: HostContext, html: string): string | undefined {
  const imageSrc = ctx.html.select(html, 'link[rel="image_src"]')[0]?.attrs.href?.trim();
  if (imageSrc && /^https?:\/\//i.test(imageSrc)) {
    return decodeHtmlEntities(imageSrc);
  }

  const carousel =
    /pin-carousel-image["'][^>]*\bsrc=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1] ??
    /\bsrc=["'](https?:\/\/[^"']+)["'][^>]*pin-carousel-image/i.exec(html)?.[1];
  if (carousel) {
    return decodeHtmlEntities(carousel);
  }

  for (const el of ctx.html.select(html, 'link[rel="preload"][as="image"]')) {
    const href = el.attrs.href?.trim();
    if (href && /^https?:\/\//i.test(href) && !/\/_next\/static\//i.test(href)) {
      return decodeHtmlEntities(href);
    }
  }

  const frameImg =
    /<div[^>]+class=["'][^"']*image_frame[^"']*["'][^>]*>[\s\S]*?<img[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(
      html,
    )?.[1];
  return frameImg ? decodeHtmlEntities(frameImg) : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "sexcom",
    name: "Sex.com",
    version: "0.1.1",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid sex.com url");
    }

    const shortPath = match[1];
    if (shortPath) {
      const slugTitle = match[3].replace(/-/g, " ").trim();
      const resp = await ctx.http.fetch(
        `https://shorts.sex.com/api/media/getMedia?relativeUrl=${encodeURIComponent(shortPath)}`,
      );
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("sex.com short not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`sex.com shorts api returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<ShortsMediaResponse>(resp.text, "sex.com shorts api");
      const media = data.media;
      if (!media) {
        throw new Error("sex.com short media missing");
      }
      if (media.subscriptionRequired || media.mediaPurchaseRequired) {
        throw new Error("sex.com short requires subscription or purchase");
      }
      const sources = (media.sources ?? [])
        .map((s) => s.fullPath?.trim())
        .filter((s): s is string => s !== undefined && /^https?:\/\//i.test(s));
      const cleanSources = sources.filter((s) => !/blurred/i.test(s));
      const chosen = cleanSources.length > 0 ? cleanSources : sources;
      if (chosen.length === 0) {
        throw new Error("sex.com short sources missing");
      }
      const title = media.caption?.trim() || slugTitle;
      return {
        packageName: shortPath,
        links: chosen.map((src) => ({
          url: src,
          filename: /blurred/i.test(src) ? `${title}_blurred.mp4` : `${title}.mp4`,
        })),
      };
    }

    const itemId = match[4] ?? match[5] ?? match[6] ?? match[7] ?? "item";
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 502) {
      throw new Error("sex.com item not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sex.com returned HTTP ${resp.status}`);
    }
    if (resp.finalUrl && /^https?:\/\/(?:www\.)?sex\.com\/(?:[a-z]{2}\/?)?$/i.test(resp.finalUrl)) {
      throw new Error("sex.com item not found");
    }

    const rawTitle =
      ctx.html.select(resp.text, 'span[itemprop="name"]')[0]?.text ??
      ctx.html.select(resp.text, "title")[0]?.text ??
      ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content ??
      ctx.html.select(resp.text, "h1")[0]?.text;
    const title = cleanTitle(rawTitle, itemId);

    const externSource = /<div class="from">From <a[^>]+href=["'](https?:\/\/[^"']+)["']/i.exec(
      resp.text,
    )?.[1];
    if (externSource) {
      return {
        packageName: title,
        links: [decodeHtmlEntities(externSource)],
      };
    }

    const mediaUrl = extractMediaUrl(ctx, resp.text);
    if (!mediaUrl) {
      throw new Error("sex.com media not found");
    }

    return {
      packageName: title,
      links: [
        {
          url: mediaUrl,
          filename: applyExtension(title, extFromUrl(mediaUrl)),
        },
      ],
    };
  },
});
