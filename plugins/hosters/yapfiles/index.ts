import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:yapfiles\\.ru|yapfiles\\.com)/(?:show|files)/(\\d+)/([a-f0-9]{32}\\.(?:mp4|flv))(?:\\.html)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINKPART_RE = /(\/\d+\/[a-f0-9]{32}\.(?:mp4|flv))/i;
const TITLE_RE = /<title>ЯП файлы - ([^<>"]+)<\/title>/i;
const OG_TITLE_RE = /property="og:title" content="([^<>"]+)"/i;
const SIZE_RE = /размер:\s*([0-9]+(?:\.[0-9]{1,2})? [^<]+)/i;
const TOKEN_RE = /token=([^"&]+)(?:"|&)/;

interface PageInfo {
  readonly found: boolean;
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly downloadUrl?: string;
}

function linkpartOf(url: string): string | null {
  return LINKPART_RE.exec(url)?.[1] ?? null;
}

async function inspect(ctx: HostContext, url: string): Promise<PageInfo> {
  const linkpart = linkpartOf(url);
  if (!linkpart) {
    throw new Error("invalid yapfiles url");
  }
  const separator = url.includes("?") ? "&" : "?";
  const resp = await ctx.http.fetch(`${url}${separator}hq=1&adlt=1`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const fallback = linkpart.replace("/", "_");
  if (resp.status === 404 || resp.status === 410 || resp.text.includes('/404.gif"')) {
    return { found: false, filename: fallback };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yapfiles returned HTTP ${resp.status}`);
  }

  const rawName = TITLE_RE.exec(resp.text)?.[1] ?? OG_TITLE_RE.exec(resp.text)?.[1];
  let filename = rawName ? decodeHtmlEntities(rawName).trim() : fallback;
  if (!/\.(?:mp4|flv)$/i.test(filename)) {
    filename += ".mp4";
  }

  const rawSize = SIZE_RE.exec(resp.text)?.[1];
  const sizeBytes = rawSize
    ? parseHumanSize(
        rawSize
          .replace("Гб", "GB")
          .replace(/(МБ|Мб)/g, "MB")
          .replace("Кб", "kb"),
      )
    : undefined;

  const token = TOKEN_RE.exec(resp.text)?.[1];
  const relative = `/files${linkpart}?hq=1${token ? `&token=${token}` : ""}`;
  return {
    found: true,
    filename,
    sizeBytes,
    downloadUrl: resolveRelativeUrl(url, relative) ?? undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "yapfiles",
    name: "Yapfiles",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await inspect(ctx, url);
    return info.found
      ? { state: "online", filename: info.filename, sizeBytes: info.sizeBytes }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await inspect(ctx, url);
    if (!info.found || !info.downloadUrl) {
      throw new Error("yapfiles file not found");
    }
    return { url: info.downloadUrl, filename: info.filename };
  },
});
