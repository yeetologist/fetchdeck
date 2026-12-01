import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SITE_RE = /^https?:\/\/(?:www\.)?my\.mail\.ru\//i;
const EMBED_API_RE =
  /^https?:\/\/(?:videoapi\.my|api\.video)\.mail\.ru\/videos\/embed\/([^/]+)\/([^/]+)\/([a-z0-9\-_]+)\/(\d+)\.html/i;
const EMBED_PATH_RE =
  /^https?:\/\/(?:www\.)?my\.mail\.ru\/([^/]+)\/([^/]+)\/video\/embed\/([a-z0-9\-_]+)\/(\d+)/i;
const SHORT_EMBED_RE = /^https?:\/\/(?:www\.)?my\.mail\.ru\/video\/embed\/-?(\d+)/i;
const VIDEO_PAGE_RE = /^https?:\/\/(?:www\.)?my\.mail\.ru\/.+\/video\/.+/i;
const PHOTO_PAGE_RE = /^https?:\/\/(?:www\.)?my\.mail\.ru\/.+\/photo\/\d+\/\d+\.html/i;

const REQUEST_HEADERS: Readonly<Record<string, string>> = {
  Accept: "application/json, text/javascript, */*; q=0.01",
  "X-Requested-With": "XMLHttpRequest",
  Cookie: "ero_accept=1",
};

interface VideoSource {
  readonly key?: string;
  readonly url?: string;
}

interface SignedVideo {
  readonly videos?: readonly VideoSource[];
}

function buildPageUrl(user: string, part: string): string {
  return `https://my.mail.ru/${user}/video/${part}.html`;
}

function videoIdOf(url: string): string | null {
  return /(\d+)\.html$/.exec(url)?.[1] ?? null;
}

function canHandleUrl(url: string): boolean {
  return (
    VIDEO_PAGE_RE.test(url) ||
    PHOTO_PAGE_RE.test(url) ||
    EMBED_API_RE.test(url) ||
    EMBED_PATH_RE.test(url) ||
    SHORT_EMBED_RE.test(url)
  );
}

/** Embed URLs are rewritten to the regular video page they wrap. */
async function normalizePageUrl(
  ctx: HostContext,
  url: string,
): Promise<{ pageUrl: string; prefetched?: string }> {
  const api = EMBED_API_RE.exec(url);
  if (api) {
    return { pageUrl: buildPageUrl(`${api[1]}/${api[2]}`, `${api[3]}/${api[4]}`) };
  }
  const path = EMBED_PATH_RE.exec(url);
  if (path) {
    return { pageUrl: buildPageUrl(`${path[1]}/${path[2]}`, `${path[3]}/${path[4]}`) };
  }
  if (SHORT_EMBED_RE.test(url)) {
    const resp = await ctx.http.fetch(url, { headers: REQUEST_HEADERS });
    const movieSrc = /"movieSrc"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1];
    const match = movieSrc ? /([^/]+\/[^/]+)\/([^/]+\/\d+)/.exec(movieSrc) : null;
    if (!match) {
      throw new Error("video not found");
    }
    return { pageUrl: buildPageUrl(match[1], match[2]), prefetched: resp.text };
  }
  return { pageUrl: url.split("#")[0] };
}

function pickBestVideo(signed: SignedVideo): string | null {
  // The API lists the qualities best first.
  for (const source of signed.videos ?? []) {
    if (typeof source.url === "string" && source.url.length > 0) {
      return source.url;
    }
  }
  return null;
}

