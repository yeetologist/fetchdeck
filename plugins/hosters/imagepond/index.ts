import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?imagepond\\.net/(i|image|videos?)/([\\w.-]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface ImagePondPage {
  readonly finalUrl: string;
  readonly html: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: ImagePondPage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const kind = match[1].toLowerCase();
  const fid = match[2];
  const targetUrl =
    kind === "videos"
      ? `https://www.imagepond.net/i/${fid}`
      : url.replace(/^http:\/\//i, "https://");

  const resp = await ctx.http.fetch(targetUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imagepond returned HTTP ${resp.status}`);
  }

  const finalUrl = resp.finalUrl || targetUrl;
  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const fallbackExt = kind === "image" ? ".jpeg" : kind.startsWith("video") ? ".mp4" : "";
  const filename = ogTitle ? decodeHtmlEntities(ogTitle).trim() : `${fid}${fallbackExt}`;
  const rawSize = /\d+×\d+<\/span>\s*<span>([^<]+)<\/span>/i.exec(resp.text)?.[1];

  return {
    found: true,
    page: {
      finalUrl,
      html: resp.text,
      filename,
      sizeBytes: rawSize ? parseHumanSize(decodeHtmlEntities(rawSize)) : undefined,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imagepond",
    name: "ImagePond",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.page.filename,
      sizeBytes: result.page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchPage(ctx, url);
    if (!result.found) {
      throw new Error("file not found on imagepond");
    }
    if (
      />\s*Private Content\s*</i.test(result.page.html) ||
      />\s*This content is private and can only be viewed by its owner\.?\s*</i.test(
        result.page.html,
      )
    ) {
      throw new Error("imagepond content is private");
    }
    const dlPath = /\/i\/[\w-]+\/download/i.exec(result.page.html)?.[0];
    if (!dlPath) {
      throw new Error("imagepond download url not found");
    }
    const downloadUrl = resolveRelativeUrl(result.page.finalUrl, `${dlPath}/file`);
    if (!downloadUrl) {
      throw new Error("invalid imagepond download url");
    }
    return {
      url: downloadUrl,
      filename: result.page.filename,
      headers: { Referer: result.page.finalUrl },
    };
  },
});
