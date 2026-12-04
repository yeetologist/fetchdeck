import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = [
  "compupaste.com",
  "lupaste.com",
  "pfree.gatonplayseries.com",
  "avohdlinks.latinomegahd.net",
  "hopepaste.download",
  "fullpaste.todofullxd.com",
  "box.sphinxanime.net",
  "multipaste.org",
];
const HOST_PATTERN = HOSTS.map((host) => host.replace(/\./g, "\\.")).join("|");
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOST_PATTERN})/(?:index\\.php)?\\?v=([A-Za-z0-9\\-]+)(?:[&#].*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /no existe\s*</i;
const RAW_LINK_RE = /https?:\/\/[^\s"'<>\\]+/gi;

function hostOf(url: string): string {
  return /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(url)?.[1]?.toLowerCase() ?? "";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "compupaste",
    name: "CompuPaste",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const target = url.replace(/^http:\/\//i, "https://");
    let resp = await ctx.http.fetch(target);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("paste not found on compupaste");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`compupaste returned HTTP ${resp.status}`);
    }

    let html = resp.text;
    const captchaForm = ctx.html
      .select(html, "form")
      .find((form) => /g-recaptcha|data-sitekey/i.test(form.html));
    if (captchaForm) {
      const siteKey = /data-sitekey="([^"]+)"/i.exec(captchaForm.html)?.[1];
      if (!siteKey) {
        throw new Error("compupaste captcha form without site key");
      }
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "recaptcha",
        siteKey,
        pageUrl: resp.finalUrl || target,
      });
      const fields = collectFormFields(ctx, captchaForm.html);
      fields.set("g-recaptcha-response", token);
      const action = captchaForm.attrs.action;
      if (!action) {
        throw new Error("compupaste captcha form without action");
      }
      const actionUrl = resolveRelativeUrl(resp.finalUrl || target, action);
      if (!actionUrl) {
        throw new Error("invalid compupaste captcha action");
      }
      resp = await ctx.http.fetch(actionUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: target,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`compupaste captcha POST returned HTTP ${resp.status}`);
      }
      html = resp.text;
    }

    const pasteBlock =
      /class\s*=\s*"tab_content"[^>]*>\s*([\s\S]*?)"wp-pagenavi"\s*>/i.exec(html)?.[1] ??
      /class\s*=\s*"tab_content"[^>]*>\s*([\s\S]*?)>\s*Reportar\s*<\/a>/i.exec(html)?.[1] ??
      html;

    const pageHost = hostOf(resp.finalUrl || target);
    const links: string[] = [];
    for (const match of pasteBlock.match(RAW_LINK_RE) ?? []) {
      const link = decodeHtmlEntities(match).replace(/[),.;]+$/, "");
      if (!/^https?:\/\//i.test(link)) {
        continue;
      }
      if (hostOf(link) === pageHost || this.canHandle(link)) {
        continue;
      }
      if (!links.includes(link)) {
        links.push(link);
      }
    }
    if (links.length === 0) {
      throw new Error("compupaste page contained no download links");
    }

    const h3s = [...html.matchAll(/<h3>([^<]+)<\/h3>/gi)].map((m) =>
      decodeHtmlEntities(m[1]).trim(),
    );
    const rawTitle =
      h3s[h3s.length - 1] ?? /<title>([^<]+)<\/title>/i.exec(html)?.[1]?.trim() ?? undefined;

    return { packageName: rawTitle, links };
  },
});
