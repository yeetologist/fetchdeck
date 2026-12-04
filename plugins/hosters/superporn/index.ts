import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_PATTERN =
  "^https?://(?:www\\.)?superporn\\.com/(?:embed/(\\d+)|(?:[a-z]{2}/)?video/([\\w-]+))(?:/|[?#].*)?(?:[/?#].*)?$";
const VIDEO_URL_RE = new RegExp(VIDEO_URL_PATTERN, "i");

async function fetchVideoInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string }> {
  const match = VIDEO_URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid superporn url");
  }
  const embedId = match[1];
  let slug = match[2];

  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "lang=en_US" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`superporn returned HTTP ${resp.status}`);
  }

  if (!slug) {
    slug = /global_url_video\s*=\s*["']https?:\/\/[^/]+\/video\/([\w-]+)/i.exec(resp.text)?.[1];
  }

  const mp4Source = ctx.html
    .select(resp.text, 'source[type="video/mp4"][src], source[src]')
    .find((el) => /^https?:\/\//i.test(el.attrs.src ?? ""));
  const downloadUrl = mp4Source?.attrs.src ? decodeHtmlEntities(mp4Source.attrs.src.trim()) : null;

  if (!downloadUrl) {
    return { found: false };
  }

  const title = (slug ? slug.replace(/-/g, " ").trim() : embedId) || "video";
  return {
    found: true,
    filename: `${title}.mp4`,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "superporn",
    name: "Superporn",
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
