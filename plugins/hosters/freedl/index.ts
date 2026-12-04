import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { decodeCodeCaptcha } from "../../lib/xfilesharing.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpRequestOptions,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:freedl\\.ink|frdl\\.hk|frdl\\.to|frdl\\.io|frdl\\.is|frdl\\.my)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:embed-|e/|d/)?([a-z0-9]{12})(?:\\.html|/[^/?#]+)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_STEPS = 5;
const MAX_WAIT_SECONDS = 600;

function parseUrl(url: string): { baseUrl: string; fuid: string; urlFilename?: string } | null {
  const match = URL_RE.exec(url);
  if (!match || /[?&]op=/i.test(url)) {
    return null;
  }
  const hostMatch = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(url);
  if (!hostMatch) {
    return null;
  }
  const fuid = match[1];
  const restMatch = /^https?:\/\/[^/?#]+\/(?:embed-|e\/|d\/)?[a-z0-9]{12}\/([^/?#]+)/i.exec(url);
  let urlFilename: string | undefined;
  if (restMatch?.[1]) {
    const raw = restMatch[1].replace(/\.html$/i, "");
    try {
      urlFilename = decodeURIComponent(raw).trim() || undefined;
    } catch {
      urlFilename = raw.trim() || undefined;
    }
  }
  return {
    baseUrl: `https://${hostMatch[1].toLowerCase()}`,
    fuid,
    urlFilename,
  };
}

async function fetchPage(
  ctx: HostContext,
  url: string,
  options?: HttpRequestOptions,
): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url, options);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

function isOffline(resp: HttpResponse): boolean {
  if (resp.status === 404 || /\/404(?:\.html)?(?:[?#]|$)/i.test(resp.finalUrl)) {
    return true;
  }
  return /(?:file not found|file was removed|no such file|file has been deleted|file you were looking for could not be found)/i.test(
    resp.text,
  );
}

function extractFilename(ctx: HostContext, html: string, fallback?: string): string | undefined {
  const fnameInput = ctx.html.select(html, 'input[name="fname"]')[0]?.attrs.value?.trim();
  if (fnameInput) {
    return decodeHtmlEntities(fnameInput);
  }
  for (const selector of ["h2", "h1"]) {
    const heading = ctx.html.select(html, selector)[0]?.text.trim();
    if (heading && !/^(?:download|free download|error)$/i.test(heading)) {
      return heading.replace(/^Download\s+/i, "").trim() || undefined;
    }
  }
  const title = ctx.html.select(html, "title")[0]?.text.trim();
  if (title && !/file not found/i.test(title)) {
    const cleaned = decodeHtmlEntities(title)
      .replace(/^\s*Download\s+/i, "")
      .replace(/\s*[-|]\s*[^-|]+$/, "")
      .trim();
    if (cleaned) {
      return cleaned;
    }
  }
  return fallback;
}

function extractSize(html: string): number | undefined {
  const paren = /\(([0-9]+(?:[.,][0-9]+)?\s*(?:t|g|m|k)?i?b)\)/i.exec(html)?.[1];
  if (paren) {
    const parsed = parseHumanSize(paren);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  const label =
    /(?:file\s*)?size\s*:\s*(?:<[^>]+>\s*)*([0-9]+(?:[.,][0-9]+)?\s*(?:t|g|m|k)?i?b)/i.exec(
      html,
    )?.[1];
  return parseHumanSize(label);
}

function extractWaitSeconds(ctx: HostContext, html: string): number | null {
  const jqueryWait = /seconds\.html\(\s*(\d+)\s*\)/i.exec(html)?.[1];
  const jsSec = /\bvar\s+sec\s*=\s*(\d+)\s*;/i.exec(html)?.[1];
  const rawCustom = jqueryWait ?? jsSec;
  if (rawCustom) {
    const sec = Number.parseInt(rawCustom, 10);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(MAX_WAIT_SECONDS, sec);
    }
  }
  for (const selector of ["#countdown .seconds", "#countdown span", "#countdown"]) {
    const text = ctx.html.select(html, selector)[0]?.text.trim();
    const num = text ? /\b(\d+)\b/.exec(text)?.[1] : undefined;
    if (num) {
      const sec = Number.parseInt(num, 10);
      if (Number.isFinite(sec) && sec > 0) {
        return Math.min(MAX_WAIT_SECONDS, sec);
      }
    }
  }
  return null;
}

function extractDirectDownloadUrl(
  ctx: HostContext,
  resp: HttpResponse,
  requestedUrl: string,
): string | null {
  const ct = Object.entries(resp.headers).find(([k]) => k.toLowerCase() === "content-type")?.[1];
  if (ct && !/\b(?:text\/html|application\/xhtml)/i.test(ct) && resp.finalUrl !== requestedUrl) {
    return resp.finalUrl;
  }

  for (const selector of [
    "#direct_link a[href]",
    "a#direct_link[href]",
    "a.download-btn[href]",
    ".download-btn a[href]",
  ]) {
    const href = ctx.html.select(resp.text, selector)[0]?.attrs.href?.trim();
    if (href && !href.startsWith("#") && !/^javascript:/i.test(href)) {
      return resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(href));
    }
  }

  for (const anchor of ctx.html.select(resp.text, "a[href]")) {
    if (/click here to download/i.test(anchor.text)) {
      const href = anchor.attrs.href?.trim();
      if (href && !href.startsWith("#") && !/^javascript:/i.test(href)) {
        return resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(href));
      }
    }
  }
  return null;
}

