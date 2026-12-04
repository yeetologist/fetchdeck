import { headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?(?:modthesims\\.info|modthesims\\.com|modthesims2\\.info|modthesims2\\.com)/getfile\\.php\\?file=(\\d+)(?:&.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function parseDispositionFilename(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  const star = /filename\*=(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim().replace(/^["']|["']$/g, ""));
    } catch {
      return star.trim();
    }
  }
  const plain = /filename=["']?([^"';\r\n]+)["']?/i.exec(header)?.[1];
  return plain?.trim();
}

function filenameFromUrl(rawUrl: string): string | undefined {
  const clean = rawUrl.split(/[?#]/)[0];
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  if (!base || base.toLowerCase() === "getfile.php") {
    return undefined;
  }
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
}

async function probeFile(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const normalizedUrl = url.replace(/^(https?:\/\/)[^/]+/i, "$1modthesims.info");
  const head = await ctx.http.fetch(normalizedUrl, { method: "HEAD" });
  if (isChallenge(head)) {
    throw blockedError();
  }
  if (head.status === 404 || head.status === 410) {
    return { offline: true as const };
  }
  const ct = (headerValue(head.headers, "content-type") ?? "").toLowerCase();
  const disp = headerValue(head.headers, "content-disposition");
  if (head.status < 200 || head.status >= 300 || (!disp && ct.includes("text/html"))) {
    return { offline: true as const };
  }

  const filename =
    parseDispositionFilename(disp) ??
    filenameFromUrl(head.finalUrl) ??
    `modthesims_${match[1]}.zip`;
  const rawSize = headerValue(head.headers, "content-length");
  const parsedSize = rawSize ? Number.parseInt(rawSize, 10) : Number.NaN;
  const sizeBytes = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : undefined;

  return {
    offline: false as const,
    downloadUrl: head.finalUrl || normalizedUrl,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "modthesims",
    name: "Mod The Sims",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeFile(ctx, url);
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
    const probed = await probeFile(ctx, url);
    if (probed.offline) {
      throw new Error("modthesims file not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
    };
  },
});
