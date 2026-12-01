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
  type CheckResult,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:upstore\\.net|upsto\\.re)/([A-Za-z0-9]{2,})(?:/([^/?#]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED_RE =
  /^https?:\/\/(?:www\.)?(?:upstore\.net|upsto\.re)\/(?:account|main|faq|terms|privacy|contacts|dmca|premium|news|static|captcha)(?:$|[/?#])/i;
const OFFLINE_RE =
  /File not found|File was deleted by owner|File was deleted by administration|This file is no longer available/i;
const PREMIUM_ONLY_RE =
  /This file is available only for Premium users|max file size limit for free/i;
const MAX_WAIT_SECONDS = 600;

interface AcceptTermsResponse {
  t?: string;
  h?: string;
}

function parseUrl(url: string): { fileId: string; canonicalUrl: string } | null {
  if (RESERVED_RE.test(url)) {
    return null;
  }
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return {
    fileId: match[1],
    canonicalUrl: `https://upstore.net/${match[1]}`,
  };
}

function extractFileInfo(ctx: HostContext, html: string): { fileName?: string; fileSize?: number } {
  const heading =
    ctx.html.select(html, "h2.comment, h1, h2")[0]?.text.trim() ??
    /<title>\s*Download file\s+([^<]+?)\s*(?:&mdash;|—|-|\|)/i.exec(html)?.[1]?.trim();
  const fileName = heading ? decodeHtmlEntities(heading).trim() : undefined;

  const sizeMatch =
    /,\s*(\d+(?:[.,]\d+)?\s*(?:B|KB|MB|GB|TB|KiB|MiB|GiB))/i.exec(html) ??
    /<span[^>]*class=["'][^"']*size[^"']*["'][^>]*>([^<]+)</i.exec(html);
  const fileSize = sizeMatch ? parseHumanSize(decodeHtmlEntities(sizeMatch[1]).trim()) : undefined;

  return { fileName, fileSize };
}

function extractDirectLink(ctx: HostContext, html: string): string | null {
  for (const anchor of ctx.html.select(html, "div.center a[href]")) {
    const href = anchor.attrs.href?.trim();
    if (href && /^https?:\/\//i.test(href)) {
      return decodeHtmlEntities(href);
    }
  }
  const cdnMatch = /["'](https?:\/\/d\d+\.[^"'/]+\/l\/[^"']+)["']/i.exec(html);
  return cdnMatch ? decodeHtmlEntities(cdnMatch[1]) : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "upstore",
    name: "Upstore",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseUrl(url) !== null;
  },

  async checkOnline(ctx, url): Promise<CheckResult> {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid upstore url");
    }

    const resp = await ctx.http.fetch(parsed.canonicalUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`upstore returned HTTP ${resp.status}`);
    }

    const info = extractFileInfo(ctx, resp.text);
    return {
      state: "online",
      filename: info.fileName,
      sizeBytes: info.fileSize,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid upstore url");
    }

    let resp = await ctx.http.fetch(parsed.canonicalUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on upstore");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`upstore returned HTTP ${resp.status}`);
    }

    const info = extractFileInfo(ctx, resp.text);
    if (PREMIUM_ONLY_RE.test(resp.text)) {
      throw new Error("upstore file requires premium account");
    }

    const directInitial = extractDirectLink(ctx, resp.text);
    if (directInitial) {
      return {
        url: directInitial,
        filename: info.fileName,
        sizeBytes: info.fileSize,
      };
    }

    const freeForm = ctx.html
      .select(resp.text, "form")
      .find((form) => /Slow download|name=["']free["']/i.test(form.html));
    if (freeForm) {
      const fields = collectFormFields(ctx, freeForm.html);
      if (!fields.has("free")) {
        fields.set("free", "Slow download");
      }
      const action = freeForm.attrs.action?.trim() ?? "";
      const postUrl = action
        ? resolveRelativeUrl(resp.finalUrl || parsed.canonicalUrl, action)
        : resp.finalUrl || parsed.canonicalUrl;
      if (!postUrl) {
        throw new Error("invalid upstore free form action");
      }
      resp = await ctx.http.fetch(postUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: resp.finalUrl || parsed.canonicalUrl,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`upstore slow-download step returned HTTP ${resp.status}`);
      }
    }

    const acceptParam =
      /acceptterms\/\?s=([A-Za-z0-9_-]+)/i.exec(resp.text)?.[1] ??
      /\bs\s*[:=]\s*['"]([A-Za-z0-9_-]+)['"]/i.exec(resp.text)?.[1];
    if (acceptParam && !/var\s+sec\s*=/i.test(resp.text)) {
      const acceptResp = await ctx.http.fetch(
        `https://upstore.net/main/acceptterms/?s=${encodeURIComponent(acceptParam)}&ajax=1`,
        {
          headers: {
            "X-Requested-With": "XMLHttpRequest",
            Referer: resp.finalUrl || parsed.canonicalUrl,
          },
        },
      );
      if (isChallenge(acceptResp)) {
        throw blockedError();
      }
      if (acceptResp.status < 200 || acceptResp.status >= 300) {
        throw new Error(`upstore acceptterms returned HTTP ${acceptResp.status}`);
      }
      let parsedTerms: AcceptTermsResponse | null = null;
      try {
        parsedTerms = parseJsonObject<AcceptTermsResponse>(acceptResp.text, "upstore acceptterms");
      } catch {
        parsedTerms = null;
      }
      const nextForm = ctx.html.select(resp.text, "form")[0];
      if (nextForm && parsedTerms?.h) {
        const fields = collectFormFields(ctx, nextForm.html);
        fields.set("h", parsedTerms.h);
        if (parsedTerms.t) {
          fields.set("t", parsedTerms.t);
        }
        const action = nextForm.attrs.action?.trim() ?? "";
        const postUrl = action
          ? resolveRelativeUrl(resp.finalUrl || parsed.canonicalUrl, action)
          : resp.finalUrl || parsed.canonicalUrl;
        if (!postUrl) {
          throw new Error("invalid upstore terms form action");
        }
        resp = await ctx.http.fetch(postUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: resp.finalUrl || parsed.canonicalUrl,
          },
          body: encodeFormBody(fields),
        });
        if (isChallenge(resp)) {
          throw blockedError();
        }
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`upstore terms POST returned HTTP ${resp.status}`);
        }
      }
    }

    if (PREMIUM_ONLY_RE.test(resp.text)) {
      throw new Error("upstore file requires premium account");
    }

    const secMatch = /var\s+sec\s*=\s*(\d+)/i.exec(resp.text);
    if (secMatch) {
      const secs = Number.parseInt(secMatch[1], 10);
      if (Number.isFinite(secs) && secs > 0) {
        if (secs > MAX_WAIT_SECONDS) {
          throw new Error("upstore wait limit exceeded: retry later");
        }
        await ctx.wait(secs);
      }
    }

    const directBeforeCaptcha = extractDirectLink(ctx, resp.text);
    if (directBeforeCaptcha) {
      return {
        url: directBeforeCaptcha,
        filename: info.fileName,
        sizeBytes: info.fileSize,
      };
    }

    const finalForm =
      ctx.html
        .select(resp.text, "form")
        .find((form) => /h-captcha|g-recaptcha|hash|kpw/i.test(form.html)) ??
      ctx.html.select(resp.text, "form")[0];
    if (!finalForm) {
      throw new Error("upstore final download form not found");
    }

    const finalFields = collectFormFields(ctx, finalForm.html);
    const siteKey =
      /data-sitekey=["']([^"']+)["']/i.exec(finalForm.html)?.[1] ??
      /data-sitekey=["']([^"']+)["']/i.exec(resp.text)?.[1];
    if (siteKey) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "hcaptcha",
        siteKey,
        pageUrl: resp.finalUrl || parsed.canonicalUrl,
      });
      finalFields.set("g-recaptcha-response", token);
      finalFields.set("h-captcha-response", token);
      finalFields.set("kpw", "spam");
      finalFields.set("antispam", "spam");
    }

    const action = finalForm.attrs.action?.trim() ?? "";
    const finalPostUrl = action
      ? resolveRelativeUrl(resp.finalUrl || parsed.canonicalUrl, action)
      : resp.finalUrl || parsed.canonicalUrl;
    if (!finalPostUrl) {
      throw new Error("invalid upstore final form action");
    }

    const dlResp = await ctx.http.fetch(finalPostUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: resp.finalUrl || parsed.canonicalUrl,
      },
      body: encodeFormBody(finalFields),
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`upstore final POST returned HTTP ${dlResp.status}`);
    }

    const directUrl = extractDirectLink(ctx, dlResp.text);
    if (!directUrl) {
      throw new Error("upstore download link not found");
    }
    return {
      url: directUrl,
      filename: info.fileName,
      sizeBytes: info.fileSize,
    };
  },
});
