import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  '^https?://(?:www\\.|i\\d+\\.)?(?:fastpic\\.org|fastpic\\.ru)/(?:(?:full)?view/.*?_?([^<>"/]+)\\.html|big/[^/]+/[^/]+/[^/]+/_?([a-f0-9]{32}\\.[A-Za-z]+[^?#]*))(?:[/?#].*)?$';
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FastPicInfo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function ensureExt(base: string, downloadUrl: string): string {
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

async function fetchFastPic(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: FastPicInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid fastpic url");
  }
  const fid = decodeHtmlEntities(match[1] ?? match[2] ?? "image").trim();

  let resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.finalUrl.includes("/not_found.gif")) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`fastpic returned HTTP ${resp.status}`);
  }

  const contentType = (resp.headers["content-type"] ?? "").toLowerCase();
  if (!contentType.includes("text/html") && /^image\//i.test(contentType)) {
    const directUrl = resp.finalUrl || url;
    return {
      found: true,
      info: {
        downloadUrl: directUrl,
        filename: ensureExt(fid, directUrl),
      },
    };
  }

  const continueMatch = /href\s*=\s*"([^"]+)"[^>]*>\s*Continue to image\s*</i.exec(resp.text);
  if (continueMatch) {
    const nextUrl = resolveRelativeUrl(resp.finalUrl || url, decodeHtmlEntities(continueMatch[1]));
    if (nextUrl) {
      resp = await ctx.http.fetch(nextUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || resp.finalUrl.includes("/not_found.gif")) {
        return { found: false };
      }
    }
  }

  const directMatch =
    /"(https?:\/\/[a-z0-9]+\.[^/"']+\/big\/[^/]+\/[^/]+\/[^/]+\/_?[a-f0-9]{32}\.[A-Za-z]+[^"]*)"/i.exec(
      resp.text,
    );
  const downloadUrl = directMatch ? decodeHtmlEntities(directMatch[1]).trim() : undefined;
  if (!downloadUrl || downloadUrl.includes("/not_found.gif")) {
    return { found: false };
  }

  return {
    found: true,
    info: {
      downloadUrl,
      filename: ensureExt(fid, downloadUrl),
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "fastpic",
    name: "FastPic",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchFastPic(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchFastPic(ctx, url);
    if (!result.found) {
      throw new Error("image not found on fastpic");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
