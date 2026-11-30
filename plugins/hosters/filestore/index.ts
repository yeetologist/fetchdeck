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

const URL_PATTERN = "^https?://(?:www\\.)?filestore\\.to/\\?d=([A-Za-z0-9]+)(?:&.*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_WAIT_SECS = 600;

const OFFLINE_RE =
  />\s*Datei nicht gefunden|>\s*DIE DATEI EXISTIERT LEIDER NICHT MEHR|>\s*Datei gesperrt|Entweder wurde die Datei von unseren Servern entfernt|>\s*Für diese Datei ist eine Take Down-Meldung eingegangen/i;

const LIMIT_RE =
  /keinen freien Downloadslots|keine freien Downloadslots|Es steht aktuell kein Server zum Download zur Verfügung|Derzeit haben wir Serverprobleme/i;

function extractMeta(html: string, fid: string): { filename: string; sizeBytes?: number } {
  const rawName = /class=["']file["'][^>]*>\s*([^<]+?)\s*</i.exec(html)?.[1];
  const rawSize =
    /<small>\s*(?:Dateigröße|Filesize)\s*<\/small>\s*<div[^>]*class=["']size["'][^>]*>\s*([^<]+)</i.exec(
      html,
    )?.[1] ?? /class=["']size["'][^>]*>\s*(\d[^<]+)</i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

function findFormWithButton(
  ctx: HostContext,
  html: string,
  buttonPattern: RegExp,
): { action: string; fields: Map<string, string> } | null {
  for (const form of ctx.html.select(html, "form")) {
    if (!buttonPattern.test(form.html)) {
      continue;
    }
    const fields = collectFormFields(ctx, form.html);
    return {
      action: form.attrs.action?.trim() || "",
      fields,
    };
  }
  return null;
}

async function submitForm(
  ctx: HostContext,
  baseUrl: string,
  form: { action: string; fields: Map<string, string> },
): Promise<{ html: string; finalUrl: string }> {
  const target = form.action
    ? resolveRelativeUrl(baseUrl, decodeHtmlEntities(form.action))
    : baseUrl;
  if (!target) {
    throw new Error("invalid filestore form action");
  }
  const resp = await ctx.http.fetch(target, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: baseUrl,
    },
    body: encodeFormBody(form.fields),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    throw new Error("file not found on filestore.to");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filestore.to returned HTTP ${resp.status}`);
  }
  return {
    html: resp.text,
    finalUrl: resp.finalUrl || target,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filestore",
    name: "Filestore.to",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fid = match[1];
    const pageUrl = `https://filestore.to/?d=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filestore.to returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return {
      state: "online",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid filestore.to url");
    }
    const fid = match[1];
    const pageUrl = `https://filestore.to/?d=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on filestore.to");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filestore.to returned HTTP ${resp.status}`);
    }

    const meta = extractMeta(resp.text, fid);
    let html = resp.text;
    let currentUrl = resp.finalUrl || pageUrl;

    if (currentUrl.includes("/error/limit") || LIMIT_RE.test(html)) {
      throw new Error("filestore.to free download limit reached");
    }

    const form1 = findFormWithButton(ctx, html, />\s*Download\s*<\/button>/i);
    if (form1) {
      const next = await submitForm(ctx, currentUrl, form1);
      html = next.html;
      currentUrl = next.finalUrl;
    }

    const form2 = findFormWithButton(ctx, html, />\s*Download starten\s*<\/button>/i);
    if (form2) {
      const waitStr = /data-wait=["'](\d+)["']/i.exec(html)?.[1];
      const waitSecs = waitStr ? Number.parseInt(waitStr, 10) : 10;
      if (Number.isFinite(waitSecs) && waitSecs > 0) {
        if (waitSecs > MAX_WAIT_SECS) {
          throw new Error("filestore.to wait time too long");
        }
        await ctx.wait(waitSecs);
      }
      const next = await submitForm(ctx, currentUrl, form2);
      html = next.html;
      currentUrl = next.finalUrl;
    }

    const rawUrl =
      /<a[^>]+href=["']([^"']+)["'][^>]*>\s*hier\s*<\/a>/i.exec(html)?.[1] ??
      /<iframe[^>]+class=["']downframe["'][^>]+src=["']([^"']+)["']/i.exec(html)?.[1];
    if (!rawUrl) {
      if (currentUrl.includes("/error/limit") || LIMIT_RE.test(html)) {
        throw new Error("filestore.to free download limit reached");
      }
      throw new Error("filestore.to download link not found");
    }
    const resolved = resolveRelativeUrl(currentUrl, decodeHtmlEntities(rawUrl));
    if (!resolved) {
      throw new Error("invalid filestore.to download link");
    }

    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: currentUrl },
    };
  },
});
