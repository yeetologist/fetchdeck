import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:simfileshare\\.net|simfil\\.es)/(?:download/)?(\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function headerValue(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v.trim().length > 0) {
      return v.trim();
    }
  }
  return undefined;
}

function filenameFromDisposition(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  const utf8 = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header)?.[1];
  if (utf8) {
    try {
      return decodeURIComponent(utf8).trim();
    } catch {
      return utf8.trim();
    }
  }
  const plain = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(header)?.[1];
  return plain ? decodeHtmlEntities(plain).trim() : undefined;
}

interface SimFileInfo {
  readonly downloadUrl: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

async function fetchSimFile(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: SimFileInfo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status === 503) {
    throw new Error("simfileshare temporarily unavailable (HTTP 503)");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`simfileshare returned HTTP ${resp.status}`);
  }

  const contentType = headerValue(resp.headers, "content-type") ?? "";
  const disposition = headerValue(resp.headers, "content-disposition");
  const finalUrl = resp.finalUrl || url;

  if (disposition || (contentType.length > 0 && !/text\/html/i.test(contentType))) {
    const rawLen = headerValue(resp.headers, "content-length");
    const parsedLen = rawLen && /^\d+$/.test(rawLen) ? Number.parseInt(rawLen, 10) : undefined;
    return {
      found: true,
      info: {
        downloadUrl: finalUrl,
        filename: filenameFromDisposition(disposition) ?? fid,
        sizeBytes: parsedLen,
      },
    };
  }

  if (/couldn't find that file/i.test(resp.text)) {
    return { found: false };
  }
  const heading = /<h3[^>]*>\s*(.*?)\s*\(([^()]+)\)\s*<\/h3>/i.exec(resp.text);
  if (!heading) {
    throw new Error("simfileshare file info not found");
  }
  return {
    found: true,
    info: {
      downloadUrl: finalUrl,
      filename: decodeHtmlEntities(heading[1]).trim() || fid,
      sizeBytes: parseHumanSize(decodeHtmlEntities(heading[2])),
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "simfileshare",
    name: "SimFileShare",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchSimFile(ctx, url);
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
    const result = await fetchSimFile(ctx, url);
    if (!result.found) {
      throw new Error("file not found on simfileshare");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
