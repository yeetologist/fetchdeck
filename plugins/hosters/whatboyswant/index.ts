import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?whatboyswant\\.com/(?:babes/show/(\\d+)|babes/([\\w-]+)/(\\d+)|car/show/(\\d+)|movies/show/(\\d+)|videos/([\\w-]+)/([\\w-]+)-(\\d+))/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface MediaPage {
  readonly finalUrl: string;
  readonly html: string;
  readonly filename: string;
  readonly isMovie: boolean;
}

async function fetchMediaPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: MediaPage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1] ?? match[3] ?? match[4] ?? match[5] ?? match[8];
  const isMovie = match[5] !== undefined;
  const isVideo = match[8] !== undefined;
  const urlSlug = match[7] ?? match[2];

  const pageUrl = url.replace(/^http:\/\//i, "https://");
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || pageUrl;
  if (resp.status === 404 || resp.status === 410 || finalUrl.includes("/error404")) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`whatboyswant returned HTTP ${resp.status}`);
  }

  const rawTitle = ctx.html.select(resp.text, "title")[0]?.text?.trim();
  const baseTitle =
    isVideo && urlSlug
      ? urlSlug.replace(/-/g, " ").trim()
      : rawTitle
        ? decodeHtmlEntities(rawTitle)
            .replace(/\s*-\s*WhatBoysWant$/i, "")
            .trim()
        : urlSlug
          ? urlSlug.replace(/-/g, " ").trim()
          : fid;
  const ext = isVideo || isMovie ? ".mp4" : ".jpg";
  const filename = baseTitle.toLowerCase().endsWith(ext) ? baseTitle : `${baseTitle}${ext}`;

  return {
    found: true,
    page: { finalUrl, html: resp.text, filename, isMovie },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "whatboyswant",
    name: "WhatBoysWant",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchMediaPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.page.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchMediaPage(ctx, url);
    if (!result.found) {
      throw new Error("media not found on whatboyswant");
    }
    if (/>\s*Sign up now to watch this video/i.test(result.page.html)) {
      throw new Error("whatboyswant video requires an account");
    }
    const rawMedia =
      ctx.html.select(result.page.html, "img.img-fluid[src]")[0]?.attrs.src?.trim() ??
      /["'](\/stream\/videos[^"']+)["']/i.exec(result.page.html)?.[1];
    if (!rawMedia) {
      if (result.page.isMovie) {
        throw new Error("whatboyswant movie requires an account");
      }
      throw new Error("whatboyswant media url not found");
    }
    const downloadUrl = resolveRelativeUrl(result.page.finalUrl, decodeHtmlEntities(rawMedia));
    if (!downloadUrl) {
      throw new Error("invalid whatboyswant media url");
    }
    return {
      url: downloadUrl,
      filename: result.page.filename,
      headers: { Referer: result.page.finalUrl },
    };
  },
});
