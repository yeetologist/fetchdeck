import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// Both link shapes end in an `.otrkey`/`.otr2` file: `?file=` short links and the
// `index.php?option=com_content…&f=` form the site itself links to.
const URL_PATTERN =
  "^https?://(?:www\\.)?otr-files\\.de/(?:(?:index\\.php)?\\?(?:[^#]*&)?(?:file|getFile|f)=[^&#]+\\.otr(?:key|2))(?:[&#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const FILENAME_RE = /[?&](?:file|getFile|f)=([^&#]+\.otr(?:key|2))/i;
const DIRECT_HREF = 'a[href*="/dl-slot/"]';
const OPTIONS_HREF = 'a[href*="option=com_content"][href*="f="]';

function filenameFromUrl(rawUrl: string): string | undefined {
  const raw = FILENAME_RE.exec(rawUrl)?.[1];
  return raw ? decodeHtmlEntities(raw) : undefined;
}

async function fetchPage(ctx: HostContext, url: string) {
  let resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    return { resp, directUrl: undefined as string | undefined };
  }
  let directUrl = findDirectUrl(ctx, resp.text, resp.finalUrl || url);
  if (directUrl) {
    return { resp, directUrl };
  }
  const optionsHref = ctx.html.select(resp.text, OPTIONS_HREF)[0]?.attrs.href;
  const optionsUrl = optionsHref
    ? resolveRelativeUrl(resp.finalUrl || url, decodeHtmlEntities(optionsHref))
    : null;
  if (optionsUrl && optionsUrl !== url) {
    resp = await ctx.http.fetch(optionsUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status >= 200 && resp.status < 300) {
      directUrl = findDirectUrl(ctx, resp.text, resp.finalUrl || optionsUrl);
    }
  }
  return { resp, directUrl };
}

function findDirectUrl(ctx: HostContext, html: string, baseUrl: string): string | undefined {
  const href = ctx.html.select(html, DIRECT_HREF)[0]?.attrs.href;
  if (!href) {
    return undefined;
  }
  return resolveRelativeUrl(baseUrl, decodeHtmlEntities(href)) ?? undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "otr-files",
    name: "otr-files.de",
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
    const filename = filenameFromUrl(url);
    const { resp, directUrl } = await fetchPage(ctx, url);
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`otr-files returned HTTP ${resp.status}`);
    }
    if (!directUrl) {
      return { state: "offline" };
    }
    return { state: "online", filename };
  },

  async resolveDownload(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid otr-files url");
    }
    const filename = filenameFromUrl(url);
    const { resp, directUrl } = await fetchPage(ctx, url);
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on otr-files");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`otr-files returned HTTP ${resp.status}`);
    }
    if (!directUrl) {
      throw new Error("otr-files has no free download slot right now");
    }
    return {
      url: directUrl,
      filename,
      headers: { Referer: resp.finalUrl || url },
    };
  },
});
