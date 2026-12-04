import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const DOMAINS = [
  "streamtape.com",
  "streamtape.cc",
  "streamtape.net",
  "streamtape.to",
  "tapecontent.net",
  "strtape.tech",
  "strcloud.in",
  "strcloud.club",
  "strcloud.link",
  "shavetape.cash",
  "streamta.pe",
  "strtpe.link",
  "streamadblocker.xyz",
  "strtape.cloud",
  "tapeadvertisement.com",
  "streamta.site",
  "streamtape.xyz",
  "watchadsontape.com",
] as const;

const HOSTS = DOMAINS.map((d) => d.replace(/\./g, "\\.")).join("|");
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOSTS})/(?:v|e)/([A-Za-z0-9\\-_]+)(?:/[^?#]*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

function unescapeJsString(raw: string): string {
  return raw.replace(/\\(['"\\])/g, "$1");
}

function splitTopLevelPlus(expr: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < expr.length) {
        current += expr[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (ch === "+" && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function evalStringTerm(term: string): string | null {
  const trimmed = term.trim();
  const baseMatch = /^\(?\s*(['"])((?:\\.|(?!\1).)*)\1\s*\)?([\s\S]*)$/.exec(trimmed);
  if (!baseMatch) {
    return null;
  }
  let value = unescapeJsString(baseMatch[2]);
  let rest = baseMatch[3].trim();
  while (rest.length > 0) {
    const methodMatch =
      /^\.\s*(substring|slice)\s*\(\s*(-?\d+)(?:\s*,\s*(-?\d+))?\s*\)([\s\S]*)$/.exec(rest);
    if (!methodMatch) {
      return null;
    }
    const fn = methodMatch[1];
    const start = Number.parseInt(methodMatch[2], 10);
    const end = methodMatch[3] !== undefined ? Number.parseInt(methodMatch[3], 10) : undefined;
    value = fn === "substring" ? value.substring(start, end) : value.slice(start, end);
    rest = methodMatch[4].trim();
  }
  return value;
}

function assembleStreamtapeUrl(html: string): string | null {
  let assembled: string | null = null;
  const assignRe =
    /document\.getElementById\(\s*['"](?:no)?robotlink['"]\s*\)\.innerHTML\s*=\s*([^;]+);/gi;
  for (const m of html.matchAll(assignRe)) {
    const terms = splitTopLevelPlus(m[1]);
    if (terms.length === 0) {
      continue;
    }
    let out = "";
    let valid = true;
    for (const term of terms) {
      const evaluated = evalStringTerm(term);
      if (evaluated === null) {
        valid = false;
        break;
      }
      out += evaluated;
    }
    if (valid && out.includes("get_video?")) {
      assembled = out;
    }
  }

  if (!assembled) {
    const queryMatch = /(id=[^"'&<]+&expires=\d+&ip=[^"'&<]+&token=[^"'&<]+)['"<]/i.exec(html);
    if (!queryMatch) {
      return null;
    }
    let query = decodeHtmlEntities(queryMatch[1]);
    const correctedToken = /document\.getElementById[^<]*&token=([A-Za-z0-9\-_]+)/i.exec(html)?.[1];
    if (correctedToken) {
      query = query.replace(/(&token=)[^&]+/i, `$1${correctedToken}`);
    }
    assembled = `//streamtape.com/get_video?${query}`;
  }

  let url = decodeHtmlEntities(assembled).trim();
  if (url.startsWith("//")) {
    url = `https:${url}`;
  } else if (/^\/[a-z0-9.-]+\/get_video\?/i.test(url)) {
    url = `https:/${url}`;
  } else if (url.startsWith("/get_video?")) {
    url = `https://streamtape.com${url}`;
  }
  if (!/[?&]stream=1\b/i.test(url)) {
    url += url.includes("?") ? "&stream=1" : "?stream=1";
  }
  return url;
}

function extractFilenameAndSize(
  ctx: HostContext,
  html: string,
  videoId: string,
): { filename: string; sizeBytes?: number } {
  const showTitle = /"showtitle"\s*:\s*"([^"]+)"/i.exec(html)?.[1];
  const ogTitle =
    ctx.html.select(html, 'meta[name="og:title"]')[0]?.attrs.content?.trim() ??
    ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const rawTitle = showTitle ?? ogTitle ?? videoId;
  const cleaned = decodeHtmlEntities(rawTitle).trim() || videoId;
  const filename = /\.[a-z0-9]{2,5}$/i.test(cleaned) ? cleaned : `${cleaned}.mp4`;

  const subheading = ctx.html.select(html, "p.subheading")[0]?.text.trim();
  const sizeBytes = parseHumanSize(subheading);
  return { filename, sizeBytes };
}

async function fetchVideoPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; videoId: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
    return { found: false };
  }
  if (/>\s*Video not found/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`streamtape returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || url,
    videoId: match[1],
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "streamtape",
    name: "Streamtape",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchVideoPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractFilenameAndSize(ctx, page.html, page.videoId);
    return {
      state: "online",
      filename,
      sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchVideoPage(ctx, url);
    if (!page.found) {
      throw new Error("video not found on streamtape");
    }
    const downloadUrl = assembleStreamtapeUrl(page.html);
    if (!downloadUrl) {
      throw new Error("streamtape download url not found");
    }
    const { filename } = extractFilenameAndSize(ctx, page.html, page.videoId);
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
