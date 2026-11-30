import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "przeklej\\.org|easypaste\\.org";
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOSTS})/file/([A-Za-z0-9]+)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE = />\s*file was removed\s*<|>\s*File does not exist\s*</i;
const PREMIUM_RE = /If you want to download this file on high speed, please send SMS on number/i;

interface FilePage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly downloadUrl?: string;
  readonly premiumOnly: boolean;
}

function parsePage(html: string, fid: string): FilePage {
  const rawName = /"name":\s*"((?:[^"\\]|\\.)*)",/i.exec(html)?.[1];
  const rawSize = /"contentSize":\s*"(\d+)",/i.exec(html)?.[1];
  const rawDirect = /"(\/file\/download\/[^"]+)"/i.exec(html)?.[1];
  const size = rawSize ? Number.parseInt(rawSize, 10) : undefined;
  return {
    filename: rawName ? decodeHtmlEntities(rawName.replace(/\\"/g, '"')).trim() : fid,
    sizeBytes: Number.isFinite(size) && (size ?? 0) > 0 ? size : undefined,
    downloadUrl: rawDirect ? decodeHtmlEntities(rawDirect) : undefined,
    premiumOnly: PREMIUM_RE.test(html),
  };
}

async function loadPage(ctx: HostContext, fid: string) {
  let pageUrl = `https://easypaste.org/file/${fid}?lang=en`;
  let resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const redirect =
    /<script>location\.href="(https?:\/\/(?:www\.)?(?:przeklej|easypaste)\.org\/file\/[^"]+)"/i.exec(
      resp.text,
    )?.[1];
  if (redirect && resp.status >= 200 && resp.status < 300) {
    pageUrl = decodeHtmlEntities(redirect);
    resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
  }
  return { resp, pageUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "easypaste",
    name: "EasyPaste",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fid = match[1];
    const { resp } = await loadPage(ctx, fid);
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`easypaste.org returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid easypaste.org url");
    }
    const fid = match[1];
    const { resp, pageUrl } = await loadPage(ctx, fid);
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on easypaste.org");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`easypaste.org returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    if (!meta.downloadUrl) {
      if (meta.premiumOnly) {
        throw new Error("easypaste.org requires a paid SMS account for this file");
      }
      throw new Error("easypaste.org download link not found");
    }
    const resolved = resolveRelativeUrl(resp.finalUrl || pageUrl, `${meta.downloadUrl}&code=free`);
    if (!resolved) {
      throw new Error("invalid easypaste.org download link");
    }
    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: resp.finalUrl || pageUrl },
    };
  },
});
