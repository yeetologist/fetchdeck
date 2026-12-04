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
  "^https?://(?:www\\.)?krakenfiles\\.com/view/([a-z0-9]+)/file\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface KrakenJsonMeta {
  hash?: string;
  title?: string;
  size?: string | number;
}

interface KrakenDownloadResponse {
  status?: string;
  url?: string;
  msg?: string;
}

function parseFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function parseMetaSize(raw: string | number | undefined): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string") {
    return parseHumanSize(raw);
  }
  return undefined;
}

async function fetchJsonInfo(ctx: HostContext, fileId: string): Promise<CheckResult> {
  const resp = await ctx.http.fetch(`https://krakenfiles.com/json/${fileId}`, {
    headers: {
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { state: "offline" };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`krakenfiles API returned HTTP ${resp.status}`);
  }
  const trimmed = resp.text.trim();
  if (trimmed === "[]" || trimmed === "") {
    return { state: "offline" };
  }

  const data = parseJsonObject<KrakenJsonMeta>(trimmed, "krakenfiles API");
  if (!data.hash) {
    return { state: "offline" };
  }
  return {
    state: "online",
    filename: data.title ? decodeHtmlEntities(data.title).trim() : undefined,
    sizeBytes: parseMetaSize(data.size),
  };
}

function extractTurnstileSiteKey(formHtml: string, fullHtml: string): string | null {
  const fromForm = /data-sitekey=["']([^"']+)["']/i.exec(formHtml)?.[1];
  if (fromForm) {
    return fromForm;
  }
  const fromRender = /turnstile\.render\([^)]*sitekey\s*:\s*["']([^"']+)["']/i.exec(fullHtml)?.[1];
  if (fromRender) {
    return fromRender;
  }
  return /data-sitekey=["']([^"']+)["']/i.exec(fullHtml)?.[1] ?? null;
}

export default defineHosterPlugin({
  manifest: {
    id: "krakenfiles",
    name: "Krakenfiles",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url): Promise<CheckResult> {
    const fileId = parseFileId(url);
    if (!fileId) {
      throw new Error("invalid krakenfiles url");
    }
    return fetchJsonInfo(ctx, fileId);
  },

  async resolveDownload(ctx, url) {
    const fileId = parseFileId(url);
    if (!fileId) {
      throw new Error("invalid krakenfiles url");
    }

    const meta = await fetchJsonInfo(ctx, fileId);
    if (meta.state !== "online") {
      throw new Error("file not found on krakenfiles");
    }

    const viewUrl = `https://krakenfiles.com/view/${fileId}/file.html`;
    const pageResp = await ctx.http.fetch(viewUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("file not found on krakenfiles");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`krakenfiles page returned HTTP ${pageResp.status}`);
    }

    const forms = ctx.html.select(pageResp.text, "form");
    const dlForm =
      forms.find((form) => /download/i.test(form.attrs.action ?? "")) ??
      forms.find((form) => /cf-turnstile|name=["']token["']/i.test(form.html));
    if (!dlForm) {
      throw new Error("krakenfiles download form not found");
    }

    const fields = collectFormFields(ctx, dlForm.html);
    if (/cf-turnstile|turnstile\.render|data-sitekey/i.test(`${dlForm.html}\n${pageResp.text}`)) {
      const siteKey = extractTurnstileSiteKey(dlForm.html, pageResp.text);
      if (!siteKey) {
        throw new Error("krakenfiles turnstile site key not found");
      }
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "turnstile",
        siteKey,
        pageUrl: pageResp.finalUrl || viewUrl,
      });
      fields.set("cf-turnstile-response", token);
    }

    const action = dlForm.attrs.action || `/download/${fileId}`;
    const postUrl = resolveRelativeUrl(pageResp.finalUrl || viewUrl, action);
    if (!postUrl) {
      throw new Error("invalid krakenfiles form action");
    }

    const postResp = await ctx.http.fetch(postUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: pageResp.finalUrl || viewUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`krakenfiles download POST returned HTTP ${postResp.status}`);
    }

    const result = parseJsonObject<KrakenDownloadResponse>(postResp.text, "krakenfiles download");
    if (result.status !== "ok" || !result.url) {
      throw new Error(result.msg ?? "krakenfiles download failed");
    }

    return {
      url: result.url,
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
      headers: { Referer: pageResp.finalUrl || viewUrl },
    };
  },
});
