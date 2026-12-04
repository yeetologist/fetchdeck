import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?cloudfam\\.io/([a-z0-9]{8,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const REDIRECT_RE = /["'](\/redirection\d*\.php\?slug=[^"']+)["']/i;

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ html: string } | { offline: true }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*The file you are looking for does not exist/i.test(resp.text)
  ) {
    return { offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`cloudfam.io returned HTTP ${resp.status}`);
  }
  return { html: resp.text };
}

function extractMeta(html: string): { filename?: string; sizeBytes?: number } {
  const filename = /title="([^"]+)/i.exec(html)?.[1];
  const sizeRaw =
    /File size\s*<\/p>\s*<p[^>]*>([^<]+)<\/p>/i.exec(html)?.[1] ??
    /data-lucide="hard-drive"[^>]*><\/i>([^<]+)<\/span>/i.exec(html)?.[1];
  return {
    filename: filename ? decodeHtmlEntities(filename).trim() : undefined,
    sizeBytes: parseHumanSize(sizeRaw),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "cloudfam",
    name: "CloudFam",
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
    const page = await fetchPage(ctx, url);
    if ("offline" in page) {
      return { state: "offline" };
    }
    const meta = extractMeta(page.html);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid cloudfam url");
    }
    const fid = match[1];
    const page = await fetchPage(ctx, url);
    if ("offline" in page) {
      throw new Error("file not found on cloudfam");
    }
    let html = page.html;
    let next = REDIRECT_RE.exec(html)?.[1];
    if (!next) {
      throw new Error("no cloudfam redirect step found");
    }
    for (let step = 0; step < 5 && next; step++) {
      const hop = await fetchPage(ctx, `https://cloudfam.io${decodeHtmlEntities(next)}`);
      if ("offline" in hop) {
        throw new Error("cloudfam redirect chain ended offline");
      }
      html = hop.html;
      next = REDIRECT_RE.exec(html)?.[1];
    }
    const step2 = /"(\/[a-z0-9]+\?step=2[^"]*)"/i.exec(html)?.[1];
    if (step2) {
      const hop = await fetchPage(ctx, `https://cloudfam.io${step2}`);
      if ("offline" in hop) {
        throw new Error("cloudfam step page ended offline");
      }
      html = hop.html;
    }
    const meta = extractMeta(html);
    const resolved: { url: string; filename?: string } = {
      url: `https://cloudfam.io/download_handler.php?slug=${fid}`,
    };
    if (meta.filename) {
      resolved.filename = meta.filename;
    }
    return resolved;
  },
});
