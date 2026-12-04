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
  "^https?://(?:\\w+\\.)?sendspace\\.com/(file|pro/dl)/([0-9A-Za-z]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const MAX_WAIT_SECS = 600;

interface SendspacePage {
  readonly filename?: string;
  readonly sizeBytes?: number;
  readonly html: string;
  readonly finalUrl: string;
}

function parseUrl(url: string): { kind: "file" | "pro"; fileId: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return {
    kind: match[1].toLowerCase() === "pro/dl" ? "pro" : "file",
    fileId: match[2],
  };
}

function isOfflineHtml(status: number, html: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return (
    /The page you are looking for is\s+not available\.\s*It has either been moved/i.test(html) ||
    /the file you requested is not available/i.test(html)
  );
}

function checkDownloadErrors(html: string): void {
  if (/name=["']filepassword["']/i.test(html)) {
    throw new Error("sendspace file is password protected");
  }
  if (
    /You have reached your daily download limit|reached daily download|has reached the 300MB hourly download|this connection has reached the/i.test(
      html,
    )
  ) {
    throw new Error("download limit: retry later");
  }
  if (/You cannot download more than one file at a time/i.test(html)) {
    throw new Error("download limit: retry later");
  }
  if (/full capacity/i.test(html)) {
    throw new Error("sendspace free service capacity full");
  }
  if (/The file is not currently available/i.test(html)) {
    throw new Error("sendspace file temporarily unavailable");
  }
}

function extractFilenameAndSize(
  html: string,
  fallback: string,
): { filename: string; sizeBytes?: number } {
  const oldMatch = /<b>Name:<\/b>(.*?)<br>\s*<b>Size:<\/b>(.*?)<br>/i.exec(html);
  if (oldMatch) {
    return {
      filename: decodeHtmlEntities(oldMatch[1]).trim() || fallback,
      sizeBytes: parseHumanSize(oldMatch[2]),
    };
  }
  const new1 = /Download:\s*<strong>([^<]+)<\/strong>\s*\(([^)]+)\)/i.exec(html);
  if (new1) {
    return {
      filename: decodeHtmlEntities(new1[1]).trim() || fallback,
      sizeBytes: parseHumanSize(new1[2]),
    };
  }
  const titleMatch =
    /<title>Download\s+([^<>"]+?)\s+from Sendspace\.com/i.exec(html) ??
    /<h2 class=["']bgray["']><b>([^<]+)<\/b><\/h2>/i.exec(html);
  const sizeMatch = /<b>File Size:<\/b>\s*([^<]+)</i.exec(html);
  return {
    filename: titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : fallback,
    sizeBytes: parseHumanSize(sizeMatch?.[1]),
  };
}

function extractCountdownSeconds(html: string): number | null {
  const match =
    /(?:var|let|const)\s+(?:count|countdown|wait_seconds)\s*=\s*(\d+)/i.exec(html) ??
    /data-countdown=["'](\d+)["']/i.exec(html) ??
    /Please wait\s+(\d+)\s*seconds?/i.exec(html);
  if (!match) {
    return null;
  }
  const secs = Number.parseInt(match[1], 10);
  return Number.isFinite(secs) && secs > 0 ? secs : null;
}

function extractDownloadUrl(ctx: HostContext, html: string): string | null {
  const btn = ctx.html.select(html, "a#download_button[href]")[0]?.attrs.href?.trim();
  if (btn && /^https?:\/\//i.test(btn)) {
    return decodeHtmlEntities(btn);
  }
  const direct =
    /["'](https?:\/\/fs\d+n\d+\.sendspace\.com\/dl\/[a-z0-9]+\/[a-z0-9]+\/[a-z0-9]+\/[^"']+)["']/i.exec(
      html,
    );
  return direct ? decodeHtmlEntities(direct[1]) : null;
}

async function maybeSolveSecurityForm(
  ctx: HostContext,
  html: string,
  pageUrl: string,
): Promise<{ html: string; finalUrl: string }> {
  if (!/>\s*Please complete the form below/i.test(html)) {
    return { html, finalUrl: pageUrl };
  }
  const forms = ctx.html.select(html, "form");
  const secForm = forms.find((f) => f.html.includes("g-recaptcha"));
  if (!secForm) {
    return { html, finalUrl: pageUrl };
  }
  const siteKey =
    ctx.html.select(secForm.html, ".g-recaptcha[data-sitekey]")[0]?.attrs["data-sitekey"] ??
    /data-sitekey=["']([^"']+)["']/i.exec(secForm.html)?.[1];
  if (!siteKey) {
    throw blockedError("missing sendspace recaptcha key");
  }
  const token = await ctx.captcha.solve({
    kind: "token",
    provider: "recaptcha",
    siteKey,
    pageUrl,
  });
  const fields = collectFormFields(ctx, secForm.html);
  fields.set("g-recaptcha-response", token);
  const action = secForm.attrs.action
    ? (resolveRelativeUrl(pageUrl, decodeHtmlEntities(secForm.attrs.action)) ?? pageUrl)
    : pageUrl;
  const resp = await ctx.http.fetch(action, {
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
    throw new Error(`sendspace security form returned HTTP ${resp.status}`);
  }
  return { html: resp.text, finalUrl: resp.finalUrl || action };
}

async function fetchFilePage(
  ctx: HostContext,
  fileId: string,
  solveCaptcha: boolean,
): Promise<{ found: false } | { found: true; page: SendspacePage }> {
  const pageUrl = `https://www.sendspace.com/file/${fileId}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isOfflineHtml(resp.status, resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`sendspace returned HTTP ${resp.status}`);
  }

  let html = resp.text;
  let finalUrl = resp.finalUrl || pageUrl;
  if (solveCaptcha) {
    const solved = await maybeSolveSecurityForm(ctx, html, finalUrl);
    html = solved.html;
    finalUrl = solved.finalUrl;
  }

  const { filename, sizeBytes } = extractFilenameAndSize(html, fileId);
  return {
    found: true,
    page: { filename, sizeBytes, html, finalUrl },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sendspace",
    name: "Sendspace",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    if (parsed.kind === "pro") {
      const proUrl = `https://www.sendspace.com/pro/dl/${parsed.fileId}`;
      const resp = await ctx.http.fetch(proUrl, { method: "HEAD" });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        return { state: "offline" };
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`sendspace pro returned HTTP ${resp.status}`);
      }
      const len = resp.headers["content-length"];
      const sizeBytes = len ? Number.parseInt(len, 10) : undefined;
      return {
        state: "online",
        filename: parsed.fileId,
        sizeBytes: sizeBytes && Number.isFinite(sizeBytes) ? sizeBytes : undefined,
      };
    }

    const result = await fetchFilePage(ctx, parsed.fileId, false);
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
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid sendspace url");
    }
    if (parsed.kind === "pro") {
      return {
        url: `https://www.sendspace.com/pro/dl/${parsed.fileId}`,
        filename: parsed.fileId,
      };
    }

    const result = await fetchFilePage(ctx, parsed.fileId, true);
    if (!result.found) {
      throw new Error("file not found on sendspace");
    }

    checkDownloadErrors(result.page.html);

    const waitSecs = extractCountdownSeconds(result.page.html);
    if (waitSecs !== null) {
      if (waitSecs > MAX_WAIT_SECS) {
        throw new Error("download limit: retry later");
      }
      await ctx.wait(waitSecs);
    }

    const downloadUrl = extractDownloadUrl(ctx, result.page.html);
    if (!downloadUrl) {
      throw new Error("sendspace download url not found");
    }
    return {
      url: downloadUrl,
      filename: result.page.filename,
      headers: { Referer: result.page.finalUrl },
    };
  },
});
