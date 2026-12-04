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

const URL_PATTERN =
  "^https?://(?:www\\.)?keepshield\\.org/((?:safe|katf)/[a-f0-9]{8,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractPath(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function findCaptchaForm(ctx: HostContext, html: string) {
  const forms = ctx.html.select(html, "form");
  return (
    forms.find((f) => f.attrs.id === "captcha-form") ??
    forms.find((f) => collectFormFields(ctx, f.html).has("captcha_submit")) ??
    null
  );
}

function findPasswordForm(ctx: HostContext, html: string) {
  return (
    ctx.html
      .select(html, "form")
      .find((f) => collectFormFields(ctx, f.html).has("password_submit")) ?? null
  );
}

function extractTitle(ctx: HostContext, html: string): string | undefined {
  const raw =
    /<title>\s*([^<]+?)\s*-\s*KeepShield\s*<\/title>/i.exec(html)?.[1] ??
    ctx.html.select(html, "title")[0]?.text;
  if (!raw) {
    return undefined;
  }
  const clean = decodeHtmlEntities(raw)
    .replace(/\s*-\s*KeepShield.*$/i, "")
    .replace(/Protected Links/gi, "")
    .trim();
  return clean || undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "keepshield",
    name: "KeepShield",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const path = extractPath(url);
    if (!path) {
      throw new Error("invalid keepshield url");
    }

    let curUrl = `https://keepshield.org/${path}`;
    let resp = await ctx.http.fetch(curUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("keepshield folder not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`keepshield returned HTTP ${resp.status}`);
    }

    if (findPasswordForm(ctx, resp.text)) {
      throw new Error("keepshield password protected");
    }

    const captchaForm = findCaptchaForm(ctx, resp.text);
    if (captchaForm) {
      const fields = collectFormFields(ctx, captchaForm.html);
      const pageUrl = resp.finalUrl || curUrl;
      const turnstileKey =
        ctx.html
          .select(captchaForm.html, ".cf-turnstile[data-sitekey]")[0]
          ?.attrs["data-sitekey"]?.trim() ??
        ctx.html.select(resp.text, ".cf-turnstile[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim();
      const recaptchaKey =
        ctx.html
          .select(captchaForm.html, ".g-recaptcha[data-sitekey]")[0]
          ?.attrs["data-sitekey"]?.trim() ??
        ctx.html.select(resp.text, ".g-recaptcha[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim();

      if (turnstileKey) {
        const token = await ctx.captcha.solve({
          kind: "token",
          provider: "turnstile",
          siteKey: turnstileKey,
          pageUrl,
        });
        fields.set("cf-turnstile-response", token);
      } else if (recaptchaKey) {
        const token = await ctx.captcha.solve({
          kind: "token",
          provider: "recaptcha",
          siteKey: recaptchaKey,
          pageUrl,
        });
        fields.set("g-recaptcha-response", token);
      } else {
        throw new Error("keepshield captcha provider not supported");
      }

      const actionAttr = captchaForm.attrs.action?.trim() ?? "";
      const action =
        (actionAttr ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr)) : null) ??
        pageUrl;
      curUrl = action;
      resp = await ctx.http.fetch(action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: pageUrl,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`keepshield captcha POST returned HTTP ${resp.status}`);
      }
      if (findCaptchaForm(ctx, resp.text)) {
        throw new Error("keepshield captcha rejected");
      }
    }

    const waitForm = ctx.html.select(resp.text, "form#timer-form")[0];
    if (waitForm) {
      const pageUrl = resp.finalUrl || curUrl;
      const fields = collectFormFields(ctx, waitForm.html);
      const actionAttr = waitForm.attrs.action?.trim() ?? "";
      const action =
        (actionAttr ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr)) : null) ??
        pageUrl;
      curUrl = action;
      resp = await ctx.http.fetch(action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: pageUrl,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`keepshield timer POST returned HTTP ${resp.status}`);
      }
    }

    const packageName = extractTitle(ctx, resp.text);
    const links: string[] = [];
    const seen = new Set<string>();

    const allLinksJson = /var\s+allLinks\s*=\s*(\[[^\]]+\])\s*;/i.exec(resp.text)?.[1];
    if (allLinksJson) {
      let parsedArr: unknown;
      try {
        parsedArr = JSON.parse(allLinksJson);
      } catch {
        throw new Error("keepshield allLinks returned invalid JSON");
      }
      if (Array.isArray(parsedArr)) {
        for (const entry of parsedArr) {
          if (typeof entry === "string" && /^https?:\/\//i.test(entry.trim())) {
            const val = entry.trim();
            if (!seen.has(val)) {
              seen.add(val);
              links.push(val);
            }
          }
        }
      }
    }

    if (links.length === 0) {
      for (const match of resp.text.matchAll(/data-check-url=["'](https?:\/\/[^"']+)["']/gi)) {
        const val = decodeHtmlEntities(match[1]).trim();
        if (!seen.has(val)) {
          seen.add(val);
          links.push(val);
        }
      }
    }

    if (links.length === 0) {
      throw new Error("keepshield links not found");
    }

    return { packageName, links };
  },
});
