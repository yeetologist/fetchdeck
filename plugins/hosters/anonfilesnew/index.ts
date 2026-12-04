import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?anonfilesnew\\.com/([A-Za-z0-9\\-_]+)(?:/([^/#?]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.anonfilesnew.com/v3";

interface ApiInfoResponse {
  readonly status?: boolean;
  readonly data?: {
    readonly file?: {
      readonly metadata?: {
        readonly name?: string;
        readonly size?: {
          readonly bytes?: number | string;
        };
      };
    };
  };
}

function parseUrlParts(url: string): { fid: string; urlFilename?: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fid = match[1];
  let urlFilename: string | undefined;
  if (match[2]) {
    try {
      urlFilename = decodeURIComponent(match[2]).trim() || undefined;
    } catch {
      urlFilename = match[2].trim() || undefined;
    }
  }
  return { fid, urlFilename };
}

function isStaticRouteSlug(fid: string): boolean {
  return fid === fid.toLowerCase() && !/\d/.test(fid);
}

function isOfflineHtml(text: string): boolean {
  return /(?:<title>\s*File Not Found|>\s*Sorry, File does not exist on this server|>\s*Requested file might be deleted)/i.test(
    text,
  );
}

function unescapeJsonString(raw: string): string | undefined {
  try {
    const val = JSON.parse(`"${raw}"`) as unknown;
    return typeof val === "string" && val.trim() ? val.trim() : undefined;
  } catch {
    return raw.trim() || undefined;
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "anonfilesnew",
    name: "AnonFilesNew",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const parsed = parseUrlParts(url);
    return parsed !== null && !isStaticRouteSlug(parsed.fid);
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrlParts(url);
    if (!parsed) {
      throw new Error("invalid anonfilesnew url");
    }
    if (isStaticRouteSlug(parsed.fid)) {
      return { state: "offline" };
    }

    const resp = await ctx.http.fetch(`${API_BASE}/file/${encodeURIComponent(parsed.fid)}/info`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`anonfilesnew api returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<ApiInfoResponse>(resp.text, "anonfilesnew api");
    const meta = data.data?.file?.metadata;
    if (!meta?.name) {
      return { state: "offline" };
    }
    const rawBytes = meta.size?.bytes;
    const sizeBytes =
      typeof rawBytes === "number"
        ? rawBytes
        : typeof rawBytes === "string"
          ? Number.parseInt(rawBytes, 10)
          : Number.NaN;

    return {
      state: "online",
      filename: meta.name.trim() || parsed.urlFilename || parsed.fid,
      sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseUrlParts(url);
    if (!parsed || isStaticRouteSlug(parsed.fid)) {
      throw new Error("invalid anonfilesnew url");
    }

    const pageUrl = `https://anonfilesnew.com/${parsed.fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || isOfflineHtml(resp.text)) {
      throw new Error("file not found on anonfilesnew");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`anonfilesnew returned HTTP ${resp.status}`);
    }

    const htmlDownloadName = /download\s*=\s*"([^"]+)"/i.exec(resp.text)?.[1];
    const jsonFileName = /fileName\\?"\s*:\s*\\?"([^"\\]+(?:\\.[^"\\]*)*)\\?"\s*,/i.exec(
      resp.text,
    )?.[1];
    const filename =
      (htmlDownloadName ? decodeHtmlEntities(htmlDownloadName).trim() : undefined) ??
      (jsonFileName ? unescapeJsonString(jsonFileName) : undefined) ??
      parsed.urlFilename ??
      parsed.fid;

    let dllink =
      /"(https[^"]+)"\s*download\s*=/i.exec(resp.text)?.[1] ??
      /(\/f\/[a-f0-9-]+)/i.exec(resp.text)?.[1];
    if (!dllink) {
      const jsonFileUrl = /fileUrl\\?"\s*:\s*\\?"([^"\\]+(?:\\.[^"\\]*)*)\\?"\s*,/i.exec(
        resp.text,
      )?.[1];
      dllink = jsonFileUrl ? unescapeJsonString(jsonFileUrl) : undefined;
    }

    const resolved = dllink ? resolveRelativeUrl(resp.finalUrl || pageUrl, dllink) : null;
    if (!resolved || !/^https?:\/\//i.test(resolved)) {
      throw new Error("anonfilesnew download link not found");
    }

    return {
      url: resolved,
      filename,
      headers: { Referer: resp.finalUrl || pageUrl },
    };
  },
});
