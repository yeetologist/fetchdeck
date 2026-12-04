import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?mangatown\\.com/manga/([^/]+)/c(\\d+)/(\\d+)\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface MangaTownPage {
  readonly downloadUrl: string;
  readonly filename: string;
}

function ensureExt(base: string, downloadUrl: string): string {
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return `${base}${ext}`;
}

async function fetchMangaTownPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: MangaTownPage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid mangatown url");
  }
  const slug = match[1];
  const chapter = match[2].padStart(4, "0");
  const page = match[3].padStart(3, "0");

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mangatown returned HTTP ${resp.status}`);
  }
  if (resp.finalUrl && !URL_RE.test(resp.finalUrl)) {
    return { found: false };
  }

  let rawSrc = ctx.html.select(resp.text, "img#image[src]")[0]?.attrs.src?.trim();
  if (!rawSrc) {
    const fallback = /((?:https?:)?\/\/[^/"']+\/store\/manga\/[^<>"']+)/i.exec(resp.text);
    rawSrc = fallback?.[1]?.trim();
  }
  if (!rawSrc) {
    return { found: false };
  }

  const downloadUrl = resolveRelativeUrl(resp.finalUrl || url, decodeHtmlEntities(rawSrc));
  if (!downloadUrl) {
    return { found: false };
  }

  return {
    found: true,
    info: {
      downloadUrl,
      filename: ensureExt(`${slug}_${chapter}_${page}`, downloadUrl),
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mangatown",
    name: "MangaTown",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchMangaTownPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchMangaTownPage(ctx, url);
    if (!result.found) {
      throw new Error("page not found on mangatown");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
      headers: { Referer: url },
    };
  },
});
