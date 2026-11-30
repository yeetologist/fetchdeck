import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:mac\\.)?filehorse\\.com/download-([a-z0-9-]+)/(?:(\\d+)/)?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FileHorsePage {
  readonly finalUrl: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractDirectLink(html: string): string | null {
  const patterns = [
    /http-equiv=["']refresh["'][^>]*content=["']\d+;\s*url=(https?:\/\/[^"']+)["']/i,
    /["'](https?:\/\/(?:[a-z0-9-]+\.)?filehorse\.com\/download\/file\/[^"']+)["']/i,
    /If it doesn't\s*<a[^>]+href=["'](https?:\/\/[^"']+)["']/i,
  ];
  for (const re of patterns) {
    const raw = re.exec(html)?.[1];
    if (raw) {
      return decodeHtmlEntities(raw).trim();
    }
  }
  return null;
}

async function fetchInfoPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: FileHorsePage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const slug = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />404 Error - Page Not Found<|>Page Not Found/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filehorse returned HTTP ${resp.status}`);
  }

  const rawTitle = ctx.html.select(resp.text, "title")[0]?.text?.trim();
  const baseName = rawTitle ? decodeHtmlEntities(rawTitle).trim() : slug;
  const isMac = /^https?:\/\/(?:www\.)?mac\.filehorse\.com/i.test(resp.finalUrl || url);
  const ext = isMac ? ".dmg" : ".exe";
  const filename = baseName.toLowerCase().endsWith(ext) ? baseName : `${baseName}${ext}`;

  const rawSize =
    /id=["']btn_file_size["'][^>]*>\s*\(([^<>"]+?)\)\s*<\/span>/i.exec(resp.text)?.[1] ??
    />File size \/ license:<\/p>\s*<p>(\d+(?:\.\d+)?\s*[A-Za-z]{1,5})/i.exec(resp.text)?.[1] ??
    /Download<\/span><\/a>\s*<p>\(([^<>"]+?)\)\s*Safe/i.exec(resp.text)?.[1];

  return {
    found: true,
    page: {
      finalUrl: resp.finalUrl || url,
      filename,
      sizeBytes: rawSize ? parseHumanSize(decodeHtmlEntities(rawSize)) : undefined,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filehorse",
    name: "FileHorse",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchInfoPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.page.filename,
      sizeBytes: result.page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchInfoPage(ctx, url);
    if (!result.found) {
      throw new Error("file not found on filehorse");
    }

    const base = result.page.finalUrl.replace(/[?#].*$/, "").replace(/\/?$/, "/");
    const dlPageUrl = `${base}download/`;
    const dlResp = await ctx.http.fetch(dlPageUrl, {
      headers: { Referer: result.page.finalUrl },
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status === 404 || dlResp.status === 410) {
      throw new Error("file not found on filehorse");
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`filehorse download page returned HTTP ${dlResp.status}`);
    }

    let html = dlResp.text;
    let currentUrl = dlResp.finalUrl || dlPageUrl;
    let downloadUrl = extractDirectLink(html);

    if (!downloadUrl) {
      const form = ctx.html
        .select(html, "form")
        .find((f) => /Download Now|g-recaptcha|recaptcha/i.test(f.html));
      if (form) {
        const fields = collectFormFields(ctx, form.html);
        const siteKey =
          ctx.html.select(form.html, "[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim() ??
          ctx.html.select(html, "[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim();
        if (siteKey) {
          const token = await ctx.captcha.solve({
            kind: "token",
            provider: "recaptcha",
            siteKey,
            pageUrl: currentUrl,
          });
          fields.set("g-recaptcha-response", token);
        }
        const action = form.attrs.action?.trim()
          ? (resolveRelativeUrl(currentUrl, decodeHtmlEntities(form.attrs.action.trim())) ??
            currentUrl)
          : currentUrl;
        const postResp = await ctx.http.fetch(action, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: currentUrl,
          },
          body: encodeFormBody(fields),
        });
        if (isChallenge(postResp)) {
          throw blockedError();
        }
        if (postResp.status < 200 || postResp.status >= 300) {
          throw new Error(`filehorse form submit returned HTTP ${postResp.status}`);
        }
        html = postResp.text;
        currentUrl = postResp.finalUrl || action;
        downloadUrl = extractDirectLink(html);
      }
    }

    if (!downloadUrl) {
      if (!html.includes('id="download_url"')) {
        throw new Error("filehorse file is only downloadable via external website");
      }
      throw new Error("filehorse download url not found");
    }

    return {
      url: downloadUrl,
      filename: result.page.filename,
      headers: { Referer: currentUrl },
    };
  },
});
