import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?pimpandhost\\.com/(?:image/(\\d+)(?:-[a-z]+\\.html)?|image/show/id/(\\d+)|index\\.php/image/(\\d+)-[a-z]+\\.html)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractImageId(url: string): string | null {
  const match = URL_RE.exec(url);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

function ensureExt(name: string, dlUrl: string | null): string {
  const extMatch = dlUrl ? /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(dlUrl) : null;
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}${ext}`;
}

async function fetchImagePage(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | {
      readonly found: true;
      readonly filename: string;
      readonly sizeBytes?: number;
      readonly downloadUrl: string | null;
      readonly passwordProtected: boolean;
      readonly finalUrl: string;
    }
> {
  const fid = extractImageId(url);
  if (!fid) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || />\s*Image not found/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pimpandhost returned HTTP ${resp.status}`);
  }

  const finalUrl = resp.finalUrl || url;
  const rawSrc =
    /data-src="([^"]+)"/i.exec(resp.text)?.[1] ??
    /<img[^>]*class="normal"[^>]*src="((?:https?:)?\/\/[^<>"]+)"/i.exec(resp.text)?.[1];
  const downloadUrl = rawSrc ? resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawSrc)) : null;

  const rawName = /data-filename="([^"]+)"/i.exec(resp.text)?.[1];
  const baseName = rawName ? decodeHtmlEntities(rawName).trim() : fid;
  const filename = ensureExt(baseName || fid, downloadUrl);
  const rawSize = /&gt;Size:\s*([^&]+)&/i.exec(resp.text)?.[1];
  const passwordProtected = /<h4>\s*Album\s*'.*?'\s*is protected with password\s*<\/h4>/i.test(
    resp.text,
  );

  return {
    found: true,
    filename,
    sizeBytes: parseHumanSize(rawSize),
    downloadUrl,
    passwordProtected,
    finalUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pimpandhost",
    name: "PimpAndHost",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchImagePage(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchImagePage(ctx, url);
    if (!info.found) {
      throw new Error("image not found on pimpandhost");
    }
    if (info.passwordProtected) {
      throw new Error("pimpandhost album is password protected");
    }
    if (!info.downloadUrl) {
      throw new Error("pimpandhost image url not found");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
      headers: { Referer: info.finalUrl },
    };
  },
});
