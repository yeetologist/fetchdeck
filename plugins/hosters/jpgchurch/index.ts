import { parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS =
  "(?:goonbox\\.cr|jpg6\\.su|jpg7\\.cr|jpg5\\.su|jpg4\\.su|jpg3\\.su|jpg2\\.su|jpg1\\.su|jpeg\\.pet|jpg\\.pet|jpg\\.fishing|jpg\\.fish|jpg\\.church|putmega\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:img|image|video)/([A-Za-z0-9\\-.%]+)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface JpgChurchApiResponse {
  readonly redirect?: string;
  readonly is_deleted?: boolean;
  readonly image?: {
    readonly deleted_at?: unknown;
    readonly original_url?: string;
    readonly original_filename?: string;
    readonly size_bytes?: number;
  };
}

function extractFidCleaned(url: string): string | undefined {
  const match = URL_RE.exec(url);
  if (!match) {
    return undefined;
  }
  const parts = splitOriginAndPath(url);
  if (parts && /^https?:\/\/(?:www\.)?goonbox\.cr(?:[/?#].*)?$/i.test(parts.origin)) {
    const strict = /\/(?:img|image|video)\/([A-Za-z0-9]+)/i.exec(parts.path)?.[1];
    if (strict) {
      return strict;
    }
  }
  const raw = match[1];
  const segments = raw.split(".");
  return segments.length > 1 ? segments[segments.length - 1] : raw;
}

async function probeImage(ctx: HostContext, url: string) {
  const fid = extractFidCleaned(url);
  if (!fid) {
    return { offline: true as const };
  }

  let resp = await ctx.http.fetch(`https://goonbox.cr/api/images/${fid}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`goonbox.cr API returned HTTP ${resp.status}`);
  }

  let data = parseJsonObject<JpgChurchApiResponse>(resp.text, "goonbox.cr image API");
  if (data.redirect) {
    resp = await ctx.http.fetch(data.redirect);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { offline: true as const };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`goonbox.cr redirect returned HTTP ${resp.status}`);
    }
    data = parseJsonObject<JpgChurchApiResponse>(resp.text, "goonbox.cr image redirect");
  }

  if (data.is_deleted || !data.image || data.image.deleted_at != null) {
    return { offline: true as const };
  }
  if (!data.image.original_url) {
    throw new Error("goonbox.cr API missing original_url");
  }

  return {
    offline: false as const,
    downloadUrl: data.image.original_url,
    filename: data.image.original_filename,
    sizeBytes:
      typeof data.image.size_bytes === "number" && data.image.size_bytes >= 0
        ? data.image.size_bytes
        : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "jpgchurch",
    name: "Goonbox / JPG.church",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeImage(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeImage(ctx, url);
    if (probed.offline) {
      throw new Error("image not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
    };
  },
});
