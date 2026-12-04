import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const PATTERNS = [
  "^https?://(?:www\\.)?imagenetz\\.de/download/[a-f0-9]{32}\\.html(?:[/?#].*)?$",
  "^https?://(?:www\\.)?imagenetz\\.de/vor-download\\.php\\?shortkey=[A-Za-z0-9]+(?:[/?#&].*)?$",
  "^https?://(?:www\\.)?imagenetz\\.de/[A-Za-z0-9]+(?:[/?#].*)?$",
];
const URL_RE =
  /^https?:\/\/(?:www\.)?imagenetz\.de\/(?:download\/[a-f0-9]{32}\.html|vor-download\.php\?shortkey=[A-Za-z0-9]+|(?!filesgroup\/)[A-Za-z0-9]+)(?:[/?#&].*)?$/i;
const MAX_WAIT_SECS = 600;
const OFFLINE_RE = /Diese Datei existiert nicht mehr/i;
const NAME_RES = [
  /class='dfname'>([^<>"]+)</i,
  /data-title="([^<>"]+)"/i,
  /<div class="ig-file-name">([^<]+)<\/div>/i,
];
const SIZE_RES = [
  /<small>(\d+(?:[.,]\d+)?\s*MB)<\/small>/i,
  /<div class="ig-file-meta">\s*(\d+(?:[.,]\d+)?\s*[A-Za-z]+)/i,
];
const GATE_RE = /class="ig-gate-btn" href="([^"]+)"/i;
const DIRECT_RE = /(\/files[^<>"']+)/i;
const WAIT_RE = /d='dlCD'><span>(\d+)</i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function parseFileInfo(html: string): PageMeta {
  const rawName = NAME_RES.map((re) => re.exec(html)?.[1]).find(Boolean);
  const rawSize = SIZE_RES.map((re) => re.exec(html)?.[1]).find(Boolean);
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() || undefined : undefined,
    sizeBytes: parseHumanSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "imagenetz",
    name: "ImageNetz",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: PATTERNS,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imagenetz returned HTTP ${resp.status}`);
    }
    const meta = parseFileInfo(resp.text);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on imagenetz");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imagenetz returned HTTP ${resp.status}`);
    }
    const meta = parseFileInfo(resp.text);
    let pageUrl = resp.finalUrl || url;
    let html = resp.text;

    const gate = GATE_RE.exec(html)?.[1];
    if (gate) {
      const gateUrl = resolveRelativeUrl(pageUrl, decodeHtmlEntities(gate));
      if (!gateUrl) {
        throw new Error("invalid imagenetz gate link");
      }
      const gateResp = await ctx.http.fetch(gateUrl, { headers: { Referer: pageUrl } });
      if (isChallenge(gateResp)) {
        throw blockedError();
      }
      if (gateResp.status < 200 || gateResp.status >= 300) {
        throw new Error(`imagenetz gate returned HTTP ${gateResp.status}`);
      }
      pageUrl = gateResp.finalUrl || gateUrl;
      html = gateResp.text;
    }

    if (/pwd-protected/i.test(html)) {
      throw new Error("imagenetz file is password protected");
    }
    const directPath = DIRECT_RE.exec(html)?.[1];
    if (!directPath) {
      throw new Error("imagenetz download link not found");
    }
    const waitSecs = Number(WAIT_RE.exec(html)?.[1] ?? 3);
    if (Number.isFinite(waitSecs) && waitSecs > MAX_WAIT_SECS) {
      throw new Error("imagenetz wait time too long");
    }
    if (Number.isFinite(waitSecs) && waitSecs > 0) {
      await ctx.wait(waitSecs);
    }
    const direct = resolveRelativeUrl(pageUrl, decodeHtmlEntities(directPath));
    if (!direct) {
      throw new Error("invalid imagenetz download link");
    }
    return {
      url: direct,
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
