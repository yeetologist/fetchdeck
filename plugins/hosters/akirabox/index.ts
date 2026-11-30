import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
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

const HOSTS = "(?:akirabox\\.(?:com|to)|filearn\\.top|uploadzap\\.com|upload\\.city)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/([A-Za-z0-9]+)/(?:file|preview)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

/**
 * These run the same software without the akirabox.com file API, so their link check reads the
 * page instead.
 */
function isWebsiteOnly(rawUrl: string): boolean {
  return /^https?:\/\/(?:www\.)?(?:filearn\.top|uploadzap\.com|upload\.city)\//i.test(rawUrl);
}

function originOf(rawUrl: string): string {
  const host = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(rawUrl)?.[1].toLowerCase();
  if (!host || host.startsWith("akirabox.")) {
    return "https://www.akirabox.com";
  }
  return `https://www.${host}`;
}

/** upload.city shares links as `/preview`; the file page is `/file`. */
function filePageUrl(rawUrl: string): string {
  return rawUrl.replace(/\/preview(?=$|[?#])/i, "/file");
}

interface ApiFileInfo {
  readonly name?: string;
  readonly size?: string | number;
}

interface GenerateResponse {
  readonly download_link?: string;
  readonly message?: string;
  readonly error?: string;
}

interface PageMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): PageMeta {
  const rawName = /span class="text-break h3[^"]*"[^>]*>([^<]+)/i.exec(html)?.[1];
  const rawSize = />\s*Size\s*:\s*<\/span>([^<]+)<\/p>/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

function detectCaptcha(
  html: string,
): { provider: "hcaptcha" | "recaptcha"; siteKey: string } | null {
  const hcaptchaKey =
    /class="[^"]*h-captcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*h-captcha[^"]*"/i.exec(html)?.[1];
  if (hcaptchaKey) {
    return { provider: "hcaptcha", siteKey: hcaptchaKey };
  }
  const recaptchaKey =
    /class="[^"]*g-recaptcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*g-recaptcha[^"]*"/i.exec(html)?.[1];
  return recaptchaKey ? { provider: "recaptcha", siteKey: recaptchaKey } : null;
}

async function submitForm(
  ctx: HostContext,
  baseUrl: string,
  action: string | undefined,
  formHtml: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<{ html: string; finalUrl: string }> {
  const target = action ? resolveRelativeUrl(baseUrl, decodeHtmlEntities(action)) : baseUrl;
  if (!target) {
    throw new Error("invalid akirabox form action");
  }
  const origin = originOf(baseUrl);
  const fields = collectFormFields(ctx, formHtml);
  for (const [key, value] of Object.entries(extra)) {
    fields.set(key, value);
  }
  const resp = await ctx.http.fetch(target, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: origin,
      Referer: baseUrl,
    },
    body: encodeFormBody(fields),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`akirabox returned HTTP ${resp.status}`);
  }
  return { html: resp.text, finalUrl: resp.finalUrl || target };
}

export default defineHosterPlugin({
  manifest: {
    id: "akirabox",
    name: "AkiraBox",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (isWebsiteOnly(url)) {
      const page = await ctx.http.fetch(filePageUrl(url));
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status === 404 || page.status === 410) {
        return { state: "offline" };
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`akirabox returned HTTP ${page.status}`);
      }
      const fid = URL_RE.exec(url)?.[1] ?? "";
      const meta = extractMeta(page.text, fid);
      return {
        state: "online",
        filename: meta.filename,
        sizeBytes: meta.sizeBytes,
      };
    }
    const resp = await ctx.http.fetch(
      `https://akirabox.com/api/files?url=${encodeURIComponent(url)}`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`akirabox api returned HTTP ${resp.status}`);
    }
    const info = parseJsonObject<ApiFileInfo>(resp.text, "akirabox file info");
    const rawSize = info.size;
    const sizeBytes =
      typeof rawSize === "number"
        ? rawSize
        : typeof rawSize === "string"
          ? parseHumanSize(rawSize)
          : undefined;
    return {
      state: "online",
      filename: info.name?.trim() || undefined,
      sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid akirabox url");
    }

    const page = await ctx.http.fetch(filePageUrl(url));
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404 || page.status === 410) {
      throw new Error("file not found on akirabox");
    }
    if (page.status < 200 || page.status >= 300) {
      throw new Error(`akirabox returned HTTP ${page.status}`);
    }

    let html = page.text;
    let pageUrl = page.finalUrl || url;
    const meta = extractMeta(page.text, fid);

    const continueForm = ctx.html
      .select(html, "form")
      .find((form) => /name="method"/i.test(form.html));
    if (!continueForm) {
      throw new Error("akirabox continue form not found");
    }
    const step2 = await submitForm(ctx, pageUrl, continueForm.attrs.action, continueForm.html);
    html = step2.html;
    pageUrl = step2.finalUrl;

    const dlForm =
      ctx.html.select(html, "form").find((form) => form.attrs.id === "down_2Form") ??
      ctx.html.select(html, "form")[0];
    if (!dlForm) {
      throw new Error("akirabox download form not found");
    }

    let captchaFields: Record<string, string> = {};
    const configRaw = /const downloadConfig = (\{[\s\S]*?\})\s*(?:;|\n)/.exec(html)?.[1];
    const captchaFlag = configRaw
      ? Number(parseJsonObject<{ captcha?: number }>(configRaw, "akirabox downloadConfig").captcha)
      : 0;
    if (captchaFlag === 1) {
      const captcha = detectCaptcha(html);
      if (!captcha) {
        throw new Error("akirabox captcha required but not detected");
      }
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: captcha.provider,
        siteKey: captcha.siteKey,
        pageUrl,
      });
      captchaFields = {
        "g-recaptcha-response": token,
        "h-captcha-response": token,
      };
    }

    const step3 = await submitForm(ctx, pageUrl, dlForm.attrs.action, dlForm.html, captchaFields);
    html = step3.html;
    pageUrl = step3.finalUrl;

    const csrf = /name="csrf-token" content="([^"]+)"/i.exec(html)?.[1];
    if (!csrf) {
      throw new Error("akirabox csrf token not found");
    }

    const generate = await ctx.http.fetch(
      `${originOf(url)}/${encodeURIComponent(fid)}/file/generate`,
      {
        method: "POST",
        headers: {
          Accept: "application/json, text/javascript, */*; q=0.01",
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
          "X-CSRF-TOKEN": csrf,
          Cookie: `rqf=${fid}`,
          Origin: originOf(url),
          Referer: pageUrl,
        },
        body: "",
      },
    );
    if (isChallenge(generate)) {
      throw blockedError();
    }
    if (generate.status < 200 || generate.status >= 300) {
      throw new Error(`akirabox generate returned HTTP ${generate.status}`);
    }
    const result = parseJsonObject<GenerateResponse>(generate.text, "akirabox generate");
    if (!result.download_link) {
      throw new Error(result.message ?? result.error ?? "akirabox download link not found");
    }

    return {
      url: result.download_link,
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