function findDownloadForm(ctx: HostContext, pageUrl: string, html: string) {
  const forms = ctx.html.select(html, "form");
  const freeForm = forms.find((f) => f.attrs.name === "FREE1");
  if (freeForm) {
    const fields = collectFormFields(ctx, freeForm.html);
    if (fields.has("adblock_detected") && !fields.get("adblock_detected")?.trim()) {
      fields.set("adblock_detected", "0");
    }
    fields.set("download_free", "1");
    const actionAttr = freeForm.attrs.action?.trim() ?? "";
    const action =
      (actionAttr ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr)) : null) ?? pageUrl;
    return { op: "download2" as const, action, html: freeForm.html, fields };
  }

  for (const form of forms) {
    const fields = collectFormFields(ctx, form.html);
    const op = fields.get("op")?.trim().toLowerCase();
    if (op !== "download1" && op !== "download2") {
      continue;
    }
    if (op === "download1") {
      const btnVal =
        ctx.html.select(form.html, 'button[name="method_free"]')[0]?.attrs.value?.trim() ??
        ctx.html.select(form.html, 'button[name="method_free"]')[0]?.text.trim();
      fields.set("method_free", fields.get("method_free")?.trim() || btnVal || "Free Download");
      fields.set("download_free", "1");
      fields.delete("method_premium");
    } else {
      fields.set("download_free", "1");
    }
    const actionAttr = form.attrs.action?.trim() ?? "";
    const action =
      (actionAttr ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr)) : null) ?? pageUrl;
    return { op: op as "download1" | "download2", action, html: form.html, fields };
  }
  return null;
}

function detectTokenCaptcha(
  ctx: HostContext,
  html: string,
): { provider: "recaptcha" | "hcaptcha"; siteKey: string } | null {
  const rc = ctx.html.select(html, ".g-recaptcha[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim();
  if (rc) {
    return { provider: "recaptcha", siteKey: rc };
  }
  const hc = ctx.html.select(html, ".h-captcha[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim();
  if (hc) {
    return { provider: "hcaptcha", siteKey: hc };
  }
  return null;
}

export default defineHosterPlugin({
  manifest: {
    id: "freedl",
    name: "FreeDL",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid freedl url");
    }

    const resp = await fetchPage(ctx, `${parsed.baseUrl}/${parsed.fuid}`);
    if (isOffline(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`freedl returned HTTP ${resp.status}`);
    }

    return {
      state: "online",
      filename: extractFilename(ctx, resp.text, parsed.urlFilename),
      sizeBytes: extractSize(resp.text),
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid freedl url");
    }

    let reqUrl = `${parsed.baseUrl}/${parsed.fuid}`;
    let curResp = await fetchPage(ctx, reqUrl);
    let filename = extractFilename(ctx, curResp.text, parsed.urlFilename);

    for (let step = 0; step < MAX_STEPS; step += 1) {
      const direct = extractDirectDownloadUrl(ctx, curResp, reqUrl);
      if (direct) {
        return {
          url: direct,
          filename,
          headers: { Referer: curResp.finalUrl || reqUrl },
        };
      }

      if (isOffline(curResp)) {
        throw new Error("file not found on freedl");
      }
      if (
        /(?:only available for premium|upgrade your account|premium account is required)/i.test(
          curResp.text,
        )
      ) {
        throw new Error("premium only");
      }
      if (curResp.status < 200 || curResp.status >= 300) {
        throw new Error(`freedl returned HTTP ${curResp.status}`);
      }

      if (!filename) {
        filename = extractFilename(ctx, curResp.text, parsed.urlFilename);
      }

      const form = findDownloadForm(ctx, curResp.finalUrl || reqUrl, curResp.text);
      if (!form) {
        throw new Error("freedl download link not found");
      }

      const waitSeconds = extractWaitSeconds(ctx, curResp.text);
      if (waitSeconds !== null) {
        await ctx.wait(waitSeconds);
      }

      const code = decodeCodeCaptcha(form.html) ?? decodeCodeCaptcha(curResp.text);
      if (code !== null) {
        form.fields.set("code", code);
      } else if (/\/captchas\//i.test(form.html)) {
        throw new Error("freedl image captcha is not supported");
      }

      const captcha = detectTokenCaptcha(ctx, form.html) ?? detectTokenCaptcha(ctx, curResp.text);
      if (captcha) {
        const token = await ctx.captcha.solve({
          kind: "token",
          provider: captcha.provider,
          siteKey: captcha.siteKey,
          pageUrl: curResp.finalUrl || reqUrl,
        });
        if (captcha.provider === "hcaptcha") {
          form.fields.set("h-captcha-response", token);
        }
        form.fields.set("g-recaptcha-response", token);
      }

      const referer = curResp.finalUrl || reqUrl;
      reqUrl = form.action;
      curResp = await fetchPage(ctx, form.action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: referer,
        },
        body: encodeFormBody(form.fields),
      });
    }

    const finalDirect = extractDirectDownloadUrl(ctx, curResp, reqUrl);
    if (finalDirect) {
      return {
        url: finalDirect,
        filename,
        headers: { Referer: curResp.finalUrl || reqUrl },
      };
    }
    throw new Error("freedl download link not found");
  },
});
