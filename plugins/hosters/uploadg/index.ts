import { cookieHeader, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?uploadg\\.com/drive/s/([A-Za-z0-9]{30})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface BootstrapEntry {
  readonly name?: string;
  readonly file_size?: number;
  readonly hash?: string;
  readonly deleted_at?: string | null;
}

interface BootstrapData {
  readonly loaders?: {
    readonly shareableLinkPage?: {
      readonly link?: {
        readonly id?: string | number;
        readonly is_paid?: boolean;
        readonly entry?: BootstrapEntry | null;
      } | null;
    };
  };
  readonly settings?: {
    readonly ads?: {
      readonly turnstile_site_key?: string;
      readonly download_countdown_seconds?: number;
    };
  };
}

interface VerifyResponse {
  readonly success?: boolean;
  readonly message?: string;
}

function extractBootstrapJson(html: string): BootstrapData | null {
  const match = /window\.bootstrapData\s*=\s*(\{.*?\});/s.exec(html);
  if (!match?.[1]) {
    return null;
  }
  try {
    return parseJsonObject<BootstrapData>(match[1], "uploadg bootstrapData");
  } catch {
    return null;
  }
}

function extractXsrfToken(cookies: string | undefined): string | undefined {
  if (!cookies) {
    return undefined;
  }
  const raw = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/i.exec(cookies)?.[1];
  if (!raw) {
    return undefined;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function probePage(ctx: HostContext, url: string) {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    return { offline: true as const };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`uploadg returned HTTP ${resp.status}`);
  }

  const data = extractBootstrapJson(resp.text);
  const linkInfo = data?.loaders?.shareableLinkPage?.link;
  const entry = linkInfo?.entry;
  if (!linkInfo || !entry || entry.deleted_at != null) {
    return { offline: true as const };
  }

  const filename = entry.name?.trim() || fid;
  const sizeBytes = typeof entry.file_size === "number" ? entry.file_size : undefined;
  const cookies = cookieHeader(resp.headers);

  return {
    offline: false as const,
    pageUrl: resp.finalUrl || url,
    filename,
    sizeBytes,
    isPaid: linkInfo.is_paid === true,
    linkId: linkInfo.id !== undefined ? String(linkInfo.id) : undefined,
    fileHash: entry.hash?.trim(),
    siteKey: data?.settings?.ads?.turnstile_site_key?.trim(),
    countdownSeconds: data?.settings?.ads?.download_countdown_seconds,
    cookies,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "uploadg",
    name: "Uploadg",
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
      throw new Error("uploadg file not found");
    }
    if (probed.isPaid) {
      throw new Error("premium only");
    }
    if (!probed.siteKey || !probed.fileHash || !probed.linkId) {
      throw new Error("uploadg download metadata missing");
    }

    const xsrfToken = extractXsrfToken(probed.cookies);
    if (!xsrfToken) {
      throw new Error("uploadg xsrf token missing");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey: probed.siteKey,
      pageUrl: probed.pageUrl,
    });

    if (typeof probed.countdownSeconds === "number" && probed.countdownSeconds > 0) {
      await ctx.wait(Math.min(60, Math.round(probed.countdownSeconds)));
    }

    const verifyResp = await ctx.http.fetch("https://uploadg.com/api/v1/turnstile/verify", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-xsrf-token": xsrfToken,
        Referer: probed.pageUrl,
        ...(probed.cookies ? { Cookie: probed.cookies } : {}),
      },
      body: JSON.stringify({ token }),
    });
    if (isChallenge(verifyResp)) {
      throw blockedError();
    }
    if (verifyResp.status < 200 || verifyResp.status >= 300) {
      throw new Error(`uploadg verify returned HTTP ${verifyResp.status}`);
    }
    const verifyJson = parseJsonObject<VerifyResponse>(verifyResp.text, "uploadg verify");
    if (verifyJson.success !== true) {
      throw new Error(verifyJson.message || "uploadg captcha verification failed");
    }

    const mergedCookies = cookieHeader(verifyResp.headers) ?? probed.cookies;
    const dlUrl = `https://uploadg.com/api/v1/file-entries/download/${encodeURIComponent(probed.fileHash)}?shareable_link=${encodeURIComponent(probed.linkId)}&password=null`;
    return {
      url: dlUrl,
      filename: probed.filename,
      headers: {
        Referer: "https://uploadg.com/",
        ...(mergedCookies ? { Cookie: mergedCookies } : {}),
      },
    };
  },
});
