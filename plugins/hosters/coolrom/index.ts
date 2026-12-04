import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?coolrom\\.com(?:\\.au)?/roms/[^/]+/(\\d+)/([^/?#]+)\\.php(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchRomPage(
  ctx: HostContext,
  url: string,
  fallbackSlug: string,
): Promise<{ found: false } | { found: true; filename: string; sizeBytes?: number }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.finalUrl.includes("removed.php")) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`coolrom returned HTTP ${resp.status}`);
  }

  const nameMatch = /<b>\s*(?:File\s*Name|Dateiname)\s*:\s*<\/b>\s*([^<>"]+)<br/i.exec(resp.text);
  const sizeMatch = /<b>\s*(?:File\s*Size|Dateigröße)\s*:\s*<\/b>\s*([^<]+)</i.exec(resp.text);
  const filename = nameMatch ? decodeHtmlEntities(nameMatch[1]).trim() : `${fallbackSlug}.7z`;
  return {
    found: true,
    filename,
    sizeBytes: parseHumanSize(sizeMatch?.[1]),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "coolrom",
    name: "CoolROM",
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
    const result = await fetchRomPage(ctx, url, match[2]);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.filename,
      sizeBytes: result.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid coolrom url");
    }
    const romId = match[1];
    const result = await fetchRomPage(ctx, url, match[2]);
    if (!result.found) {
      throw new Error("rom not found on coolrom");
    }

    const dlResp = await ctx.http.fetch(`https://coolrom.com/dlpop.php?id=${romId}`, {
      headers: { Referer: url },
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`coolrom dlpop returned HTTP ${dlResp.status}`);
    }
    const dlMatch = /(https?:\/\/[^/"']+\/dli?\/\d+\/[^<>"']+)/i.exec(dlResp.text);
    if (!dlMatch) {
      throw new Error("coolrom download url not found");
    }
    return {
      url: decodeHtmlEntities(dlMatch[1]),
      filename: result.filename,
    };
  },
});