async function resolveVideo(
  ctx: HostContext,
  url: string,
): Promise<{ filename?: string; directUrl: string }> {
  const { pageUrl, prefetched } = await normalizePageUrl(ctx, url);
  const pageResp = prefetched ? null : await ctx.http.fetch(pageUrl, { headers: REQUEST_HEADERS });
  if (pageResp) {
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404) {
      throw new Error("video not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`my.mail.ru returned HTTP ${pageResp.status}`);
    }
  }
  const videoId = videoIdOf(pageUrl);
  const folder = /my\.mail\.ru\/([^<>"]*?)\/video\//.exec(pageUrl)?.[1];
  if (!videoId || !folder) {
    throw new Error("video not found");
  }
  const ajaxResp = await ctx.http.fetch(
    `https://my.mail.ru/${folder}/ajax?ajax_call=1&func_name=video.get_item&mna=&mnb=&arg_id=${videoId}`,
    { headers: REQUEST_HEADERS },
  );
  const body = ajaxResp.text.replace(/\\/g, "");
  if (body.includes(">Access to video denied<")) {
    throw new Error("private video");
  }
  if (body.includes("b-video__layer-error") || ajaxResp.status === 404) {
    throw new Error("video not found");
  }
  if (ajaxResp.status < 200 || ajaxResp.status >= 300) {
    throw new Error(`my.mail.ru returned HTTP ${ajaxResp.status}`);
  }
  const signUrl = /"signVideoUrl"\s*:\s*"([^"]+)"/.exec(body)?.[1];
  const title = decodeHtmlEntities(/"videoTitle"\s*:\s*"([^"]*)"/.exec(body)?.[1] ?? "").trim();
  if (!signUrl) {
    throw new Error("video not found");
  }
  const signedResp = await ctx.http.fetch(signUrl.replace(/\\/g, ""), { headers: REQUEST_HEADERS });
  let signed: SignedVideo;
  try {
    signed = JSON.parse(signedResp.text) as SignedVideo;
  } catch {
    throw new Error("my.mail.ru returned invalid video JSON");
  }
  const directUrl = pickBestVideo(signed);
  if (!directUrl) {
    throw new Error("no video stream found");
  }
  return { filename: title ? `${title}.mp4` : undefined, directUrl };
}

async function resolvePhoto(
  ctx: HostContext,
  url: string,
): Promise<{ filename?: string; directUrl: string }> {
  const fid = /(\d+)(?:\.html)?$/.exec(url)?.[1];
  const resp = await ctx.http.fetch(url, { headers: REQUEST_HEADERS });
  if (resp.status === 404) {
    throw new Error("photo not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`my.mail.ru returned HTTP ${resp.status}`);
  }
  if (resp.text.includes(">Данная страница не найдена на нашем сервере")) {
    throw new Error("photo not found");
  }
  const direct = fid
    ? new RegExp(`data-filedimageurl\\s*=\\s*"(https?://[^<>"]+-${fid}[^<>"]*?)"`).exec(
        resp.text,
      )?.[1]
    : undefined;
  if (!direct) {
    throw new Error("photo not found");
  }
  const ext = /\.([A-Za-z0-9]{2,4})$/.exec(direct.split(/[?#]/)[0])?.[1] ?? "jpg";
  return { filename: fid ? `${fid}.${ext}` : undefined, directUrl: decodeHtmlEntities(direct) };
}

export default defineHosterPlugin({
  manifest: {
    id: "my-mail-ru",
    name: "my.mail.ru",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.)?my\\.mail\\.ru/.+/video/.+",
      "^https?://(?:www\\.)?my\\.mail\\.ru/.+/photo/\\d+/\\d+\\.html",
      "^https?://(?:videoapi\\.my|api\\.video)\\.mail\\.ru/videos/embed/[^/]+/[^/]+/[a-z0-9\\-_]+/\\d+\\.html",
      "^https?://(?:www\\.)?my\\.mail\\.ru/[^/]+/[^/]+/video/embed/[a-z0-9\\-_]+/\\d+",
      "^https?://(?:www\\.)?my\\.mail\\.ru/video/embed/-?\\d+",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return SITE_RE.test(url) && canHandleUrl(url);
  },

  async checkOnline(ctx, url) {
    try {
      const resolved = PHOTO_PAGE_RE.test(url)
        ? await resolvePhoto(ctx, url)
        : await resolveVideo(ctx, url);
      return { state: "online", filename: resolved.filename };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === "video not found" || message === "photo not found") {
        return { state: "offline" };
      }
      throw error;
    }
  },

  async resolveDownload(ctx, url) {
    const resolved = PHOTO_PAGE_RE.test(url)
      ? await resolvePhoto(ctx, url)
      : await resolveVideo(ctx, url);
    return { url: resolved.directUrl, filename: resolved.filename };
  },
});
