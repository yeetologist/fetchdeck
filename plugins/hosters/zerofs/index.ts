import {
  cookieHeader,
  decodeHtmlEntities,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?zerofs\\.link/f/([a-zA-Z0-9]{16,})/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function probePage(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid zerofs url");
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const, fid };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`zerofs.link returned HTTP ${resp.status}`);
  }

  const rawName = /Name:\s*<\/b>\s*<\/span>([^<]+)</i.exec(resp.text)?.[1];
  const filename = rawName ? decodeHtmlEntities(rawName).trim() || fid : fid;
  const rawSize = /Size:\s*<\/b>\s*<\/span>([^<]+)/i.exec(resp.text)?.[1];
  const sizeBytes = parseHumanSize(rawSize);

  return {
    offline: false as const,
    fid,
    pageUrl: resp.finalUrl || url,
    html: resp.text,
    cookies: cookieHeader(resp.headers),
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "zerofs",
    name: "ZeroFS",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probePage(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probePage(ctx, url);
    if (probed.offline) {
      throw new Error("zerofs.link file not found");
    }

    const csrfToken =
      /"X-CSRFToken"\s*:\s*"([^"]+)"/.exec(probed.html)?.[1] ??
      ctx.html.select(probed.html, 'input[name="csrfmiddlewaretoken"]')[0]?.attrs.value?.trim();
    if (!csrfToken) {
      throw new Error("zerofs.link csrf token not found");
    }

    const siteKey =
      ctx.html
        .select(probed.html, ".cf-turnstile[data-sitekey]")[0]
        ?.attrs["data-sitekey"]?.trim() ??
      /data-sitekey\s*=\s*['"]?\s*(0x[0-9A-Za-z_-]+)/i.exec(probed.html)?.[1];
    if (!siteKey) {
      throw new Error("zerofs.link turnstile sitekey not found");
    }

    const cfToken = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey,
      pageUrl: probed.pageUrl,
    });

    const baseForAction = probed.pageUrl.endsWith("/") ? probed.pageUrl : `${probed.pageUrl}/`;
    const downloadAction = resolveRelativeUrl(baseForAction, "download");
    if (!downloadAction) {
      throw new Error("zerofs.link download action invalid");
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-CSRFToken": csrfToken,
      "X-User-Token": "",
      Referer: probed.pageUrl,
    };
    if (probed.cookies) {
      headers.Cookie = probed.cookies;
    }

    const dlResp = await ctx.http.fetch(downloadAction, {
      method: "POST",
      headers,
      body: [
        `csrfmiddlewaretoken=${encodeURIComponent(csrfToken)}`,
        `cf-turnstile-response=${encodeURIComponent(cfToken)}`,
        `turnstile_token=${encodeURIComponent(cfToken)}`,
      ].join("&"),
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`zerofs.link download returned HTTP ${dlResp.status}`);
    }

    const directUrl = dlResp.text.trim();
    if (!/^https?:\/\//i.test(directUrl)) {
      throw new Error("zerofs.link returned invalid download url");
    }

    return {
      url: directUrl,
      filename: probed.filename,
    };
  },
});
