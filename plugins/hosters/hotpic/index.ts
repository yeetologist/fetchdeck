import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:hotpic\\.cc|hotpic\\.me)/i/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface HotpicInfo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function ensureExt(base: string, downloadUrl: string): string {
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

async function fetchHotpic(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: HotpicInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid hotpic url");
  }
  const fileId = match[1];

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    /File Not Found\s*<\/h1>/i.test(resp.text) ||
    /\/404\/?$/i.test(resp.finalUrl)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hotpic returned HTTP ${resp.status}`);
  }

  const downloadUrl =
    ctx.html.select(resp.text, "#download-button[data-media]")[0]?.attrs["data-media"]?.trim() ??
    ctx.html.select(resp.text, "#main-image[src]")[0]?.attrs.src?.trim() ??
    /"contentUrl"\s*:\s*"(https?:\/\/[^"]+)"/i.exec(resp.text)?.[1]?.trim();
  if (!downloadUrl) {
    return { found: false };
  }

  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"][content]')[0]?.attrs
    .content;
  const pageTitle = ctx.html.select(resp.text, "title")[0]?.text;
  const rawName = decodeHtmlEntities((ogTitle || pageTitle || fileId).trim());

  return {
    found: true,
    info: {
      downloadUrl: decodeHtmlEntities(downloadUrl),
      filename: ensureExt(rawName, downloadUrl),
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "hotpic",
    name: "Hotpic",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchHotpic(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchHotpic(ctx, url);
    if (!result.found) {
      throw new Error("image not found on hotpic");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
