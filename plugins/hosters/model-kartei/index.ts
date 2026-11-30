import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?model-kartei\\.de/(?:(?:fotos|photos)/(?:foto|photo)/(\\d+)|videos?/video/(\\d+))/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extensionFromUrl(url: string, fallback: string): string {
  const match = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url);
  return match ? `.${match[1].toLowerCase()}` : fallback;
}

async function fetchMediaPage(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | {
      found: true;
      html: string;
      finalUrl: string;
      contentId: string;
      isVideo: boolean;
    }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const isVideo = Boolean(match[2]);
  const contentId = match[1] ?? match[2];
  const resp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"), {
    headers: { Cookie: "mk4_language=2" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*The video does not exist|>\s*The video is not active/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`model-kartei returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || url,
    contentId,
    isVideo,
  };
}

function extractMedia(
  html: string,
  finalUrl: string,
  contentId: string,
  isVideo: boolean,
): { downloadUrl?: string; filename: string } {
  const rawTitle =
    /class=["']p-title["']>\s*<a[^>]+title=["']([^"']+)["']/i.exec(html)?.[1] ??
    /class=["']col c-3-2 vidHeader["'][^>]*>\s*<h1>([^<]+)<\/h1>/i.exec(html)?.[1];
  const title = rawTitle ? decodeHtmlEntities(rawTitle).trim() : undefined;

  const dateRaw = /(\d{8})\/["']>\s*<span[^>]*class=["']date["']/i.exec(html)?.[1];
  const datePart = dateRaw
    ? `${dateRaw.slice(0, 4)}_${dateRaw.slice(4, 6)}_${dateRaw.slice(6, 8)}`
    : undefined;

  const rawMedia =
    /id=["']gofullscreen["'][^<]*src=["']([^"']+)["']/i.exec(html)?.[1] ??
    /type=["']video\/mp4["'][^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1] ??
    /type=["']video\/webm["'][^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1] ??
    /["'](https?:\/\/[^/"]+\/[^"]+\.flv)["']/i.exec(html)?.[1];
  const downloadUrl = rawMedia
    ? (resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawMedia)) ?? undefined)
    : undefined;

  const defaultExt = isVideo ? ".mp4" : ".jpg";
  const ext = downloadUrl ? extensionFromUrl(downloadUrl, defaultExt) : defaultExt;
  const parts = [datePart, contentId, title].filter((p): p is string => Boolean(p && p.length > 0));
  return {
    downloadUrl,
    filename: `${parts.join("_")}${ext}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "model-kartei",
    name: "Model-Kartei",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchMediaPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename } = extractMedia(page.html, page.finalUrl, page.contentId, page.isVideo);
    return { state: "online", filename };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchMediaPage(ctx, url);
    if (!page.found) {
      throw new Error("media not found on model-kartei");
    }
    if (
      /assets\/images\/no\.jpg/i.test(page.html) ||
      />\s*(?:Your are not authorized to see the video|Deine Nutzerrechte reichen leider nicht aus)/i.test(
        page.html,
      )
    ) {
      throw new Error("model-kartei media requires an account");
    }
    const { downloadUrl, filename } = extractMedia(
      page.html,
      page.finalUrl,
      page.contentId,
      page.isVideo,
    );
    if (!downloadUrl) {
      throw new Error("model-kartei media url not found");
    }
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
