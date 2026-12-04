import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILE_NUMERIC_PATTERN =
  "^https?://(?:www\\.)?chip\\.(?:de|eu|asia)/downloads/[A-Za-z0-9_-]+_(\\d+)\\.html(?:[/?#].*)?$";
const FILE_UUID_PATTERN =
  "^https?://(?:www\\.)?chip\\.(?:de|eu|asia)/download/[a-z0-9-]+/[A-Za-z0-9_-]+_([a-f0-9-]+)\\.html(?:[/?#].*)?$";
const FILE_NUMERIC_RE = new RegExp(FILE_NUMERIC_PATTERN, "i");
const FILE_UUID_RE = new RegExp(FILE_UUID_PATTERN, "i");

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Ascii(input: string): string | null {
  const clean = input.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === "=") {
      break;
    }
    const idx = B64_ALPHABET.indexOf(ch);
    if (idx === -1) {
      return null;
    }
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  let out = "";
  for (const byte of bytes) {
    out += String.fromCharCode(byte);
  }
  return out;
}

function findDecodedChipUrls(html: string): string[] {
  const unescaped = html.replace(/\\+\//g, "/");
  const seen = new Set<string>();
  const results: string[] = [];
  const re = /aHR0[A-Za-z0-9+/=_-]{40,}/g;
  for (let m = re.exec(unescaped); m !== null; m = re.exec(unescaped)) {
    const candidate = m[0];
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    const decoded = decodeBase64Ascii(candidate);
    if (decoded?.includes("intern%2Fdl")) {
      try {
        results.push(decodeURIComponent(decoded));
      } catch {
        results.push(decoded);
      }
    }
  }
  return results;
}

interface PageContextInfo {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractPageContextInfo(html: string): PageContextInfo {
  const scriptMatch = /<script[^>]+id=["']vike_pageContext["'][^>]*>([\s\S]*?)<\/script>/i.exec(
    html,
  );
  if (!scriptMatch) {
    return {};
  }
  try {
    const ctxObj = parseJsonObject<{ islandsCompressed?: string }>(
      scriptMatch[1],
      "chip pageContext",
    );
    if (typeof ctxObj.islandsCompressed !== "string") {
      return {};
    }
    const arr: unknown = JSON.parse(ctxObj.islandsCompressed);
    if (!Array.isArray(arr)) {
      return {};
    }
    let filename: string | undefined;
    let sizeBytes: number | undefined;
    for (const entry of arr) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const record = entry as Record<string, unknown>;
      if (sizeBytes === undefined && typeof record.sizeBytes === "number") {
        const val = arr[record.sizeBytes];
        if (typeof val === "number" && val > 0) {
          sizeBytes = val;
        }
      }
      if (filename === undefined && typeof record.originalName === "number") {
        const val = arr[record.originalName];
        if (typeof val === "string" && val.length > 0) {
          filename = val;
        }
      }
      if (filename !== undefined && sizeBytes !== undefined) {
        break;
      }
    }
    return { filename, sizeBytes };
  } catch {
    return {};
  }
}

interface ChipPage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly getfileUrl?: string;
  readonly isExternal: boolean;
}

async function fetchChipPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: ChipPage }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`chip.de returned HTTP ${resp.status}`);
  }

  const pageCtx = extractPageContextInfo(resp.text);
  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const slugMatch = /\/([^/]+)_(\d+|[a-f0-9-]{36})\.html/i.exec(url);
  const filename =
    pageCtx.filename ||
    (ogTitle ? decodeHtmlEntities(ogTitle) : undefined) ||
    slugMatch?.[1] ||
    "download";

  let sizeBytes = pageCtx.sizeBytes;
  if (sizeBytes === undefined) {
    const bytesAttr = /itemprop="fileSize"\s+content="(\d+)/i.exec(resp.text)?.[1];
    if (bytesAttr) {
      sizeBytes = Number.parseInt(bytesAttr, 10);
    }
  }
  if (sizeBytes === undefined) {
    const sizeText =
      /<dt>\s*Datei-Größe:\s*<\/dt>\s*<dd>([^<]+)<\/dd>/i.exec(resp.text)?.[1] ??
      />Dateigröße:\s*<\/th>\s*<td>([^<]+)<\/td>/i.exec(resp.text)?.[1];
    sizeBytes = parseHumanSize(sizeText?.replace(/GByte/i, "GB"));
  }

  const decodedUrls = findDecodedChipUrls(resp.text);
  let isExternal = false;
  let getfileUrl: string | undefined;

  for (const decoded of decodedUrls) {
    const source = /[&?]a017=([^&"\\\s]+)/i.exec(decoded)?.[1];
    if (source && source.toLowerCase() !== "chip") {
      isExternal = true;
      break;
    }
  }

  if (!isExternal) {
    for (const decoded of decodedUrls) {
      const match =
        /url=(https%3A%2F%2F(?:www\.)?chip\.de%2Fdownloads%2Fgetfile%2F[^"&\\]*deliver%3Dweb[^"&\\]*)/i.exec(
          decoded,
        );
      if (match) {
        try {
          getfileUrl = decodeURIComponent(match[1]);
        } catch {
          getfileUrl = match[1];
        }
        break;
      }
    }
  }

  return {
    found: true,
    page: {
      filename,
      sizeBytes,
      getfileUrl,
      isExternal,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "chip",
    name: "CHIP.de",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [FILE_NUMERIC_PATTERN, FILE_UUID_PATTERN],
  },

  canHandle(url: string): boolean {
    return FILE_NUMERIC_RE.test(url) || FILE_UUID_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchChipPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.page.filename,
      sizeBytes: result.page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchChipPage(ctx, url);
    if (!result.found) {
      throw new Error("download not found on chip.de");
    }
    if (result.page.isExternal) {
      throw new Error("external download is not hosted on chip.de");
    }
    if (!result.page.getfileUrl) {
      throw new Error("no direct download link found on chip.de");
    }

    const dlResp = await ctx.http.fetch(result.page.getfileUrl, {
      headers: { Referer: url },
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`chip.de getfile returned HTTP ${dlResp.status}`);
    }

    const decodedHtml = decodeHtmlEntities(dlResp.text);
    const dlMatch = /"downloadUrl"\s*:\s*"(https?:[^"]*securedl[^"]*)"/i.exec(decodedHtml);
    if (!dlMatch) {
      throw new Error("failed to extract securedl download url");
    }

    return {
      url: dlMatch[1].replace(/\\\//g, "/"),
      filename: result.page.filename,
    };
  },
});
