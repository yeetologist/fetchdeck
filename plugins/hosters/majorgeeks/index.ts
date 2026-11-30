import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?majorgeeks\\.com/mg/(?:getmirror|get)/([^/,]+),(\\d+)\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractRedirectPath(html: string): string | null {
  const match = /["']\/?(index\.php\?ct=files&(?:amp;)?action=download[^"']+)["']/i.exec(html);
  return match ? `/${decodeHtmlEntities(match[1])}` : null;
}

function unwrapAffiliateUrl(rawUrl: string): string {
  const matches = [...rawUrl.matchAll(/https?:\/\/[^"'<>\s]+/gi)];
  if (matches.length > 1) {
    return matches[matches.length - 1][0];
  }
  return rawUrl;
}

function filenameFromDownloadUrl(rawUrl: string): string | undefined {
  const clean = rawUrl.split(/[?#]/)[0];
  const idx = clean.lastIndexOf("/");
  if (idx < 0 || idx === clean.length - 1) {
    return undefined;
  }
  let name = clean.slice(idx + 1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // Keep raw segment.
  }
  return name.replace(" - MajorGeeks", "").trim() || undefined;
}

async function fetchMirrorPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; redirectUrl: string; pageUrl: string }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`majorgeeks returned HTTP ${resp.status}`);
  }
  const rel = extractRedirectPath(resp.text);
  if (!rel) {
    return { found: false };
  }
  const pageUrl = resp.finalUrl || url;
  const redirectUrl = resolveRelativeUrl(pageUrl, rel);
  if (!redirectUrl) {
    return { found: false };
  }
  return { found: true, redirectUrl, pageUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "majorgeeks",
    name: "MajorGeeks",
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
    const page = await fetchMirrorPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: `${match[1]}_${match[2]}`,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchMirrorPage(ctx, url);
    if (!page.found) {
      throw new Error("majorgeeks download not found");
    }
    const resp = await ctx.http.fetch(page.redirectUrl, {
      method: "HEAD",
      headers: { Referer: page.pageUrl },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("majorgeeks file not found");
    }
    const loc = resp.headers.location;
    const rawTarget = loc
      ? resolveRelativeUrl(page.redirectUrl, loc)
      : resp.finalUrl && resp.finalUrl !== page.redirectUrl
        ? resp.finalUrl
        : null;
    if (!rawTarget) {
      throw new Error("majorgeeks direct download url not found");
    }
    const finalUrl = unwrapAffiliateUrl(rawTarget);
    return {
      url: finalUrl,
      filename: filenameFromDownloadUrl(finalUrl),
    };
  },
});
