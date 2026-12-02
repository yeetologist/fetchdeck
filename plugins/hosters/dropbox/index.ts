import { headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILE_URL_RE =
  /^https?:\/\/(?:www\.|dl\.)?(?:dropbox\.com|dropboxusercontent\.com)\/(?:s|sh|scl\/fi|sc)\/.+$/i;
const SHORT_URL_RE = /^https?:\/\/(?:www\.)?db\.tt\/[A-Za-z0-9]+(?:[/?#].*)?$/i;

export function canHandleUrl(url: string): boolean {
  return FILE_URL_RE.test(url) || SHORT_URL_RE.test(url);
}

/** `?dl=1` turns any share link into a direct download; `raw=1` and older flags are dropped. */
export function directUrl(url: string): string {
  const [base, query = ""] = url.split("?", 2);
  const params = query
    .split("&")
    .filter((part) => part.length > 0 && !/^(?:dl|raw)=/i.test(part))
    .map((part) => part.replace(/#.*$/, ""));
  params.push("dl=1");
  return `${base}?${params.join("&")}`;
}

function filenameFromDisposition(disposition: string | undefined): string | undefined {
  if (!disposition) {
    return undefined;
  }
  const extended = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (extended) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch {
      // Fall through to the plain form.
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain?.[1]?.trim() || undefined;
}

function filenameFromUrl(url: string): string | undefined {
  const path = url.split("?")[0].split("#")[0];
  const last = path.slice(path.lastIndexOf("/") + 1);
  return last.length > 0 && last.includes(".") ? decodeURIComponent(last) : undefined;
}

/** A one-byte range request reports the real size without pulling the whole file. */
function totalSize(headers: Readonly<Record<string, string>>): number | undefined {
  const range = headerValue(headers, "content-range");
  const total = range ? /\/(\d+)$/.exec(range)?.[1] : undefined;
  const raw = total ?? headerValue(headers, "content-length");
  const size = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  return Number.isFinite(size) && size > 0 ? size : undefined;
}

interface FileInfo {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

/** `null` means offline; password/rate-limit answers throw instead of guessing. */
export async function probe(ctx: HostContext, url: string): Promise<FileInfo | null> {
  const resp = await ctx.http.fetch(directUrl(url), {
    headers: { Range: "bytes=0-0" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const contentType = (headerValue(resp.headers, "content-type") ?? "").toLowerCase();
  const looksLikeFile = !contentType.includes("text/html") && !contentType.includes("json");
  if ((resp.status === 200 || resp.status === 206) && looksLikeFile) {
    return {
      filename:
        filenameFromDisposition(headerValue(resp.headers, "content-disposition")) ??
        filenameFromUrl(resp.finalUrl || url),
      sizeBytes: totalSize(resp.headers),
    };
  }
  const body = resp.text;
  if (resp.status === 400 || resp.status === 404 || resp.status === 410 || resp.status === 460) {
    return null;
  }
  if (resp.status === 429) {
    throw new Error("dropbox temporarily unavailable: too much traffic on this account's links");
  }
  if (resp.status === 509) {
    throw new Error("dropbox temporarily unavailable: bandwidth limit exceeded");
  }
  if (/\/sm\/password|password-form/i.test(body)) {
    // shortcut: password protected links need a password prompt; upgrade when the host API can ask for one.
    throw new Error("file is password protected");
  }
  if (/images\/sharing\/error_|\/images\/precaution|class="not-found"/i.test(body)) {
    return null;
  }
  if (/Link Temporarily Disabled/i.test(body)) {
    throw new Error("dropbox temporarily unavailable: download disabled after too many requests");
  }
  if (resp.status === 401 || resp.status === 403) {
    return null;
  }
  throw new Error(`dropbox returned HTTP ${resp.status}`);
}

export default defineHosterPlugin({
  manifest: {
    id: "dropbox",
    name: "Dropbox",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.|dl\\.)?(?:dropbox\\.com|dropboxusercontent\\.com)/(?:s|sh|scl/fi|sc)/.+$",
      "^https?://(?:www\\.)?db\\.tt/[A-Za-z0-9]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return canHandleUrl(url);
  },

  async checkOnline(ctx, url) {
    const info = await probe(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const info = await probe(ctx, url);
    if (!info) {
      throw new Error("file not found");
    }
    return { url: directUrl(url), filename: info.filename };
  },
});
