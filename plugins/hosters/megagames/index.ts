import { decodeHtmlEntities, parseHumanSize, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?megagames\\.com/(fixes|mods|trainers)/([a-z0-9-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface DownloadTarget {
  readonly filename: string;
  readonly url: string;
}

/** Resolves the anchor's `href` or `direct` value against the page. */
function resolveTarget(baseUrl: string, raw: string): string | null {
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  const parts = splitOriginAndPath(baseUrl);
  if (!parts) {
    return null;
  }
  if (raw.startsWith("/")) {
    return `${parts.origin}${raw}`;
  }
  if (/^(?:get|download)\//i.test(raw)) {
    return `${parts.origin}/${raw}`;
  }
  const baseDir = parts.path.slice(0, parts.path.lastIndexOf("/") + 1);
  return `${parts.origin}${baseDir}${raw}`;
}

function findDownloadTarget(
  ctx: HostContext,
  html: string,
  finalUrl: string,
): DownloadTarget | null {
  for (const anchor of ctx.html.select(html, "a[title]")) {
    const title = anchor.attrs.title?.trim() ?? "";
    if (!title.startsWith("Download ") || !title.endsWith(" now")) {
      continue;
    }
    const filename = decodeHtmlEntities(title.slice("Download ".length, -" now".length)).trim();
    const href = anchor.attrs.href?.trim();
    const direct = anchor.attrs.direct?.trim();
    const raw = href && !href.startsWith("#") ? href : direct;
    if (!raw) {
      continue;
    }
    const url = resolveTarget(finalUrl, decodeHtmlEntities(raw));
    if (url) {
      return { filename: filename || "megagames-download", url };
    }
  }
  return null;
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`megagames.com returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || url;
  if (/\/free-games\/?$/i.test(finalUrl) || /class=["']messages error["']/i.test(resp.text)) {
    return { found: false };
  }
  return { found: true, html: resp.text, finalUrl };
}

function extractSize(html: string): number | undefined {
  const raw = /File size\s*<\/dt>\s*<dd>\s*([^<]+)</i.exec(html)?.[1];
  return parseHumanSize(raw);
}

export default defineHosterPlugin({
  manifest: {
    id: "megagames",
    name: "MegaGames",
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
    const page = await fetchPage(ctx, `https://megagames.com/${match[1]}/${match[2]}`);
    if (!page.found) {
      return { state: "offline" };
    }
    const target = findDownloadTarget(ctx, page.html, page.finalUrl);
    if (!target) {
      return { state: "unknown", filename: `${match[2]}.zip` };
    }
    return {
      state: "online",
      filename: target.filename,
      sizeBytes: extractSize(page.html),
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid megagames.com url");
    }
    const page = await fetchPage(ctx, `https://megagames.com/${match[1]}/${match[2]}`);
    if (!page.found) {
      throw new Error("file not found on megagames.com");
    }
    const target = findDownloadTarget(ctx, page.html, page.finalUrl);
    if (!target) {
      throw new Error("megagames.com download link not found");
    }
    return {
      url: target.url,
      filename: target.filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
