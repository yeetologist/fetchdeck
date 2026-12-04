import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?serviporno\\.com/videos?/([a-z0-9-_]+)/?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?drpornofilme\\.com/filme/([^/?#]+)/?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?filmikiporno\\.tv/filmy/([a-z0-9-_]+)/?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?heureporno\\.com/videos?/([a-z0-9-_]+)/?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?muchoporno\\.xxx/(?:videos|ver)/([a-z0-9-_]+)/?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?pornodoido\\.com/video/([a-z0-9-_]+)/?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?koloporno\\.com/filmy/([a-z0-9-_]+)/?(?:[/?#].*)?$",
];

const URL_REGEXES = URL_PATTERNS.map((p) => new RegExp(p, "i"));

function extractSlug(url: string): string | null {
  for (const re of URL_REGEXES) {
    const match = re.exec(url);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

async function fetchVideoInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; filename: string; downloadUrl: string }> {
  const slug = extractSlug(url);
  if (!slug) {
    throw new Error("invalid serviporno url");
  }

  const normalized = url.replace(/muchoporno\.xxx\/ver\//i, "muchoporno.xxx/videos/");
  const resp = await ctx.http.fetch(normalized);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || /<source\s*src\s*=\s*"https?:\/\/\/videos\//i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`serviporno returned HTTP ${resp.status}`);
  }

  const rawUrl =
    /url\s*:\s*'(https?:\/\/[^/]+\/[^<>"']*?\.(?:flv|mp4)\?key=[^<>"/]*?)'/i.exec(resp.text)?.[1] ??
    /url\s*:\s*'(https?:\/\/cdn[^/]+\/[^<>"']*?\.(?:flv|mp4)[^<>"/]*?)'/i.exec(resp.text)?.[1] ??
    /src\s*=\s*"([^"]*?\/\/cdn[^"]+)"/i.exec(resp.text)?.[1];

  const downloadUrl = rawUrl
    ? resolveRelativeUrl(resp.finalUrl || normalized, decodeHtmlEntities(rawUrl))
    : null;
  if (!downloadUrl) {
    return { found: false };
  }

  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const title = decodeHtmlEntities(ogTitle || slug.replace(/-/g, " ").trim());
  const filename = title.toLowerCase().endsWith(".mp4") ? title : `${title}.mp4`;

  return {
    found: true,
    filename,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "serviporno",
    name: "Serviporno",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return extractSlug(url) !== null;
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
