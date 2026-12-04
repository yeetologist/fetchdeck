import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:postimages\\.org|postimg\\.cc|postlmg\\.cc)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED_PATHS = new Set(["gallery", "login", "signup", "faq", "terms", "privacy", "about"]);

interface PostimageInfo {
  readonly downloadUrl: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

function ensureExt(name: string, ext: string | undefined): string {
  if (!ext) {
    return name;
  }
  const suffix = `.${ext.toLowerCase()}`;
  return name.toLowerCase().endsWith(suffix) ? name : `${name}${suffix}`;
}

async function fetchPostimage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: PostimageInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid postimages url");
  }
  const fileId = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 405 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`postimages returned HTTP ${resp.status}`);
  }

  const dlAnchor = ctx.html.select(resp.text, "a#download[href]")[0];
  const dlLink =
    dlAnchor?.attrs.href?.trim() ?? /"(https?:\/\/[^"<>]+\?dl=1)"/i.exec(resp.text)?.[1];
  const rawName = ctx.html.select(resp.text, ".imagename")[0]?.text.trim();
  const titleAttr = dlAnchor?.attrs.title ?? "";
  const infoMatch = /\d+\s*x\s*\d+\s*-\s*([A-Za-z0-9]+)\s+(\d+(?:\.\d+)?\s*[A-Za-z]+)/i.exec(
    titleAttr,
  );
  const ext = infoMatch?.[1];
  const sizeBytes = parseHumanSize(infoMatch?.[2]);

  if (!dlLink) {
    return { found: false };
  }

  const filename = rawName
    ? ensureExt(decodeHtmlEntities(rawName), ext)
    : `${fileId}.${(ext ?? "jpg").toLowerCase()}`;

  return {
    found: true,
    info: {
      downloadUrl: dlLink,
      filename,
      sizeBytes,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "postimages",
    name: "Postimages",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const match = URL_RE.exec(url);
    return match !== null && !RESERVED_PATHS.has(match[1].toLowerCase());
  },

  async checkOnline(ctx, url) {
    const result = await fetchPostimage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.info.filename,
      sizeBytes: result.info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchPostimage(ctx, url);
    if (!result.found) {
      throw new Error("image not found on postimages");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
