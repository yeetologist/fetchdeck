import { BUNKR_DOMAINS_PATTERN, normalizeBunkrHost } from "../../lib/bunkr.ts";
import {
  decodeHtmlEntities,
  encodePathSegments,
  parseHumanSize,
  parseJsonObject,
  splitOriginAndPath,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILE_URL_PATTERN = `^https?://(?:www\\.)?(${BUNKR_DOMAINS_PATTERN})/(f|v|i|d)/([^/#?]+)(?:[?#].*)?$`;
const FILE_URL_RE = new RegExp(FILE_URL_PATTERN, "i");

interface ParsedFileUrl {
  readonly host: string;
  readonly kind: string;
  readonly slug: string;
}

interface SignResponse {
  readonly token?: string;
  readonly ex?: string | number;
}

interface MetaResponse {
  readonly mediafiles?: string;
  readonly path?: string;
  readonly original?: string;
}

interface PageMeta {
  readonly found: boolean;
  readonly finalUrl: string;
  readonly html: string;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function parseFileUrl(url: string): ParsedFileUrl | null {
  const match = FILE_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return {
    host: normalizeBunkrHost(match[1]),
    kind: match[2].toLowerCase(),
    slug: match[3],
  };
}

function parseJsStringLiteral(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "string" && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function extractFilenameAndSize(
  ctx: HostContext,
  html: string,
): { filename?: string; sizeBytes?: number } {
  const debugMatch = /Debug:\s*Original=([^\r\n]+?),\s*Size=(\d+)/.exec(html);
  if (debugMatch && !debugMatch[1].includes("cdn-cgi/l/email-protection")) {
    const filename = decodeHtmlEntities(debugMatch[1]).trim();
    const size = Number.parseInt(debugMatch[2], 10);
    return {
      filename: filename.length > 0 ? filename : undefined,
      sizeBytes: Number.isFinite(size) && size >= 0 ? size : undefined,
    };
  }

  let filename = ctx.html.select(html, "h1")[0]?.text.trim();
  if (!filename) {
    const title = ctx.html.select(html, "title")[0]?.text.trim();
    if (title) {
      filename = title.replace(/\s*\|\s*Bunkr.*$/i, "").trim();
    }
  }

  let sizeBytes: number | undefined;
  const sizeMatch = /Download\s+([0-9.,]+\s*[KMGT]?i?B)\b/i.exec(html);
  if (sizeMatch) {
    sizeBytes = parseHumanSize(sizeMatch[1]);
  }

  return {
    filename: filename && filename.length > 0 ? filename : undefined,
    sizeBytes,
  };
}

async function fetchFilePage(ctx: HostContext, parsed: ParsedFileUrl): Promise<PageMeta> {
  const targetUrl = `https://${parsed.host}/${parsed.kind}/${parsed.slug}`;
  const resp = await ctx.http.fetch(targetUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || /<title>\s*404\b/i.test(resp.text)) {
    return { found: false, finalUrl: resp.finalUrl, html: resp.text };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bunkr returned HTTP ${resp.status}`);
  }
  const { filename, sizeBytes } = extractFilenameAndSize(ctx, resp.text);
  return {
    found: true,
    finalUrl: resp.finalUrl,
    html: resp.text,
    filename,
    sizeBytes,
  };
}

async function signMediaUrl(
  ctx: HostContext,
  signUrl: string,
  origin: string,
  path: string,
  filename: string | undefined,
): Promise<string> {
  const signResp = await ctx.http.fetch(`${signUrl}?path=${encodeURIComponent(path)}`, {
    headers: { Accept: "*/*" },
  });
  if (isChallenge(signResp)) {
    throw blockedError();
  }
  if (signResp.status < 200 || signResp.status >= 300) {
    throw new Error(`bunkr sign API returned HTTP ${signResp.status}`);
  }
  const signed = parseJsonObject<SignResponse>(signResp.text, "bunkr sign API");
  if (!signed.token || signed.ex === undefined || signed.ex === null) {
    throw new Error("bunkr sign API returned incomplete token");
  }

  const encodedPath = encodePathSegments(path);
  let url = `${origin}${encodedPath}?token=${encodeURIComponent(signed.token)}`;
  if (filename) {
    url += `&n=${encodeURIComponent(filename)}`;
  }
  url += `&ex=${encodeURIComponent(String(signed.ex))}`;
  return url;
}

async function resolveViaDownloadPage(
  ctx: HostContext,
  dlPageUrl: string,
  fallbackName: string | undefined,
): Promise<{ url: string; filename?: string; referer: string }> {
  const dlResp = await ctx.http.fetch(dlPageUrl);
  if (isChallenge(dlResp)) {
    throw blockedError();
  }
  if (dlResp.status === 404) {
    throw new Error("file not found");
  }
  if (dlResp.status < 200 || dlResp.status >= 300) {
    throw new Error(`bunkr download page returned HTTP ${dlResp.status}`);
  }

  const dlParts = splitOriginAndPath(dlResp.finalUrl);
  if (!dlParts) {
    throw new Error("invalid bunkr download page url");
  }

  const idMatch = /data-id="(\d+)"/i.exec(dlResp.text) ?? /\/file\/(\d+)/i.exec(dlResp.finalUrl);
  const signMatch = /(?:var|const)\s+SIGN_SERVICE_URL\s*=\s*['"](https?:[^'"]+)['"]/i.exec(
    dlResp.text,
  );
  if (!idMatch || !signMatch) {
    throw new Error("bunkr download page missing signing metadata");
  }

  const metaResp = await ctx.http.fetch(`${dlParts.origin}/api/_001_v2`, {
    method: "POST",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/json",
      Referer: dlResp.finalUrl,
    },
    body: JSON.stringify({ id: idMatch[1] }),
  });
  if (isChallenge(metaResp)) {
    throw blockedError();
  }
  if (metaResp.status < 200 || metaResp.status >= 300) {
    throw new Error(`bunkr metadata API returned HTTP ${metaResp.status}`);
  }
  const meta = parseJsonObject<MetaResponse>(metaResp.text, "bunkr metadata API");
  if (!meta.mediafiles || !meta.path) {
    throw new Error("bunkr metadata API missing media path");
  }

  const origin = meta.mediafiles.replace(/\/+$/, "");
  const path = meta.path.startsWith("/") ? meta.path : `/${meta.path}`;
  const filename =
    (typeof meta.original === "string" && meta.original.trim().length > 0
      ? meta.original.trim()
      : undefined) ?? fallbackName;

  const signedUrl = await signMediaUrl(ctx, signMatch[1], origin, path, filename);
  return { url: signedUrl, filename, referer: dlResp.finalUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "bunkr",
    name: "Bunkr",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [FILE_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseFileUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseFileUrl(url);
    if (!parsed) {
      throw new Error("invalid bunkr file url");
    }
    const page = await fetchFilePage(ctx, parsed);
    if (!page.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: page.filename,
      sizeBytes: page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseFileUrl(url);
    if (!parsed) {
      throw new Error("invalid bunkr file url");
    }
    const page = await fetchFilePage(ctx, parsed);
    if (!page.found) {
      throw new Error("file not found");
    }
    if (/>\s*Server under maintenance\s*</i.test(page.html)) {
      throw new Error("bunkr server under maintenance");
    }
    const disabled = ctx.html.select(page.html, ".down_disabled")[0]?.text.trim();
    if (disabled) {
      throw new Error(disabled);
    }

    // Fast path: media pages embed `jsCDN` + `signUrl` directly.
    const jsCdnMatch = /var\s+jsCDN\s*=\s*("https?:[^"]+")/.exec(page.html);
    const signUrlMatch = /var\s+signUrl\s*=\s*("https?:[^"]+")/.exec(page.html);
    if (jsCdnMatch && signUrlMatch) {
      const jsCdn = parseJsStringLiteral(jsCdnMatch[1]);
      const signUrl = parseJsStringLiteral(signUrlMatch[1]);
      const parts = jsCdn ? splitOriginAndPath(jsCdn) : null;
      if (parts && signUrl) {
        const signedUrl = await signMediaUrl(ctx, signUrl, parts.origin, parts.path, page.filename);
        return {
          url: signedUrl,
          filename: page.filename,
          headers: { Referer: page.finalUrl },
        };
      }
    }

    // General path: follow the `dl.*` / `get.*` file download page.
    const dlLink = /(https?:\/\/(?:dl|get)\.[^/"'\s]+\/file\/\d+)/i.exec(page.html);
    if (dlLink) {
      const resolved = await resolveViaDownloadPage(ctx, dlLink[1], page.filename);
      return {
        url: resolved.url,
        filename: resolved.filename,
        headers: { Referer: resolved.referer },
      };
    }

    // Fallback: direct `<source>` on the page.
    const sourceUrl = ctx.html.select(page.html, "video source[src]")[0]?.attrs.src;
    if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
      return {
        url: sourceUrl,
        filename: page.filename,
        headers: { Referer: page.finalUrl },
      };
    }

    throw new Error("bunkr download url not found");
  },
});
