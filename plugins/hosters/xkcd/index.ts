import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?xkcd\\.com/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface XkcdJson {
  readonly num?: number;
  readonly safe_title?: string;
  readonly title?: string;
  readonly img?: string;
}

function extensionFromUrl(url: string): string {
  const match = /\.(png|jpe?g|gif|webp)(?:[?#].*)?$/i.exec(url);
  return match ? `.${match[1].toLowerCase()}` : ".png";
}

function cleanFilename(title: string | undefined, comicId: string, imgUrl: string): string {
  const raw = decodeHtmlEntities(title ?? "")
    .trim()
    .replace(/\.+$/, "");
  const base = raw.length > 0 ? raw : comicId;
  const ext = extensionFromUrl(imgUrl);
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

async function fetchComic(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; downloadUrl: string; filename: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid xkcd url");
  }
  const comicId = match[1];
  const resp = await ctx.http.fetch(`https://xkcd.com/${comicId}/info.0.json`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`xkcd returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<XkcdJson>(resp.text, "xkcd");
  const img = typeof data.img === "string" ? data.img.trim() : "";
  if (!img || img.endsWith("/comics/")) {
    return { found: false };
  }
  const title = data.safe_title || data.title;
  return {
    found: true,
    downloadUrl: img,
    filename: cleanFilename(title, comicId, img),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "xkcd",
    name: "xkcd",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchComic(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchComic(ctx, url);
    if (!result.found) {
      throw new Error("comic not found on xkcd");
    }
    return {
      url: result.downloadUrl,
      filename: result.filename,
    };
  },
});
