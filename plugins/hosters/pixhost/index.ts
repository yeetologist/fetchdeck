import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?(?:pixhost\\.cc|pixhost\\.to|pixho\\.st|workingproxy\\.link)/(?:show|thumbs|images)/(\\d+)/(\\d+)_([^/?#]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PixhostInfo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function ensureExt(name: string, downloadUrl: string): string {
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return name.toLowerCase().endsWith(ext) ? name : `${name}${ext}`;
}

async function fetchPixhost(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: PixhostInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid pixhost url");
  }
  const dir = match[1];
  const fileId = match[2];
  const rawName = decodeURIComponent(match[3]);
  const urlFilename = `${fileId}_${rawName}`;
  const showUrl = `https://pixhost.cc/show/${dir}/${fileId}_${match[3]}`;

  const resp = await ctx.http.fetch(showUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || />\s*Picture doesn't exist/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pixhost returned HTTP ${resp.status}`);
  }

  let downloadUrl: string | undefined;
  const imgEl = ctx.html.select(resp.text, "img#image[src], img.image-img[src]")[0];
  if (imgEl?.attrs.src) {
    downloadUrl = decodeHtmlEntities(imgEl.attrs.src).trim();
  }
  if (!downloadUrl) {
    const fallback = /(https?:\/\/[^/"']+\/images\/[^<>"']+)/i.exec(resp.text);
    if (fallback) {
      downloadUrl = decodeHtmlEntities(fallback[1]).trim();
    }
  }
  if (!downloadUrl) {
    return { found: false };
  }

  const isGallery = /class\s*=\s*"[^"]*show-(?:toolbar-)?gallery[^"]*"/i.test(resp.text);
  const titleMatch = /title\s*:\s*'([^<>"']+)'/i.exec(resp.text);
  const rawTitle = !isGallery && titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : "";
  const filename = ensureExt(rawTitle || urlFilename, downloadUrl);

  return {
    found: true,
    info: { downloadUrl, filename },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pixhost",
    name: "Pixhost",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchPixhost(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchPixhost(ctx, url);
    if (!result.found) {
      throw new Error("image not found on pixhost");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
