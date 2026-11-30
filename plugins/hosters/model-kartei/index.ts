import {
  collectFormFields,
  cookieHeader,
  decodeHtmlEntities,
  encodeFormBody,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?model-kartei\\.de/(?:(?:fotos|photos)/(?:foto|photo)/(\\d+)|videos?/video/(\\d+))/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const LOGIN_PAGE = "https://login.model-kartei.de/";
const LANGUAGE_COOKIE = "mk4_language=2";
const ACCOUNT_GATE =
  /assets\/images\/no\.jpg|>\s*(?:Your are not authorized to see the video|Deine Nutzerrechte reichen leider nicht aus)/i;
const LOGGED_IN = /class=["']logout["']/i;

function joinCookies(...parts: Array<string | undefined>): string | undefined {
  const pairs = parts.filter((p): p is string => Boolean(p));
  return pairs.length > 0 ? pairs.join("; ") : undefined;
}

function extensionFromUrl(url: string, fallback: string): string {
  const match = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url);
  return match ? `.${match[1].toLowerCase()}` : fallback;
}

async function fetchMediaPage(
  ctx: HostContext,
  url: string,
  session?: string,
): Promise<
  | { found: false }
  | {
      found: true;
      html: string;
      finalUrl: string;
      contentId: string;
      isVideo: boolean;
    }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const isVideo = Boolean(match[2]);
  const contentId = match[1] ?? match[2];
  const cookie = session === undefined ? LANGUAGE_COOKIE : `${session}; ${LANGUAGE_COOKIE}`;
  const resp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"), {
    headers: { Cookie: cookie },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*The video does not exist|>\s*The video is not active/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`model-kartei returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || url,
    contentId,
    isVideo,
  };
}

function extractMedia(
  html: string,
  finalUrl: string,
  contentId: string,
  isVideo: boolean,
): { downloadUrl?: string; filename: string } {
  const rawTitle =
    /class=["']p-title["']>\s*<a[^>]+title=["']([^"']+)["']/i.exec(html)?.[1] ??
    /class=["']col c-3-2 vidHeader["'][^>]*>\s*<h1>([^<]+)<\/h1>/i.exec(html)?.[1];
  const title = rawTitle ? decodeHtmlEntities(rawTitle).trim() : undefined;

  const dateRaw = /(\d{8})\/["']>\s*<span[^>]*class=["']date["']/i.exec(html)?.[1];
  const datePart = dateRaw
    ? `${dateRaw.slice(0, 4)}_${dateRaw.slice(4, 6)}_${dateRaw.slice(6, 8)}`
    : undefined;

  const rawMedia =
    /id=["']gofullscreen["'][^<]*src=["']([^"']+)["']/i.exec(html)?.[1] ??
    /type=["']video\/mp4["'][^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1] ??
    /type=["']video\/webm["'][^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(html)?.[1] ??
    /["'](https?:\/\/[^/"]+\/[^"]+\.flv)["']/i.exec(html)?.[1];
  const downloadUrl = rawMedia
    ? (resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawMedia)) ?? undefined)
    : undefined;

  const defaultExt = isVideo ? ".mp4" : ".jpg";
  const ext = downloadUrl ? extensionFromUrl(downloadUrl, defaultExt) : defaultExt;
  const parts = [datePart, contentId, title].filter((p): p is string => Boolean(p && p.length > 0));
  return {
    downloadUrl,
    filename: `${parts.join("_")}${ext}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "model-kartei",
    name: "Model-Kartei",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Website form (lID/lPW); the session cookies are kept for VIP accounts only.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const page = await ctx.http.fetch(LOGIN_PAGE);
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`model-kartei login page returned HTTP ${page.status}`);
      }
      const form = ctx.html
        .select(page.text, "form[action]")
        .find((element) => /\/in\/?$/i.test(element.attrs.action?.trim() ?? ""));
      const rawAction = form?.attrs.action?.trim();
      const action = rawAction
        ? resolveRelativeUrl(page.finalUrl || LOGIN_PAGE, rawAction)
        : undefined;
      if (!form || !action) {
        throw new Error("model-kartei login form not found");
      }
      const fields = collectFormFields(ctx, form.html);
      fields.set("lID", account.username);
      fields.set("lPW", account.password);
      fields.set("stay", "1");
      fields.set("goto", "1");
      const resp = await ctx.http.fetch(action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: LOGIN_PAGE,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`model-kartei login returned HTTP ${resp.status}`);
      }
      if (!LOGGED_IN.test(resp.text)) {
        // Only the login form coming back means the credentials were refused.
        if (/name=["']lPW["']/i.test(resp.text)) {
          throw accountError("invalid", "model-kartei rejected the login");
        }
        throw new Error("model-kartei login landed on an unknown page");
      }
      // VIP members are flagged on the page the login lands on; there is no expiry date.
      const premium = /VIP-Account/i.test(resp.text);
      return {
        valid: true,
        premium,
        session: premium
          ? joinCookies(cookieHeader(page.headers), cookieHeader(resp.headers))
          : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const page = await fetchMediaPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename } = extractMedia(page.html, page.finalUrl, page.contentId, page.isVideo);
    return { state: "online", filename };
  },

  async resolveDownload(ctx, url, account) {
    const page = await fetchMediaPage(ctx, url, account?.session);
    if (!page.found) {
      throw new Error("media not found on model-kartei");
    }
    if (ACCOUNT_GATE.test(page.html)) {
      if (account?.session !== undefined) {
        // A stored session the site no longer honours: log in again instead of looping.
        throw accountError("invalid", "model-kartei session is stale");
      }
      throw new Error("model-kartei media requires an account");
    }
    const { downloadUrl, filename } = extractMedia(
      page.html,
      page.finalUrl,
      page.contentId,
      page.isVideo,
    );
    if (!downloadUrl) {
      throw new Error("model-kartei media url not found");
    }
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
