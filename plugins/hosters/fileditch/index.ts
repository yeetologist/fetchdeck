import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const FILEDITCH_HOSTS =
  "(?:www\\.)?(?:(?:new\\.)?fileditch\\.(?:com|me)|(?:its)?fileditchfiles\\.(?:st|me)|fileditchvids\\.st|theditch\\.st|embedditch\\.st|lumitakesomega3daily\\.xyz)";

const DIRECT_URL_PATTERN = `^https?://${FILEDITCH_HOSTS}/([^/]+)/([A-Fa-f0-9]+)/([^/?#]+)(?:[/?#].*)?$`;
const SHARE_URL_PATTERN = `^https?://${FILEDITCH_HOSTS}/file\\.php\\?(?:[^#]*&)?f=(?:/|%2[Ff])?([A-Za-z0-9]{3,})(?:/|%2[Ff])([^&#]+)(?:[&#].*)?(?:[/?#].*)?$`;
const SHORT_URL_PATTERN = `^https?://${FILEDITCH_HOSTS}/([A-Za-z0-9]{8})(?:[/?#].*)?$`;

const DIRECT_URL_RE = new RegExp(DIRECT_URL_PATTERN, "i");
const SHARE_URL_RE = new RegExp(SHARE_URL_PATTERN, "i");
const SHORT_URL_RE = new RegExp(SHORT_URL_PATTERN, "i");

interface ParsedUrl {
  readonly kind: "direct" | "share" | "short";
  readonly filename?: string;
}

function decodeFilename(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded : undefined;
  } catch {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
}

function parseFileditchUrl(url: string): ParsedUrl | null {
  const share = SHARE_URL_RE.exec(url);
  if (share) {
    return { kind: "share", filename: decodeFilename(share[2]) };
  }
  const direct = DIRECT_URL_RE.exec(url);
  if (direct) {
    return { kind: "direct", filename: decodeFilename(direct[3]) };
  }
  if (SHORT_URL_RE.test(url)) {
    return { kind: "short" };
  }
  return null;
}

function headerValue(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return undefined;
}

function isHtmlResponse(headers: Readonly<Record<string, string>>): boolean {
  const ct = headerValue(headers, "content-type")?.toLowerCase() ?? "";
  return ct.includes("text/html") || ct.includes("application/xhtml");
}

function parseContentLength(headers: Readonly<Record<string, string>>): number | undefined {
  const raw = headerValue(headers, "content-length")?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function isFileditchChallenge(resp: HttpResponse): boolean {
  if (isChallenge(resp)) {
    return true;
  }
  return (
    resp.text.includes("verifying-overlay") ||
    resp.text.includes("Verifying your browser") ||
    resp.text.includes("WebAssembly (WASM)") ||
    /name\s*=\s*["']pow_challenge["']/i.test(resp.text)
  );
}

function isOfflineHtml(html: string): boolean {
  return (
    /<h2>\s*File unreachable\s*<\/h2>/i.test(html) ||
    />\s*This file has probably been removed/i.test(html) ||
    /<title>\s*404\b/i.test(html)
  );
}

function extractPageFilename(ctx: HostContext, html: string): string | undefined {
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  if (ogTitle) {
    return ogTitle;
  }
  const title = ctx.html.select(html, "title")[0]?.text.trim();
  return title || undefined;
}

function extractDownloadUrl(ctx: HostContext, html: string, baseUrl: string): string | null {
  const arrayMatch = /\bvar\s+u\s*=\s*\[([^\]]+)\]\s*\.join\(\s*["']{2}\s*\)/.exec(html);
  if (arrayMatch) {
    const parts: string[] = [];
    const literalRe = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g;
    for (let m = literalRe.exec(arrayMatch[1]); m !== null; m = literalRe.exec(arrayMatch[1])) {
      parts.push((m[1] ?? m[2] ?? "").replace(/\\\//g, "/").replace(/\\(["'])/g, "$1"));
    }
    const joined = parts.join("").trim();
    if (joined.length > 0) {
      return resolveRelativeUrl(baseUrl, decodeHtmlEntities(joined));
    }
  }

  const raw =
    ctx.html.select(html, "a[download][href]")[0]?.attrs.href ??
    ctx.html.select(html, "source[src]")[0]?.attrs.src ??
    ctx.html.select(html, "video[src]")[0]?.attrs.src;
  if (!raw) {
    return null;
  }
  return resolveRelativeUrl(baseUrl, decodeHtmlEntities(raw.trim()));
}

async function fetchDirectHead(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url, {
    method: "HEAD",
    headers: { "User-Agent": BROWSER_UA },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

async function fetchFilePage(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url, {
    headers: { "User-Agent": BROWSER_UA },
  });
  if (isFileditchChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "fileditch",
    name: "FileDitch",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [DIRECT_URL_PATTERN, SHARE_URL_PATTERN, SHORT_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseFileditchUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseFileditchUrl(url);
    if (!parsed) {
      throw new Error("invalid fileditch url");
    }

    if (parsed.kind === "direct") {
      const head = await fetchDirectHead(ctx, url);
      if (head.status === 404) {
        return { state: "offline" };
      }
      if (head.status >= 200 && head.status < 300 && !isHtmlResponse(head.headers)) {
        return {
          state: "online",
          filename: parsed.filename,
          sizeBytes: parseContentLength(head.headers),
        };
      }
    }

    const resp = await fetchFilePage(ctx, url);
    if (resp.status === 404) {
      return { state: "offline" };
    }
    if (resp.status >= 200 && resp.status < 300 && !isHtmlResponse(resp.headers)) {
      return {
        state: "online",
        filename: parsed.filename,
        sizeBytes: parseContentLength(resp.headers),
      };
    }
    if (isOfflineHtml(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`fileditch returned HTTP ${resp.status}`);
    }

    const sizeText = ctx.html.select(resp.text, "span.size")[0]?.text;
    return {
      state: "online",
      filename: parsed.filename ?? extractPageFilename(ctx, resp.text),
      sizeBytes: parseHumanSize(sizeText),
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseFileditchUrl(url);
    if (!parsed) {
      throw new Error("invalid fileditch url");
    }

    if (parsed.kind === "direct") {
      const head = await fetchDirectHead(ctx, url);
      if (head.status === 404) {
        throw new Error("file not found");
      }
      if (head.status >= 200 && head.status < 300 && !isHtmlResponse(head.headers)) {
        return {
          url: head.finalUrl,
          filename: parsed.filename,
        };
      }
    }

    const resp = await fetchFilePage(ctx, url);
    if (resp.status === 404 || (isHtmlResponse(resp.headers) && isOfflineHtml(resp.text))) {
      throw new Error("file not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`fileditch returned HTTP ${resp.status}`);
    }
    if (!isHtmlResponse(resp.headers)) {
      return {
        url: resp.finalUrl,
        filename: parsed.filename,
      };
    }

    const downloadUrl = extractDownloadUrl(ctx, resp.text, resp.finalUrl);
    if (!downloadUrl) {
      throw new Error("fileditch download link not found");
    }

    return {
      url: downloadUrl,
      filename: parsed.filename ?? extractPageFilename(ctx, resp.text),
      headers: { Referer: resp.finalUrl },
    };
  },
});
