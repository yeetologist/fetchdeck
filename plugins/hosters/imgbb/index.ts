import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PAGE_PATTERN =
  "^https?://(?:www\\.)?(?:imgbb\\.com|ibb\\.co)/([A-Za-z0-9]+)(?:/.*)?(?:[/?#].*)?$";
const DIRECT_PATTERN = "^https?://i\\.ibb\\.co/([A-Za-z0-9]+)/([^/?#]+)(?:[/?#].*)?$";
const PAGE_RE = new RegExp(PAGE_PATTERN, "i");
const DIRECT_RE = new RegExp(DIRECT_PATTERN, "i");
const RESERVED_PATHS = new Set(["album", "login", "signup", "upload", "tos", "privacy", "about"]);

interface ImgbbInfo {
  readonly downloadUrl: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

function ensureExt(name: string, ext: string | undefined): string {
  if (!ext) {
    return name;
  }
  const normalizedExt = `.${ext.toLowerCase()}`;
  return name.toLowerCase().endsWith(normalizedExt) ? name : `${name}${normalizedExt}`;
}

async function fetchImgbb(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: ImgbbInfo }> {
  const directMatch = DIRECT_RE.exec(url);
  if (directMatch) {
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { found: false };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imgbb returned HTTP ${resp.status}`);
    }
    const len = resp.headers["content-length"];
    const sizeBytes = len ? Number.parseInt(len, 10) : undefined;
    return {
      found: true,
      info: {
        downloadUrl: resp.finalUrl || url,
        filename: decodeURIComponent(directMatch[2]),
        sizeBytes: sizeBytes && Number.isFinite(sizeBytes) ? sizeBytes : undefined,
      },
    };
  }

  const pageMatch = PAGE_RE.exec(url);
  if (!pageMatch) {
    throw new Error("invalid imgbb url");
  }
  const fileId = pageMatch[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imgbb returned HTTP ${resp.status}`);
  }

  const dlAnchor = ctx.html.select(resp.text, "a.btn-download[href], a[download][href]")[0];
  const downloadUrl = dlAnchor?.attrs.href?.trim();
  const rawName = dlAnchor?.attrs.download?.trim();
  const titleAttr = dlAnchor?.attrs.title ?? "";
  const titleMatch = /\d+\s*x\s*\d+\s*-\s*([A-Za-z0-9]+)\s+(\d+[^"]*)/i.exec(titleAttr);
  const ext = titleMatch?.[1];
  const sizeBytes = parseHumanSize(titleMatch?.[2]);

  if (!downloadUrl) {
    if (!resp.text.includes(fileId) || />\s*That page doesn't exist\s*</i.test(resp.text)) {
      return { found: false };
    }
    return { found: false };
  }

  const filename = rawName
    ? ensureExt(decodeHtmlEntities(rawName), ext)
    : `${fileId}.${(ext ?? "jpg").toLowerCase()}`;

  return {
    found: true,
    info: {
      downloadUrl,
      filename,
      sizeBytes,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imgbb",
    name: "ImgBB",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [DIRECT_PATTERN, PAGE_PATTERN],
  },

  canHandle(url: string): boolean {
    if (DIRECT_RE.test(url)) {
      return true;
    }
    const match = PAGE_RE.exec(url);
    return match !== null && !RESERVED_PATHS.has(match[1].toLowerCase());
  },

  async checkOnline(ctx, url) {
    const result = await fetchImgbb(ctx, url);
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
    const result = await fetchImgbb(ctx, url);
    if (!result.found) {
      throw new Error("image not found on imgbb");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
