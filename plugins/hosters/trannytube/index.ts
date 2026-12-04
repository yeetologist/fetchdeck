import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?trannytube\\.tv/(?:[a-z]{2}/)?(?:movies/(\\d+)/([a-z0-9-]+)|embed/(\\d+))/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VideoInfo {
  readonly downloadUrl?: string;
  readonly filename: string;
  readonly finalUrl: string;
}

function extractVideoUrl(baseUrl: string, html: string): string | undefined {
  const patterns = [
    /['"](?:file|video)['"]\s*:\s*['"](https?:\/\/[^'"<>]+)['"]/i,
    /(?:file|url)\s*:\s*["'](https?:\/\/[^'"<>]+)["']/i,
    /<source[^>]+src=["'](https?:\/\/[^"']+)["'][^>]*type=["']video\/(?:mp4|flv)["']/i,
    /["'](https?:\/\/[a-z0-9]+\.trannytube\.tv\/video\d+\/f\/[^"']+)["']/i,
  ];
  for (const re of patterns) {
    const raw = re.exec(html)?.[1];
    if (raw) {
      const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(raw).trim());
      if (resolved) {
        return resolved;
      }
    }
  }
  return undefined;
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: VideoInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1] ?? match[3];
  const slug = match[2];
  const targetUrl = match[3]
    ? `https://www.trannytube.tv/movies/${fid}/dummy-slug`
    : url.replace(/^http:\/\//i, "https://");

  const resp = await ctx.http.fetch(targetUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`trannytube returned HTTP ${resp.status}`);
  }

  const finalUrl = resp.finalUrl || targetUrl;
  const rawTitle =
    /<title>([^<>"]+?)\s+at\s+Tranny Tube TV<\/title>/i.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content;
  const baseName = rawTitle
    ? decodeHtmlEntities(rawTitle).trim()
    : slug
      ? slug.replace(/-/g, " ").trim()
      : fid;

  const downloadUrl = extractVideoUrl(finalUrl, resp.text);
  const extMatch = downloadUrl ? /\.(mp4|flv|webm)(?:[?#]|$)/i.exec(downloadUrl) : null;
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".mp4";
  const filename = baseName.toLowerCase().endsWith(ext) ? baseName : `${baseName}${ext}`;

  return {
    found: true,
    info: { downloadUrl, filename, finalUrl },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "trannytube",
    name: "TrannyTube",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      throw new Error("video not found on trannytube");
    }
    if (!result.info.downloadUrl) {
      throw new Error("trannytube video url not found");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
      headers: { Referer: result.info.finalUrl },
    };
  },
});
