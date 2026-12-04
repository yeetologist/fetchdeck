import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?novelcool\\.com/chapter/([A-Za-z0-9\\-]+)/(\\d+)-(\\d+)\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractChapterNumber(url: string): string | undefined {
  const m = /(?:Chapter|Cap-tulo|Capitulo)-([0-9-]+)/i.exec(url);
  return m ? m[1].replace(/-/g, ".") : undefined;
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; imageUrl: string; filename: string; finalUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const chapterId = match[2];
  const pageNum = match[3];
  const resp = await ctx.http.fetch(url, {
    headers: { "Accept-Language": "en" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || /<title>\s*404 Not Found/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`novelcool returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || url;
  const rawImg =
    ctx.html.select(resp.text, "img#manga_picid_1[src]")[0]?.attrs.src?.trim() ??
    /id=["']manga_picid_1["'][^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1];
  if (!rawImg) {
    return { found: false };
  }
  const imageUrl = resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawImg));
  if (!imageUrl) {
    return { found: false };
  }

  const seriesRaw =
    /class=["']ifont-arrow-left ifont-white ifont-small["']><\/span>([^<]+)<\/a>/i.exec(
      resp.text,
    )?.[1];
  const series = seriesRaw ? decodeHtmlEntities(seriesRaw).trim() : undefined;
  const chapter = extractChapterNumber(url) ?? chapterId;
  const extMatch = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(imageUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".webp";
  const baseName = series ? `${series} - ${chapter} - ${pageNum}` : `${chapter} - ${pageNum}`;

  return {
    found: true,
    imageUrl,
    filename: `${baseName}${ext}`,
    finalUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "novelcool",
    name: "NovelCool",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchPage(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchPage(ctx, url);
    if (!info.found) {
      throw new Error("page not found on novelcool");
    }
    return {
      url: info.imageUrl,
      filename: info.filename,
      headers: { Referer: info.finalUrl },
    };
  },
});
