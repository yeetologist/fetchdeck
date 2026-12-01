import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  parseJsonObject,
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

const URL_PATTERN =
  "^https?://(?:www\\.)?datanodes\\.to/(?:embed-|e/|d/)?([a-z0-9]{12})(?:\\.html|/[^/?#]+)?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const DEFAULT_REFERER = "https://datanodes.to/users";
const MAX_STEPS = 5;
const MAX_WAIT_SECONDS = 600;

interface JsonDownloadReply {
  readonly url?: string;
}

function parseUrl(url: string): { fuid: string; urlFilename?: string } | null {
  const match = URL_RE.exec(url);
  if (!match || /[?&]op=/i.test(url)) {
    return null;
  }
  return { fuid: match[1] };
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
  return /(?:file not found|file was removed|no such file|file has been deleted)/i.test(resp.text);
}

function extractFilename(ctx: HostContext, html: string, fallback?: string): string | undefined {
  const fileActionsLink =
    ctx.html.select(html, "file-actions[link]")[0]?.attrs.link?.trim() ??
    /file-actions\s+[^>]*link=["']([^"']+)["']/i.exec(html)?.[1];
  if (fileActionsLink) {
    const match = /^https?:\/\/[^/]+\/[a-z0-9]{12}\/([^/?#]+)/i.exec(fileActionsLink);
    if (match?.[1]) {
      return decodeHtmlEntities(match[1]).trim();
    }
  }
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
      .replace(/\s*[-|]\s*DataNodes.*$/i, "")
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
  const attrWait = /\bcountdown=["'](\d+)["']/i.exec(html)?.[1];
  if (attrWait) {
    const sec = Number.parseInt(attrWait, 10);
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

function extractDirectUrl(
  ctx: HostContext,
  resp: HttpResponse,
  requestedUrl: string,
): string | null {
  const trimmed = resp.text.trim();
  if (trimmed.startsWith("{")) {
    const data = parseJsonObject<JsonDownloadReply>(trimmed, "datanodes download");
    if (typeof data.url === "string" && data.url.trim()) {
      let url = data.url.trim();
      if (/^https%3A%2F/i.test(url)) {
        try {
          url = decodeURIComponent(url);
        } catch {
          // Keep raw url when percent-decoding fails.
        }
      }
      url = url.replace(/[\r\n]/g, "");
      if (/^https?:\/\//i.test(url)) {
        return url;
      }
    }
  }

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
  return null;
}

interface PreparedForm {
  readonly action: string;
  readonly html: string;
  readonly fields: Map<string, string>;
}

function prepareForm(
  ctx: HostContext,
  html: string,
  pageUrl: string,
  fuid: string,
): PreparedForm | null {
  const forms = ctx.html.select(html, "form");
  const downloadForm = forms.find((f) => f.attrs.id === "downloadForm");
  const opForm = forms.find((f) => {
    const op = collectFormFields(ctx, f.html).get("op")?.trim().toLowerCase();
    return op === "download1" || op === "download2";
  });
  const chosen = downloadForm ?? opForm;
  if (chosen) {
    const fields = collectFormFields(ctx, chosen.html);
    const op = (fields.get("op") ?? (downloadForm ? "download1" : "")).trim().toLowerCase();
    if (op === "download1") {
      fields.set("op", "download1");
      const btnVal =
        ctx.html.select(chosen.html, 'button[name="method_free"]')[0]?.attrs.value?.trim() ??
        ctx.html.select(chosen.html, 'button[name="method_free"]')[0]?.text.trim();
      fields.set("method_free", fields.get("method_free")?.trim() || btnVal || "Free Download");
      fields.delete("method_premium");
    } else if (op === "download2") {
      fields.set("g_captch__a", "1");
    }
    const actionAttr = chosen.attrs.action?.trim() ?? "";
    const action =
      (actionAttr ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr)) : null) ?? pageUrl;
    return { action, html: chosen.html, fields };
  }

  const countdownEl = ctx.html.select(html, "download-countdown")[0];
  if (countdownEl || /\bcountdown=["']\d+["']/i.test(html)) {
    const attrs = countdownEl?.attrs ?? {};
    const rand = attrs.rand ?? /\brand=["']([^"']+)["']/i.exec(html)?.[1] ?? "";
    const dlToken = attrs["dl-token"] ?? /\bdl-token=["']([^"']+)["']/i.exec(html)?.[1];
    const refererAttr = attrs.referer ?? /\breferer=["']([^"']*)["']/i.exec(html)?.[1];
    const freeMethodAttr =
      attrs["free-method"] ?? /\bfree-method=["']([^"']+)["']/i.exec(html)?.[1];
    const captchaAttr = attrs["captcha-html"] ?? /\bcaptcha-html=["']([^"']*)["']/i.exec(html)?.[1];

    const fields = new Map<string, string>([
      ["op", "download2"],
      ["g_captch__a", "1"],
      ["id", fuid],
      ["rand", rand],
    ]);
    if (dlToken) {
      fields.set("dl_token", dlToken);
    }
    fields.set("referer", refererAttr ? decodeHtmlEntities(refererAttr) : pageUrl);
    fields.set(
      "method_free",
      freeMethodAttr ? decodeHtmlEntities(freeMethodAttr) : "Free Download >>",
    );
    fields.set("method_premium", "");

    const decodedCaptchaHtml = captchaAttr ? decodeHtmlEntities(captchaAttr) : "";
    if (decodedCaptchaHtml) {
      for (const [k, v] of collectFormFields(ctx, decodedCaptchaHtml)) {
        fields.set(k, v);
      }
    }
    return { action: pageUrl, html: decodedCaptchaHtml || html, fields };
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
    id: "datanodes",
    name: "DataNodes",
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
      throw new Error("invalid datanodes url");
    }

    const resp = await fetchPage(ctx, `https://datanodes.to/${parsed.fuid}`, {
      headers: { Referer: DEFAULT_REFERER },
    });
    if (isOffline(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`datanodes returned HTTP ${resp.status}`);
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
      throw new Error("invalid datanodes url");
    }

    let reqUrl = `https://datanodes.to/${parsed.fuid}`;
    let curResp = await fetchPage(ctx, reqUrl, {
      headers: { Referer: DEFAULT_REFERER },
    });
    let filename = extractFilename(ctx, curResp.text, parsed.urlFilename);

    for (let step = 0; step < MAX_STEPS; step += 1) {
      const direct = extractDirectUrl(ctx, curResp, reqUrl);
      if (direct) {
        return {
          url: direct,
          filename,
          headers: { Referer: curResp.finalUrl || reqUrl },
        };
      }

      if (isOffline(curResp)) {
        throw new Error("file not found on datanodes");
      }
      if (/>\s*Not allowed from domain you/i.test(curResp.text)) {
        throw new Error("datanodes referer rejected");
      }
      if (
        /(?:only available for premium|upgrade your account|premium account is required)/i.test(
          curResp.text,
        )
      ) {
        throw new Error("premium only");
      }
      if (curResp.status < 200 || curResp.status >= 300) {
        throw new Error(`datanodes returned HTTP ${curResp.status}`);
      }

      if (!filename) {
        filename = extractFilename(ctx, curResp.text, parsed.urlFilename);
      }

      const form = prepareForm(ctx, curResp.text, curResp.finalUrl || reqUrl, parsed.fuid);
      if (!form) {
        throw new Error("datanodes download link not found");
      }

      const waitSeconds = extractWaitSeconds(ctx, curResp.text);
      if (waitSeconds !== null) {
        await ctx.wait(waitSeconds);
      }

      const code = decodeCodeCaptcha(form.html) ?? decodeCodeCaptcha(curResp.text);
      if (code !== null) {
        form.fields.set("code", code);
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

    const finalDirect = extractDirectUrl(ctx, curResp, reqUrl);
    if (finalDirect) {
      return {
        url: finalDirect,
        filename,
        headers: { Referer: curResp.finalUrl || reqUrl },
      };
    }
    throw new Error("datanodes download link not found");
  },
});
