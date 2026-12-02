import { decodeHtmlEntities } from "../../lib/common.ts";
import { urlExt } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const MEDIA_RE =
  /^https?:\/\/(?:[a-z0-9-]+\.)?wistia\.(?:com|net)\/(?:medias|embed\/(?:iframe|medias))\/[A-Za-z0-9]+/i;

interface Asset {
  readonly type?: string;
  readonly url?: string;
  readonly size?: number;
  readonly ext?: string;
}

interface Media {
  readonly name?: string;
  readonly seoDescription?: string;
  readonly assets?: readonly Asset[];
}

interface MediaResponse {
  readonly media?: Media;
  readonly error?: boolean;
}

interface MediaInfo {
  readonly title: string;
  readonly url: string;
  readonly sizeBytes?: number;
  readonly ext: string;
}

function mediaId(url: string): string | null {
  return /(?:medias|iframe)\/([A-Za-z0-9]+)/i.exec(url)?.[1] ?? null;
}

function extractJson(body: string): string | null {
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  return start >= 0 && end > start ? body.slice(start, end + 1) : null;
}

async function readMedia(ctx: HostContext, url: string): Promise<MediaInfo | null> {
  const id = mediaId(url);
  if (!id) {
    return null;
  }
  // The `.jsonp` endpoint is public and returns the full media manifest.
  const resp = await ctx.http.fetch(`https://fast.wistia.com/embed/medias/${id}.jsonp`);
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`wistia media returned HTTP ${resp.status}`);
  }
  const json = extractJson(resp.text);
  if (!json) {
    return null;
  }
  let data: MediaResponse;
  try {
    data = JSON.parse(json) as MediaResponse;
  } catch {
    return null;
  }
  if (data.error === true || !data.media) {
    return null;
  }
  const media = data.media;
  const progressive = (media.assets ?? [])
    .filter((asset) => typeof asset.url === "string" && !/hls/i.test(asset.type ?? ""))
    .sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  const best = progressive[0];
  if (!best?.url) {
    return null;
  }
  const ext = best.ext
    ? best.ext.startsWith(".")
      ? best.ext
      : `.${best.ext}`
    : urlExt(best.url, ".mp4");
  const title = decodeHtmlEntities(media.name ?? "").trim() || id;
  return {
    title: title.toLowerCase().endsWith(ext.toLowerCase()) ? title : `${title}${ext}`,
    url: best.url,
    sizeBytes: best.size && best.size > 0 ? best.size : undefined,
    ext,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "wistia",
    name: "Wistia",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:[a-z0-9-]+\\.)?wistia\\.(?:com|net)/(?:medias|embed/(?:iframe|medias))/[A-Za-z0-9]+",
    ],
  },

  canHandle(url: string): boolean {
    return MEDIA_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await readMedia(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.title, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const info = await readMedia(ctx, url);
    if (!info) {
      throw new Error("wistia media not found");
    }
    return { url: info.url, filename: info.title };
  },
});
