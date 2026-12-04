import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:gelbooru\\.com|safebooru\\.org|tbib\\.org|booru\\.org|xbooru\\.com)";
const URL_PATTERN = `^https?://(?:[a-z0-9\\-]+\\.)?${HOSTS}/index\\.php\\?page=post&s=view&id=(\\d+)(?:&.*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface GelbooruInfo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function ensureExt(base: string, downloadUrl: string): string {
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

async function fetchGelbooruPost(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: GelbooruInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid gelbooru post url");
  }
  const postId = match[1];
  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "fringeBenefits=yup" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gelbooru returned HTTP ${resp.status}`);
  }
  if (resp.finalUrl && !resp.finalUrl.includes(postId)) {
    return { found: false };
  }

  let rawUrl: string | undefined;
  for (const anchor of ctx.html.select(resp.text, "a[href]")) {
    if (anchor.text.trim().toLowerCase() === "original image" && anchor.attrs.href) {
      rawUrl = anchor.attrs.href.trim();
      break;
    }
  }
  if (!rawUrl) {
    rawUrl = ctx.html.select(resp.text, "img#image[src], video source[src]")[0]?.attrs.src?.trim();
  }
  if (!rawUrl) {
    return { found: false };
  }

  const resolved = resolveRelativeUrl(resp.finalUrl || url, decodeHtmlEntities(rawUrl));
  if (!resolved) {
    return { found: false };
  }

  return {
    found: true,
    info: {
      downloadUrl: resolved,
      filename: ensureExt(postId, resolved),
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "gelbooru",
    name: "Gelbooru",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchGelbooruPost(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchGelbooruPost(ctx, url);
    if (!result.found) {
      throw new Error("post not found on gelbooru");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
