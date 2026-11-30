import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?mirrorace\\.(?:com|org)/m/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const ITEM_RE = /"(https?:\/\/mirrorace\.(?:com|org)\/m\/[A-Za-z0-9]+\/\d+\?t=[^"<>]*?)"/gi;
const FINAL_LINK_RE = /<a class="uk-button[^"]*"\s+href="(https?[^"<>]*?[?&]k=[^"<>]*?)"/i;

function findRecaptchaForm(
  ctx: HostContext,
  html: string,
): { action: string | undefined; html: string } | null {
  if (!/class="[^"]*g-recaptcha/i.test(html) && !/data-sitekey="[^"]+"/i.test(html)) {
    return null;
  }
  const forms = ctx.html.select(html, "form");
  const matching = forms.find((form) => /g-recaptcha/i.test(form.html)) ?? forms[0];
  return matching ? { action: matching.attrs.action, html: matching.html } : null;
}

function recaptchaKey(html: string): string | null {
  return (
    /class="[^"]*g-recaptcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*g-recaptcha[^"]*"/i.exec(html)?.[1] ??
    null
  );
}

async function submitCaptcha(
  ctx: HostContext,
  baseUrl: string,
  form: { action: string | undefined; html: string },
  token: string,
): Promise<{ html: string; finalUrl: string }> {
  const fields = collectFormFields(ctx, form.html);
  fields.set("g-recaptcha-response", token);
  const target = form.action
    ? resolveRelativeUrl(baseUrl, decodeHtmlEntities(form.action))
    : baseUrl;
  if (!target) {
    throw new Error("invalid mirrorace form action");
  }
  const resp = await ctx.http.fetch(target, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: baseUrl,
    },
    body: encodeFormBody(fields),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mirrorace form returned HTTP ${resp.status}`);
  }
  return { html: resp.text, finalUrl: resp.finalUrl || target };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mirrorace",
    name: "MirrorAce",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404 || />\s*Links Unavailable\s*</i.test(page.text)) {
      throw new Error("links not found on mirrorace");
    }
    if (page.status < 200 || page.status >= 300) {
      throw new Error(`mirrorace returned HTTP ${page.status}`);
    }

    let html = page.text;
    let pageUrl = page.finalUrl || url;

    const protection = ctx.html.select(html, "form").find((form) => form.attrs.id === "protection");
    if (protection && recaptchaKey(protection.html)) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "recaptcha",
        siteKey: recaptchaKey(protection.html) ?? "",
        pageUrl,
      });
      const stepped = await submitCaptcha(ctx, pageUrl, protection, token);
      html = stepped.html;
      pageUrl = stepped.finalUrl;
    }

    const items: string[] = [];
    for (const match of html.matchAll(ITEM_RE)) {
      if (!items.includes(match[1])) {
        items.push(match[1]);
      }
    }
    if (items.length === 0) {
      throw new Error("mirrorace mirror list not found");
    }

    const links: string[] = [];
    for (const item of items) {
      const itemPage = await ctx.http.fetch(item);
      if (isChallenge(itemPage)) {
        throw blockedError();
      }
      if (itemPage.status < 200 || itemPage.status >= 300) {
        continue;
      }
      let itemHtml = itemPage.text;
      let itemUrl = itemPage.finalUrl || item;

      const captchaForm = findRecaptchaForm(ctx, itemHtml);
      const key = recaptchaKey(itemHtml);
      if (captchaForm && key) {
        const token = await ctx.captcha.solve({
          kind: "token",
          provider: "recaptcha",
          siteKey: key,
          pageUrl: itemUrl,
        });
        const stepped = await submitCaptcha(ctx, itemUrl, captchaForm, token);
        itemHtml = stepped.html;
        itemUrl = stepped.finalUrl;
      }

      const finalLink = FINAL_LINK_RE.exec(itemHtml)?.[1]?.replace(/&amp;/g, "&");
      if (!finalLink) {
        continue;
      }
      if (/mirrorace\.(?:com|org)\//i.test(finalLink)) {
        const redirect = await ctx.http.fetch(finalLink);
        const target = redirect.finalUrl;
        if (target && target !== finalLink) {
          links.push(target);
        }
        continue;
      }
      links.push(finalLink);
    }

    if (links.length === 0) {
      throw new Error("mirrorace download links not found");
    }
    return links;
  },
});
