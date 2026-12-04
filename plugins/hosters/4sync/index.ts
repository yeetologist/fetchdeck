import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?4sync\\.com/(?:file|rar|video|web/directDownload)/[A-Za-z0-9_-]+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE = />\s*4Sync\s*-\s*Page not found<|>The webpage you've requested wasn't found/i;

interface PageMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string): PageMeta | null {
  const filename = /id="fileNameTextSpan"[^>]*>([^<]+)</i.exec(html)?.[1];
  if (!filename || filename.trim().length === 0) {
    return null;
  }
  const sizeRaw = /title="Size:\s*([^"]+)"/i.exec(html)?.[1];
  return {
    filename: decodeHtmlEntities(filename).trim(),
    sizeBytes: parseHumanSize(sizeRaw?.replace(/,/g, "")),
  };
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ html: string } | { offline: true }> {
  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "4langcookie=en" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    return { offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`4sync.com returned HTTP ${resp.status}`);
  }
  if (resp.finalUrl.includes("errorMaxSessions=MAX_IP")) {
    throw new Error("4sync.com reached its session limit, retry later");
  }
  return { html: resp.text };
}

export default defineHosterPlugin({
  manifest: {
    id: "4sync",
    name: "4Sync",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (!URL_RE.test(url)) {
      return { state: "offline" };
    }
    const page = await fetchPage(ctx, url);
    if ("offline" in page) {
      return { state: "offline" };
    }
    const meta = extractMeta(page.html);
    if (!meta) {
      return { state: "online" };
    }
    return {
      state: "online",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid 4sync url");
    }
    const page = await fetchPage(ctx, url);
    if ("offline" in page) {
      throw new Error("file not found on 4sync");
    }
    const direct = /"(https?:\/\/[a-z0-9]+\.4sync\.com\/download\/[^<>"]*)"/i.exec(page.html)?.[1];
    if (!direct) {
      throw new Error("no 4sync download link found");
    }
    const meta = extractMeta(page.html);
    const resolved: {
      url: string;
      headers?: Record<string, string>;
      filename?: string;
    } = {
      url: direct,
    };
    if (meta) {
      resolved.filename = meta.filename;
    }
    return resolved;
  },
});
