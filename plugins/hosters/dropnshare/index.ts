import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?dropnshare\\.me/\\?d=([A-Za-z0-9]{10,})(?:[/?#&].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE =
  />\s*Datei nicht gefunden|>\s*DIE DATEI EXISTIERT LEIDER NICHT MEHR|>\s*Datei gesperrt|Entweder wurde die Datei von unseren Servern entfernt|>\s*Für diese Datei ist eine Take Down-Meldung eingegangen/i;

const BUSY_RE =
  /keinen freien Downloadslots|keine freien Downloadslots|Es steht aktuell kein Server zum Download zur Verfügung|Derzeit haben wir Serverprobleme/i;

interface FilePage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly directUrl?: string;
}

function parsePage(html: string, fid: string): FilePage {
  const text = decodeHtmlEntities(html);
  const rawName =
    /Dateiname\s*<br\s*\/?>\s*<strong[^>]*>([^<]+)<\/strong>/i.exec(text)?.[1] ??
    /\/free\/([^/"']+)/i.exec(text)?.[1];
  const rawSize = /Dateigröße:?\s*<br\s*\/?>\s*(\d+)/i.exec(text)?.[1];
  const rawDirect = /href="(https?:\/\/[^"]+)"[^>]*>\s*DOWNLOAD\s*<\/a>/i.exec(text)?.[1];
  return {
    filename: rawName ? rawName.trim() : fid,
    sizeBytes: rawSize ? Number.parseInt(rawSize, 10) : undefined,
    directUrl: rawDirect,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "dropnshare",
    name: "DropNShare",
    version: "0.1.1",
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
    const pageUrl = `https://dropnshare.me/?d=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropnshare.me returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid dropnshare.me url");
    }
    const fid = match[1];
    const pageUrl = `https://dropnshare.me/?d=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on dropnshare.me");
    }
    if (BUSY_RE.test(resp.text)) {
      throw new Error("dropnshare.me has no free download slot");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropnshare.me returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    if (!meta.directUrl) {
      throw new Error("dropnshare.me download link not found");
    }
    return {
      url: meta.directUrl,
      filename: meta.filename,
      headers: { Referer: resp.finalUrl || pageUrl },
    };
  },
});
