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

const URL_PATTERN = "^https?://(?:www\\.)?alfafile\\.net/file/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://alfafile.net";
const MAX_WAIT_SECS = 600;

interface StartTimerResponse {
  readonly html?: string;
  readonly redirect_url?: string;
  readonly timer?: number;
}

interface PageMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): PageMeta {
  const rawName = /id="st_file_name" title="([^<>"]*)"/i.exec(html)?.[1];
  const rawSize = /<span class="size">([^<>"]*)<\/span>/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

function detectCaptcha(
  html: string,
): { provider: "recaptcha" | "turnstile"; siteKey: string } | null {
  const turnstileKey =
    /class="[^"]*cf-turnstile[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*cf-turnstile[^"]*"/i.exec(html)?.[1];
  if (turnstileKey) {
    return { provider: "turnstile", siteKey: turnstileKey };
  }
  const recaptchaKey =
    /class="[^"]*g-recaptcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*g-recaptcha[^"]*"/i.exec(html)?.[1];
  return recaptchaKey ? { provider: "recaptcha", siteKey: recaptchaKey } : null;
}

function findDownloadForm(
  ctx: HostContext,
  html: string,
): { action: string | undefined; html: string } | null {
  const forms = ctx.html.select(html, "form");
  const bySubmit = forms.find((form) => /value="send"/i.test(form.html));
  if (bySubmit) {
    return { action: bySubmit.attrs.action, html: bySubmit.html };
  }
  const byCaptcha = forms.find((form) => /g-recaptcha|cf-turnstile/i.test(form.html));
  if (byCaptcha) {
    return { action: byCaptcha.attrs.action, html: byCaptcha.html };
  }
  return forms.length === 1 ? { action: forms[0].attrs.action, html: forms[0].html } : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "alfafile",
    name: "AlfaFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`alfafile returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid alfafile url");
    }
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404 || page.status === 410) {
      throw new Error("file not found on alfafile");
    }
    if (page.status < 200 || page.status >= 300) {
      throw new Error(`alfafile returned HTTP ${page.status}`);
    }
    const meta = extractMeta(page.text, fid);

    const timerResp = await ctx.http.fetch(`${BASE}/download/start_timer/${fid}`, {
      headers: {
        Accept: "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        Referer: page.finalUrl || url,
      },
    });
    if (isChallenge(timerResp)) {
      throw blockedError();
    }
    if (timerResp.status < 200 || timerResp.status >= 300) {
      throw new Error(`alfafile start_timer returned HTTP ${timerResp.status}`);
    }
    const timer = parseJsonObject<StartTimerResponse>(timerResp.text, "alfafile start_timer");
    const timerHtml = timer.html ?? "";
    if (
      /This file can be downloaded by premium users only|You can download files up to/i.test(
        timerHtml,
      )
    ) {
      throw new Error("alfafile file requires a premium account");
    }
    const minutesLeft = /Try again in (\d+) minutes/i.exec(timerHtml)?.[1];
    if (minutesLeft) {
      throw new Error(`alfafile download limit: retry in ${minutesLeft} minutes`);
    }
    if (!timer.redirect_url) {
      throw new Error("alfafile start_timer returned no redirect");
    }
    const waitSecs = typeof timer.timer === "number" ? timer.timer : 0;
    if (waitSecs > MAX_WAIT_SECS) {
      throw new Error("alfafile wait time too long");
    }
    if (waitSecs > 0) {
      await ctx.wait(waitSecs);
    }

    const freePage = await ctx.http.fetch(
      resolveRelativeUrl(BASE, timer.redirect_url) ?? timer.redirect_url,
      {
        headers: { Referer: page.finalUrl || url },
      },
    );
    if (isChallenge(freePage)) {
      throw blockedError();
    }
    if (freePage.status === 404) {
      throw new Error("alfafile free page missing");
    }
    if (freePage.status < 200 || freePage.status >= 300) {
      throw new Error(`alfafile free page returned HTTP ${freePage.status}`);
    }

    const form = findDownloadForm(ctx, freePage.text);
    if (!form) {
      throw new Error("alfafile download form not found");
    }
    const fields = collectFormFields(ctx, form.html);
    const captcha = detectCaptcha(freePage.text);
    if (captcha) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: captcha.provider,
        siteKey: captcha.siteKey,
        pageUrl: freePage.finalUrl || url,
      });
      fields.set(
        captcha.provider === "turnstile" ? "cf-turnstile-response" : "g-recaptcha-response",
        token,
      );
    }

    const freePageUrl = freePage.finalUrl || url;
    const target = form.action
      ? resolveRelativeUrl(freePageUrl, decodeHtmlEntities(form.action))
      : freePageUrl;
    if (!target) {
      throw new Error("invalid alfafile form action");
    }
    const submitted = await ctx.http.fetch(target, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: freePageUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(submitted)) {
      throw blockedError();
    }
    if (submitted.status < 200 || submitted.status >= 300) {
      throw new Error(`alfafile download form returned HTTP ${submitted.status}`);
    }
    if (detectCaptcha(submitted.text)) {
      throw new Error("alfafile captcha rejected");
    }

    const rawLink =
      /href="(https:\/\/[^<>"]*?)" class="big_button"><span>\s*Download<\/span>/i.exec(
        submitted.text,
      )?.[1] ??
      /"(https?:\/\/[a-z0-9-]+\.alfafile\.net\/dl\/[^<>"]*?)"/i.exec(submitted.text)?.[1] ??
      /"(https?:\/\/[a-z0-9-]+\.alfafile\.[a-z]+\/download\/[^<>"]*?)"/i.exec(submitted.text)?.[1];
    if (!rawLink) {
      throw new Error("alfafile download link not found");
    }

    return {
      url: decodeHtmlEntities(rawLink),
      filename: meta.filename,
      headers: { Referer: freePageUrl },
    };
  },
});
