import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// `urlPatterns` is matched by the Rust `regex` crate, which has no lookahead, so the
// `/d/` direct-download guard lives in `canHandle` only.
const PATTERN = "^https?://(?:www\\.)?mountfile\\.net/[A-Za-z0-9]+(?:[/?#].*)?$";
const URL_PATTERN = "^https?://(?:www\\.)?mountfile\\.net/(?!d/)([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_WAIT_SECS = 600;
const OFFLINE_RE = />\s*File not found\s*<|File was deleted by owner/i;
const ROOT_URL_RE = /^https?:\/\/(?:www\.)?mountfile\.net\/?(?:[?#].*)?$/i;
const META_RE =
  /<h2\s*style\s*=\s*"margin:0"\s*>\s*([^<"]*?)\s*<\/h2>\s*<div\s*class\s*=\s*"comment"\s*>\s*([0-9.,\sTGKBM]+)/i;
const PREMIUM_RE =
  /Unfortunately, it can be downloaded only with premium|You have reached a download limit for today|daily downloadlimit reached/i;
const SLOTS_RE = /All slots for the slow download are in use now/i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function parsePage(html: string): PageMeta {
  const info = META_RE.exec(html);
  const rawName = info?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() || undefined : undefined,
    sizeBytes: parseHumanSize(info?.[2]),
  };
}

type Captcha = { readonly provider: "recaptcha" | "hcaptcha"; readonly siteKey: string };

function detectCaptcha(html: string): Captcha | null {
  const genericKey = /data-sitekey="([^"]+)"/i.exec(html)?.[1];
  if (genericKey) {
    const provider = /h-captcha|hcaptcha/i.test(html) ? "hcaptcha" : "recaptcha";
    return { provider, siteKey: genericKey };
  }
  const recaptchaKey = /grecaptcha\.render\(\s*'([^']+)'/i.exec(html)?.[1];
  return recaptchaKey ? { provider: "recaptcha", siteKey: recaptchaKey } : null;
}

function checkErrors(html: string): void {
  if (PREMIUM_RE.test(html)) {
    throw new Error("mountfile file is premium only or the daily limit is reached");
  }
  if (SLOTS_RE.test(html)) {
    throw new Error("mountfile free download slots are in use");
  }
}

async function post(ctx: HostContext, pageUrl: string, body: string) {
  const resp = await ctx.http.fetch(pageUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: pageUrl,
    },
    body,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mountfile returned HTTP ${resp.status}`);
  }
  return resp.text;
}

function findDirectLink(html: string): string | undefined {
  return (
    /"(https?:\/\/d\d+\.mountfile\.net\/[^"<>\s]*?)"/i.exec(html)?.[1] ??
    /<div\s*style="margin: 10px auto 20px"\s*class="center">\s*<a\s*href="(https?:\/\/[^"]+?)"/i.exec(
      html,
    )?.[1]
  );
}

export default defineHosterPlugin({
  manifest: {
    id: "mountfile",
    name: "MountFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      OFFLINE_RE.test(resp.text) ||
      ROOT_URL_RE.test(resp.finalUrl)
    ) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`mountfile returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text);
    if (!meta.filename) {
      return { state: "offline" };
    }
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid mountfile url");
    }
    const fid = match[1];
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      OFFLINE_RE.test(resp.text) ||
      ROOT_URL_RE.test(resp.finalUrl)
    ) {
      throw new Error("file not found on mountfile");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`mountfile returned HTTP ${resp.status}`);
    }
    const pageUrl = resp.finalUrl || url;
    const meta = parsePage(resp.text);
    checkErrors(resp.text);

    const step1 = await post(ctx, pageUrl, `free=Slow+download&hash=${fid}`);
    checkErrors(step1);
    let html = step1;
    const captcha = detectCaptcha(step1);
    if (captcha) {
      const waitSecs = Number(/var sec = (\d+)/.exec(step1)?.[1] ?? 0);
      if (Number.isFinite(waitSecs) && waitSecs > 0) {
        if (waitSecs > MAX_WAIT_SECS) {
          throw new Error("mountfile wait time too long");
        }
        await ctx.wait(waitSecs);
      }
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: captcha.provider,
        siteKey: captcha.siteKey,
        pageUrl,
      });
      const extra =
        captcha.provider === "hcaptcha" ? `&h-captcha-response=${encodeURIComponent(token)}` : "";
      html = await post(
        ctx,
        pageUrl,
        `free=Get+download+link&hash=${fid}&g-recaptcha-response=${encodeURIComponent(token)}${extra}`,
      );
      checkErrors(html);
    }

    const directUrl = findDirectLink(html);
    if (!directUrl) {
      throw new Error("mountfile download link not found");
    }
    return {
      url: decodeHtmlEntities(directUrl),
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
