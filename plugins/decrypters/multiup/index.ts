import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:multiup\\.(?:io|eu)|goflix\\.sbs)";
const FILE_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:(?:en|fr)/)?(?:download|mirror)/([a-f0-9]{32})(?:/[^?#]*)?(?:[/?#].*)?$`;
const PROJECT_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:(?:en|fr)/)?project/([a-f0-9]{32})(?:[/?#].*)?$`;
const FILE_RE = new RegExp(FILE_PATTERN, "i");
const PROJECT_RE = new RegExp(PROJECT_PATTERN, "i");
const OFFLINE_RE =
  /The file does not exist any more\.|>\s*File not found|>\s*No link currently available/i;

interface CaptchaInfo {
  readonly provider: "turnstile" | "hcaptcha" | "recaptcha";
  readonly siteKey: string;
}

function detectCaptcha(html: string): CaptchaInfo | null {
  const turnstile =
    /class="[^"]*cf-turnstile[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*cf-turnstile[^"]*"/i.exec(html)?.[1];
  if (turnstile) {
    return { provider: "turnstile", siteKey: turnstile };
  }
  const hcaptcha =
    /class="[^"]*h-captcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*h-captcha[^"]*"/i.exec(html)?.[1];
  if (hcaptcha) {
    return { provider: "hcaptcha", siteKey: hcaptcha };
  }
  const recaptcha =
    /class="[^"]*g-recaptcha[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*g-recaptcha[^"]*"/i.exec(html)?.[1];
  return recaptcha ? { provider: "recaptcha", siteKey: recaptcha } : null;
}

function extractCandidates(html: string): string[] {
  const links: string[] = [];
  for (const match of html.matchAll(/\s+link\s*=\s*"([^"]+)"/gi)) {
    if (!links.includes(match[1])) {
      links.push(match[1]);
    }
  }
  if (links.length > 0) {
    return links;
  }
  for (const match of html.matchAll(/\s+href\s*=\s*"([^"]+)"\s/gi)) {
    if (!links.includes(match[1])) {
      links.push(match[1]);
    }
  }
  return links;
}

function extractMeta(html: string): { filename?: string; sizeBytes?: number } {
  const title =
    /<title>\s*Download\s*(.*?)\s*-\s*Mirror/i.exec(html)?.[1] ??
    /<title>\s*Mirror list\s*(.*?)\s*-\s*Mirror/i.exec(html)?.[1] ??
    /<meta name="description" content="Download\s*(.*?)\s*\(/i.exec(html)?.[1];
  const rawSize =
    /Size\s*:\s*([0-9.]+\s*[GMK]iB)\s*<br/i.exec(html)?.[1] ??
    /"description"\s*content\s*=\s*"\s*(?:Mirror\s*list|Download)\s*.*?\(([0-9.]+\s*[GMK]iB)\)/i.exec(
      html,
    )?.[1];
  return {
    filename: title ? decodeHtmlEntities(title).trim() : undefined,
    sizeBytes: parseHumanSize(rawSize),
  };
}

async function passCaptcha(
  ctx: HostContext,
  html: string,
  pageUrl: string,
  captcha: CaptchaInfo,
): Promise<{ html: string; finalUrl: string }> {
  const forms = ctx.html.select(html, "form");
  const form = forms.find((entry) => /captcha/i.test(entry.html)) ?? forms[0];
  if (!form) {
    throw new Error("multiup captcha form not found");
  }
  const fields = collectFormFields(ctx, form.html);
  const token = await ctx.captcha.solve({
    kind: "token",
    provider: captcha.provider,
    siteKey: captcha.siteKey,
    pageUrl,
  });
  fields.set(
    captcha.provider === "turnstile" ? "cf-turnstile-response" : "g-recaptcha-response",
    token,
  );
  if (captcha.provider === "hcaptcha") {
    fields.set("h-captcha-response", token);
  }
  const target = form.attrs.action
    ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(form.attrs.action))
    : pageUrl;
  if (!target) {
    throw new Error("invalid multiup captcha form action");
  }
  const resp = await ctx.http.fetch(target, {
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
    throw new Error(`multiup captcha form returned HTTP ${resp.status}`);
  }
  return { html: resp.text, finalUrl: resp.finalUrl || target };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "multiup",
    name: "MultiUp",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [FILE_PATTERN, PROJECT_PATTERN],
  },

  canHandle(url: string): boolean {
    return FILE_RE.test(url) || PROJECT_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const origin = /^(https?:\/\/[^/]+)/i.exec(url)?.[1] ?? "https://multiup.io";

    const projectId = PROJECT_RE.exec(url)?.[1];
    if (projectId) {
      const page = await ctx.http.fetch(url);
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status === 404) {
        throw new Error("project not found on multiup");
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`multiup returned HTTP ${page.status}`);
      }
      const links: string[] = [];
      for (const match of page.text.matchAll(/(\/[a-f0-9]{32})/g)) {
        const link = `${origin}${match[1]}`;
        if (!links.includes(link)) {
          links.push(link);
        }
      }
      if (links.length === 0) {
        throw new Error("multiup project has no files");
      }
      const title = /name="description"[^>]*content="Show files in the project ([^"]+)"/i.exec(
        page.text,
      )?.[1];
      return {
        packageName: title
          ? decodeHtmlEntities(title).replace(` (${projectId})`, "").trim()
          : projectId,
        links,
      };
    }

    const uid = FILE_RE.exec(url)?.[1];
    if (!uid) {
      throw new Error("invalid multiup url");
    }
    const mirrorUrl = `${origin}/en/mirror/${uid}`;
    const page = await ctx.http.fetch(mirrorUrl);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404 || OFFLINE_RE.test(page.text)) {
      throw new Error("file not found on multiup");
    }
    if (page.status < 200 || page.status >= 300) {
      throw new Error(`multiup returned HTTP ${page.status}`);
    }

    let html = page.text;
    let pageUrl = page.finalUrl || mirrorUrl;
    const captcha = detectCaptcha(html);
    if (captcha) {
      const stepped = await passCaptcha(ctx, html, pageUrl, captcha);
      html = stepped.html;
      pageUrl = stepped.finalUrl;
    }

    const meta = extractMeta(html);
    const links: { url: string; filename?: string; sizeBytes?: number }[] = [];
    for (const candidate of extractCandidates(html)) {
      if (candidate.includes("/redirect-to-host/")) {
        const resolved = resolveRelativeUrl(pageUrl, decodeHtmlEntities(candidate));
        if (!resolved) {
          continue;
        }
        const redirect = await ctx.http.fetch(resolved);
        const target = redirect.finalUrl || resolved;
        if (target !== resolved) {
          links.push({ url: target, filename: meta.filename, sizeBytes: meta.sizeBytes });
        }
        continue;
      }
      if (/^https?:\/\//i.test(candidate)) {
        links.push({
          url: decodeHtmlEntities(candidate),
          filename: meta.filename,
          sizeBytes: meta.sizeBytes,
        });
      }
    }

    if (links.length === 0) {
      throw new Error("multiup mirror links not found");
    }
    return { links };
  },
});
