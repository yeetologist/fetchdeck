import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const DOWNLOAD_PATTERN =
  "^https?://(?:www\\.)?emuparadise\\.me/([^/?#]+)/([^/?#]+)/(\\d+)-download(?:-(\\d+))?(?:[/?#].*)?$";
const GID_PATTERN =
  "^https?://(?:www\\.)?emuparadise\\.me/roms/roms\\.php\\?gid=(\\d+)(?:&.*)?(?:[/?#].*)?$";
const DOWNLOAD_RE = new RegExp(DOWNLOAD_PATTERN, "i");
const GID_RE = new RegExp(GID_PATTERN, "i");

function parseEmuSize(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = decodeHtmlEntities(raw).trim();
  const normalized = /[KMG]$/i.test(trimmed) ? `${trimmed}B` : trimmed;
  return parseHumanSize(normalized);
}

interface EmuPage {
  readonly romId: string;
  readonly finalUrl: string;
  readonly html: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

async function fetchEmuPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: EmuPage }> {
  const dlMatch = DOWNLOAD_RE.exec(url);
  const gidMatch = dlMatch ? null : GID_RE.exec(url);
  if (!dlMatch && !gidMatch) {
    return { found: false };
  }

  const romId = dlMatch ? dlMatch[3] : (gidMatch?.[1] ?? "");
  const slug = dlMatch ? dlMatch[2].replace(/_/g, " ").trim() : undefined;
  const targetUrl = dlMatch
    ? url.replace(/^http:\/\//i, "https://")
    : `https://www.emuparadise.me/roms/roms.php?gid=${romId}`;

  const resp = await ctx.http.fetch(targetUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*Unforunately this file has been removed/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`emuparadise returned HTTP ${resp.status}`);
  }

  const finalUrl = resp.finalUrl || targetUrl;
  let rawName: string | undefined;
  let rawSize: string | undefined;

  const dlInfo =
    />\s*Download\s*(.*?)<\/a><font[^>]+>\s*-\s*File Size:\s*(\d+(?:\.\d+)?[KMG]B?)<\/font>/i.exec(
      resp.text,
    );
  if (dlInfo) {
    rawName = dlInfo[1];
    rawSize = dlInfo[2];
  } else {
    rawName = /Download:\s*<a[^>]*>([^<]+)<\/a>/i.exec(resp.text)?.[1];
    rawSize =
      />Size:\s*(\d+[^<]+)</i.exec(resp.text)?.[1] ??
      /title=["']Download[^"']*\((\d+(?:\.\d+)?[KMG]B?)\)/i.exec(resp.text)?.[1];
  }

  const baseName = rawName ? decodeHtmlEntities(rawName).trim() : (slug ?? romId);
  const filename = /\.[a-z0-9]{2,5}$/i.test(baseName) ? baseName : `${baseName}.zip`;

  return {
    found: true,
    page: {
      romId,
      finalUrl,
      html: resp.text,
      filename,
      sizeBytes: parseEmuSize(rawSize),
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "emuparadise",
    name: "EmuParadise",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [DOWNLOAD_PATTERN, GID_PATTERN],
  },

  canHandle(url: string): boolean {
    return DOWNLOAD_RE.test(url) || GID_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchEmuPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.page.filename,
      sizeBytes: result.page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchEmuPage(ctx, url);
    if (!result.found) {
      throw new Error("rom not found on emuparadise");
    }

    let rawLink =
      />\s*Download:?\s*<a[^>]+href=["'](\/[^"']+)["']/i.exec(result.page.html)?.[1] ??
      /["'](\/roms\/get-download\.php[^"']+)["']/i.exec(result.page.html)?.[1];
    if (!rawLink && />\s*This game is unavailable/i.test(result.page.html)) {
      rawLink = `/roms/get-download.php?gid=${encodeURIComponent(result.page.romId)}&test=true`;
    }
    if (!rawLink) {
      throw new Error("emuparadise download url not found");
    }

    const downloadUrl = resolveRelativeUrl(result.page.finalUrl, decodeHtmlEntities(rawLink));
    if (!downloadUrl) {
      throw new Error("invalid emuparadise download url");
    }
    return {
      url: downloadUrl,
      filename: result.page.filename,
      headers: { Referer: result.page.finalUrl },
    };
  },
});
