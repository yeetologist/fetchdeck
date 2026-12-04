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
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[A-Za-z0-9.-]+\\.)?(?:prialepaste\\.com|anonymizer\\.link)/(?:f[a-z]?\\.php#[A-Za-z0-9+/=-]+|p/[A-Z0-9]{8})(?:\\?.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const HASH_RE = /#(.+)$/;
const REDIRECT_RE = /var url_redir\s*=\s*"(https?:\/\/[^/]+\/redirect[^"]*)"/i;
const TABLE_RE = /<table[^>]*>([\s\S]*?)<\/table>/i;
const HREF_RE = /href\s*=\s*["']([a-z]+:\/\/[^"']+)["']/gi;
const SITE_KEY_RE = /data-sitekey="([^"]+)"/i;
const MISSING_RE = /Entrada no existe/i;

async function fetchPage(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`anonymizer.link returned HTTP ${resp.status}`);
  }
  return resp;
}

function scrapeLinks(html: string): string[] {
  const scope = TABLE_RE.exec(html)?.[1] ?? html;
  const links: string[] = [];
  for (const match of scope.matchAll(HREF_RE)) {
    const link = decodeHtmlEntities(match[1]).trim();
    if (!links.includes(link)) {
      links.push(link);
    }
  }
  return links;
}

async function dereferenceHash(ctx: HostContext, url: string, hash: string): Promise<string[]> {
  const base = url.slice(0, url.indexOf("#"));
  const page = await fetchPage(ctx, base);
  const redirect = REDIRECT_RE.exec(page.text)?.[1];
  if (!redirect) {
    throw new Error("anonymizer.link redirect target not found");
  }
  const hopUrl = `${redirect}${encodeURIComponent(hash)}`;
  const hop = await fetchPage(ctx, hopUrl);
  if (!hop.finalUrl || hop.finalUrl === hopUrl) {
    throw new Error("anonymizer.link did not redirect to a file");
  }
  return [hop.finalUrl];
}

async function readPaste(ctx: HostContext, url: string): Promise<string[]> {
  const page = await fetchPage(ctx, url);
  if (MISSING_RE.test(page.text)) {
    throw new Error("anonymizer.link entry does not exist");
  }
  let html = page.text;
  const forms = ctx.html.select(html, "form");
  const captchaForm = forms.find(
    (form) => /recaptcha/i.test(form.attrs.class ?? "") || /recaptcha/i.test(form.html),
  );
  if (captchaForm) {
    const siteKey = SITE_KEY_RE.exec(captchaForm.html)?.[1] ?? SITE_KEY_RE.exec(html)?.[1];
    if (!siteKey) {
      throw new Error("anonymizer.link captcha site key not found");
    }
    const pageUrl = page.finalUrl || url;
    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "recaptcha",
      siteKey,
      pageUrl,
    });
    const fields = collectFormFields(ctx, captchaForm.html);
    fields.set("g-recaptcha-response", token);
    const action = captchaForm.attrs.action
      ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(captchaForm.attrs.action))
      : pageUrl;
    if (!action) {
      throw new Error("invalid anonymizer.link captcha form action");
    }
    const submitted = await ctx.http.fetch(action, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: pageUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(submitted)) {
      throw blockedError();
    }
    if (submitted.status < 200 || submitted.status >= 300) {
      throw new Error(`anonymizer.link captcha form returned HTTP ${submitted.status}`);
    }
    html = submitted.text;
  }
  const links = scrapeLinks(html);
  if (links.length === 0) {
    throw new Error("anonymizer.link entry contained no links");
  }
  return links;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "anonymizerlink",
    name: "anonymizer.link",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const hash = HASH_RE.exec(url)?.[1];
    if (hash && /\/f[a-z]?\.php/i.test(url)) {
      return dereferenceHash(ctx, url, hash);
    }
    return readPaste(ctx, url);
  },
});
