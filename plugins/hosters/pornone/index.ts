import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_PATTERN = "^https?://(?:www\\.)?(?:pornone|vporn)\\.com/.+?/(\\d+)/?(?:[/?#].*)?$";
const VIDEO_URL_RE = new RegExp(VIDEO_URL_PATTERN, "i");
const EMBED_RE = /^https?:\/\/(?:www\.)?(?:pornone|vporn)\.com\/embed\/(\d+)\/?/i;

const FLASHVARS_KEYS = [
  "videoUrlHD2",
  "videoUrlMedium2",
  "videoUrlLow2",
  "videoUrlHD",
  "videoUrlMedium",
  "videoUrlLow",
  "downloadUrl",
] as const;

async function fetchVideoInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string }> {
  const match = VIDEO_URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid pornone url");
  }
  const videoId = match[1];
  const targetUrl = EMBED_RE.test(url) ? `https://pornone.com/mature/x/${videoId}/` : url;

  const resp = await ctx.http.fetch(targetUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    !resp.finalUrl.includes(videoId) ||
    /This video (?:is|has been) deleted/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pornone returned HTTP ${resp.status}`);
  }

  let downloadUrl: string | null = null;
  for (const key of FLASHVARS_KEYS) {
    const m = new RegExp(`flashvars\\.${key}\\s*=\\s*"(https?://[^"<>]+)"`).exec(resp.text);
    if (m?.[1]) {
      downloadUrl = decodeHtmlEntities(m[1]);
      break;
    }
  }

  if (!downloadUrl) {
    let bestLabel = -1;
    for (const source of ctx.html.select(resp.text, "source[src]")) {
      const src = source.attrs.src?.trim();
      if (!src || !/^https?:\/\//i.test(src)) {
        continue;
      }
      const labelNum = Number.parseInt(source.attrs.label ?? "", 10);
      const score = Number.isFinite(labelNum) ? labelNum : 0;
      if (!downloadUrl || score > bestLabel) {
        bestLabel = score;
        downloadUrl = decodeHtmlEntities(src);
      }
    }
  }

  if (!downloadUrl) {
    return { found: false };
  }

  const rawTitle =
    /videoname\s*=\s*'([^']+)'/.exec(resp.text)?.[1] ??
    ctx.html
      .select(resp.text, "title")[0]
      ?.text.replace(/\s*-\s*(?:PornOne|Vporn Video|vPorn\.com).*$/i, "")
      .trim();
  const title = decodeHtmlEntities((rawTitle || videoId).trim());

  return {
    found: true,
    filename: title.toLowerCase().endsWith(".mp4") ? title : `${title}.mp4`,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornone",
    name: "PornOne",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [VIDEO_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideoInfo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideoInfo(ctx, url);
    if (!info.found) {
      throw new Error("video not found");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
