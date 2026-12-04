import { resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:nhentai\\.to|nhentai\\.net|nhentai\\.xxx)/g/(\\d+)/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractImageUrl(html: string, baseUrl: string): string | null {
  const patterns = [
    /(https?:\/\/[^/"']+\/galleries\/\d+\/\d+\.(?:jpe?g|png|webp|gif))/i,
    /href="\/g\/\d+(?:\/\d+)?\/?"\s*>\s*<img[^>]+src="([^"]+\.(?:jpe?g|png|webp|gif))"/i,
    /data-src="([^"]+\/\d+\.(?:jpe?g|png|webp|gif))"/i,
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m?.[1]) {
      return resolveRelativeUrl(baseUrl, m[1]);
    }
  }
  return null;
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; downloadUrl: string; filename: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid nhentai page url");
  }
  const galleryId = match[1];
  const pageNum = match[2];

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`nhentai returned HTTP ${resp.status}`);
  }

  const downloadUrl = extractImageUrl(resp.text, resp.finalUrl || url);
  if (!downloadUrl) {
    return { found: false };
  }
  const extMatch = /\.(jpe?g|png|webp|gif)(?:[?#].*)?$/i.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return {
    found: true,
    downloadUrl,
    filename: `${galleryId}_${pageNum}${ext}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "nhentai",
    name: "nHentai",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const res = await fetchPage(ctx, url);
    if (!res.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: res.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const res = await fetchPage(ctx, url);
    if (!res.found) {
      throw new Error("page not found on nhentai");
    }
    return {
      url: res.downloadUrl,
      filename: res.filename,
    };
  },
});
