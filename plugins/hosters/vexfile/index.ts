import {
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?vexfile\\.com/download/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VerifyResponse {
  readonly success?: boolean;
}

function detectTurnstileKey(html: string): string | undefined {
  return (
    /class="[^"]*cf-turnstile[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*cf-turnstile[^"]*"/i.exec(html)?.[1] ??
    /sitekey\s*[:=]\s*["']([0-9A-Za-z_-]+)["']/i.exec(html)?.[1]
  );
}

async function probePage(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vexfile.com returned HTTP ${resp.status}`);
  }

  const rawName =
    /class="card-dt"[^>]*>\s*<h4>([^<]+)<\/h4>/i.exec(resp.text)?.[1] ??
    /title:\s*'([^'"]+)'/i.exec(resp.text)?.[1];
  const filename = rawName ? decodeHtmlEntities(rawName).trim() : fid;
  const rawSize = /class="file-size"[^>]*>\s*<[^>]*>\s*<\/i>([^<]+)/i.exec(resp.text)?.[1];
  const sizeBytes = parseHumanSize(rawSize);

  return {
    offline: false as const,
    pageUrl: resp.finalUrl || url,
    html: resp.text,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "vexfile",
    name: "VexFile",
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
      throw new Error("vexfile.com file not found");
    }

    const continueHref = /href="([^"]+)"[^>]*class="generate-link blocked"/i.exec(probed.html)?.[1];
    const fileId = /id="file_id"\s+value="(\d+)"/i.exec(probed.html)?.[1];
    const csrfToken = /'X-CSRF-TOKEN':\s*'([^"']+)'/i.exec(probed.html)?.[1];
    const siteKey = detectTurnstileKey(probed.html);

    if (!continueHref || !fileId || !csrfToken || !siteKey) {
      throw new Error("vexfile.com download parameters missing");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey,
      pageUrl: probed.pageUrl,
    });

    const verifyResp = await ctx.http.fetch("https://vexfile.com/verify-cf-captcha", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": csrfToken,
      },
      body: JSON.stringify({ file_id: fileId, token }),
    });
    if (isChallenge(verifyResp)) {
      throw blockedError();
    }
    if (verifyResp.status < 200 || verifyResp.status >= 300) {
      throw new Error(`vexfile.com captcha verify returned HTTP ${verifyResp.status}`);
    }
    const verifyJson = parseJsonObject<VerifyResponse>(verifyResp.text, "vexfile verify");
    if (verifyJson.success === false) {
      throw new Error("vexfile.com captcha verification failed");
    }

    const continueUrl = resolveRelativeUrl(probed.pageUrl, decodeHtmlEntities(continueHref));
    if (!continueUrl) {
      throw new Error("vexfile.com continue URL invalid");
    }
    const dlPage = await ctx.http.fetch(continueUrl);
    if (isChallenge(dlPage)) {
      throw blockedError();
    }
    if (dlPage.status < 200 || dlPage.status >= 300) {
      throw new Error(`vexfile.com continue page returned HTTP ${dlPage.status}`);
    }

    const rawDl = /"(\/[^"]+)"[^>]*class="generate-link"/i.exec(dlPage.text)?.[1];
    const dlUrl = rawDl ? resolveRelativeUrl(dlPage.finalUrl || continueUrl, rawDl) : null;
    if (!dlUrl) {
      throw new Error("vexfile.com final download URL not found");
    }

    return {
      url: dlUrl,
      filename: probed.filename,
    };
  },
});
