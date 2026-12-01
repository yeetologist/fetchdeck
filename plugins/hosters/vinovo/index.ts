import {
  cookieHeader,
  decodeHtmlEntities,
  parseJsonObject,
  splitOriginAndPath,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:vinovo\\.to|vinovo\\.si)(?::\\d+)?/(d|e)/([a-z0-9]{12,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VinovoUrlResponse {
  readonly status?: string;
  readonly token?: string;
  readonly url?: string;
  readonly message?: string;
}

function isOffline(status: number, html: string): boolean {
  return (
    status === 404 ||
    status === 410 ||
    />\s*Video not found\b/i.test(html) ||
    /\bFile Not Found\b/i.test(html)
  );
}

function extractFilename(ctx: HostContext, html: string, fallback: string): string {
  const h3 = ctx.html.select(html, "h3")[0]?.text.trim();
  if (h3) {
    return decodeHtmlEntities(h3);
  }
  const fname = ctx.html.select(html, 'input[name="fname"]')[0]?.attrs.value?.trim();
  if (fname) {
    return decodeHtmlEntities(fname);
  }
  const title = ctx.html.select(html, "title")[0]?.text.trim();
  if (title && !/^vinovo$/i.test(title)) {
    return decodeHtmlEntities(title.replace(/\s*[-|]\s*vinovo\s*$/i, "").trim());
  }
  return fallback;
}

function extractToken(ctx: HostContext, html: string): string | undefined {
  return (
    ctx.html.select(html, 'meta[name="token"]')[0]?.attrs.content?.trim() ??
    /name=["']token["'][^>]+content=["']([a-f0-9]{32})["']/i.exec(html)?.[1]
  );
}

function extractCdnServer(html: string): string | undefined {
  return /data-base=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1]?.replace(/\/+$/, "");
}

async function fetchPage(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid vinovo url");
  }
  const fuid = match[2];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isOffline(resp.status, resp.text)) {
    return { offline: true as const, fuid };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vinovo returned HTTP ${resp.status}`);
  }
  const pageUrl = resp.finalUrl || url;
  const origin = splitOriginAndPath(pageUrl)?.origin;
  if (!origin) {
    throw new Error("vinovo origin missing");
  }
  return {
    offline: false as const,
    fuid,
    pageUrl,
    origin,
    html: resp.text,
    cookies: cookieHeader(resp.headers),
    filename: extractFilename(ctx, resp.text, fuid),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "vinovo",
    name: "Vinovo",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchPage(ctx, url);
    if (page.offline) {
      return { state: "offline" };
    }
    return { state: "online", filename: page.filename };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchPage(ctx, url);
    if (page.offline) {
      throw new Error("vinovo file not found");
    }

    const token = extractToken(ctx, page.html);
    if (!token) {
      throw new Error("vinovo token not found");
    }

    let cdnServer = extractCdnServer(page.html);
    const turnstileSitekey = /data-sitekey=["'](0x[^"']+)["']/i.exec(page.html)?.[1];

    const apiHeaders: Record<string, string> = {
      Origin: page.origin,
      Referer: `${page.origin}/e/${page.fuid}`,
      "X-Requested-With": "XMLHttpRequest",
      "Content-Type": "application/x-www-form-urlencoded",
    };
    if (page.cookies) {
      apiHeaders.Cookie = page.cookies;
    }

    const resp1 = await ctx.http.fetch(`${page.origin}/api/file/url/${page.fuid}`, {
      method: "POST",
      headers: apiHeaders,
      body: `recaptcha=&token=${encodeURIComponent(token)}`,
    });
    if (isChallenge(resp1)) {
      throw blockedError();
    }
    if (resp1.status < 200 || resp1.status >= 300) {
      throw new Error(`vinovo url api returned HTTP ${resp1.status}`);
    }
    const json1 = parseJsonObject<VinovoUrlResponse>(resp1.text, "vinovo url api");
    if (json1.status?.toLowerCase() !== "ok") {
      throw new Error(json1.message || "vinovo failed to prepare download");
    }

    let directUrl: string;
    if (turnstileSitekey) {
      if (!cdnServer) {
        throw new Error("vinovo cdn server not found");
      }
      const cfToken = await ctx.captcha.solve({
        kind: "token",
        provider: "turnstile",
        siteKey: turnstileSitekey,
        pageUrl: page.pageUrl,
      });
      const resp2 = await ctx.http.fetch(`${page.origin}/api/file/urldown/${page.fuid}`, {
        method: "POST",
        headers: apiHeaders,
        body: `captcha=${encodeURIComponent(cfToken)}&token=${encodeURIComponent(token)}`,
      });
      if (isChallenge(resp2)) {
        throw blockedError();
      }
      if (resp2.status < 200 || resp2.status >= 300) {
        throw new Error(`vinovo urldown api returned HTTP ${resp2.status}`);
      }
      const json2 = parseJsonObject<VinovoUrlResponse>(resp2.text, "vinovo urldown api");
      if (json2.status?.toLowerCase() !== "ok" || !json2.url) {
        throw new Error(json2.message || "vinovo failed to generate download url");
      }
      const sep = json2.url.includes("?") ? "" : "?a=0&r=";
      directUrl = `${cdnServer}/download/${json2.url}${sep}`;
    } else {
      const streamToken = json1.token?.trim();
      if (!streamToken) {
        throw new Error("vinovo stream token missing");
      }
      if (!cdnServer) {
        const embedResp = await ctx.http.fetch(`${page.origin}/e/${page.fuid}`, {
          headers: page.cookies ? { Cookie: page.cookies } : undefined,
        });
        if (isChallenge(embedResp)) {
          throw blockedError();
        }
        cdnServer = extractCdnServer(embedResp.text);
        if (!cdnServer) {
          throw new Error("vinovo cdn server not found");
        }
      }
      directUrl = `${cdnServer}/stream/${streamToken}`;
    }

    return {
      url: directUrl,
      filename: page.filename,
      headers: { Referer: page.pageUrl },
    };
  },
});
