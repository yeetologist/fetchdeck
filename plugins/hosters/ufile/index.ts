import {
  cookieHeader,
  decodeHtmlEntities,
  parseHumanSize,
  splitOriginAndPath,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?(?:ufile\\.io|uploadfiles\\.io)/([A-Za-z0-9]{2,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IGNORE_ID_RE =
  /^(?:about|api|blog|contact|dashboard|dmca|faq|login|pricing|privacy|register|terms)$/i;

function detectRecaptchaKey(html: string): string | undefined {
  return (
    /class="[^"]*g-recaptcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*g-recaptcha[^"]*"/i.exec(html)?.[1] ??
    /grecaptcha\.render\([^,]+,\s*\{[^}]*sitekey:\s*["']([^"']+)["']/i.exec(html)?.[1]
  );
}

function extractCsrfCookie(headers: Readonly<Record<string, string>>): string | undefined {
  const cookies = cookieHeader(headers);
  if (!cookies) {
    return undefined;
  }
  return /(?:^|;\s*)csrf_cookie_name=([^;]+)/i.exec(cookies)?.[1];
}

async function probePage(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match || IGNORE_ID_RE.test(match[1])) {
    return { offline: true as const };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*File no longer available|>\s*That file has now been permanently removed/i.test(resp.text)
  ) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ufile.io returned HTTP ${resp.status}`);
  }

  const rawName = /class="file-name">([^<>"]+)</i.exec(resp.text)?.[1];
  const rawSize = /File Size\s*:([^<>"]+)/i.exec(resp.text)?.[1];
  if (!rawName && !rawSize && !/class="download"/i.test(resp.text)) {
    return { offline: true as const };
  }

  return {
    offline: false as const,
    fid,
    pageUrl: resp.finalUrl || url,
    origin: splitOriginAndPath(resp.finalUrl || url)?.origin ?? "https://ufile.io",
    headers: resp.headers,
    html: resp.text,
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "ufile",
    name: "Ufile.io",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const m = URL_RE.exec(url);
    return Boolean(m && !IGNORE_ID_RE.test(m[1]));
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
      throw new Error("ufile.io file not found");
    }
    if (/>\s*Premium Access Only/i.test(probed.html)) {
      throw new Error("ufile.io file requires a paid account");
    }

    const csrf =
      /name="csrf_test_name"\s+value="([a-f0-9]+)"/i.exec(probed.html)?.[1] ??
      extractCsrfCookie(probed.headers);
    const siteKey = detectRecaptchaKey(probed.html);
    if (!csrf || !siteKey) {
      throw new Error("ufile.io csrf token or captcha sitekey missing");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "recaptcha",
      siteKey,
      pageUrl: probed.pageUrl,
    });

    const genResp = await ctx.http.fetch(`${probed.origin}/ajax/generate_download/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: `csrf_test_name=${encodeURIComponent(csrf)}&slug=${encodeURIComponent(probed.fid)}&token=${encodeURIComponent(token)}`,
    });
    if (isChallenge(genResp)) {
      throw blockedError();
    }
    if (genResp.status < 200 || genResp.status >= 300) {
      throw new Error(`ufile.io download endpoint returned HTTP ${genResp.status}`);
    }

    const trimmed = genResp.text.trim();
    if (!trimmed.startsWith('"http')) {
      throw new Error("ufile.io did not return a download URL");
    }
    const dlUrl = JSON.parse(trimmed) as string;
    if (!dlUrl || !/^https?:\/\//i.test(dlUrl)) {
      throw new Error("ufile.io returned invalid download URL");
    }

    return {
      url: dlUrl,
      filename: probed.filename,
    };
  },
});
