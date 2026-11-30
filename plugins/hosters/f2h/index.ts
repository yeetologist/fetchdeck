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
  "^https?://(?:www\\.)?(?:f2h(?:\\.nana\\d+)?\\.co\\.il|f2h\\.io)/((?:he/)?[a-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NAME_RE = /itemprop="name">\s*([^<>"]+?)\s*</i;
const SIZE_RE = /itemprop="contentSize" content="([^<>"]+)"/i;
const SIZE_ALT_RE = /<span>\(\s*([^<>"']+?)\s*\)<\/span>/i;
const DOWNLOAD_RE = /(['"])((?:(?:https?:)?\/\/[^/]+)?\/files\/[a-z0-9]+\|[^<>"']+)\1/i;

interface FileInfo {
  readonly name?: string;
  readonly sizeBytes?: number;
}

function parseInfo(html: string): FileInfo {
  const name = NAME_RE.exec(html)?.[1] ?? /itemprop="name">([^<"]+)</i.exec(html)?.[1];
  const size = SIZE_RE.exec(html)?.[1] ?? SIZE_ALT_RE.exec(html)?.[1];
  return {
    name: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: size ? parseHumanSize(size) : undefined,
  };
}

function findDownloadUrl(html: string): string | undefined {
  const raw = DOWNLOAD_RE.exec(html)?.[2];
  if (!raw) {
    return undefined;
  }
  const decoded = decodeHtmlEntities(raw);
  return decoded.startsWith("//") ? `https:${decoded}` : decoded;
}

async function submitThanks(ctx: HostContext, pageUrl: string, html: string): Promise<string> {
  const form = ctx.html
    .select(html, "form")
    .find((candidate) => (candidate.attrs.action ?? "").includes("/thanks/"));
  if (!form?.attrs.action) {
    return html;
  }
  const target = resolveRelativeUrl(pageUrl, decodeHtmlEntities(form.attrs.action));
  if (!target) {
    return html;
  }
  const resp = await ctx.http.fetch(target, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: pageUrl,
    },
    body: encodeFormBody(collectFormFields(ctx, form.html)),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    return html;
  }
  return resp.text;
}

export default defineHosterPlugin({
  manifest: {
    id: "f2h",
    name: "F2H",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /HTTP-EQUIV="Refresh"/i.test(resp.text) ||
      !resp.text.includes('class="fa fa-download"')
    ) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`f2h returned HTTP ${resp.status}`);
    }
    const info = parseInfo(resp.text);
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on f2h");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`f2h returned HTTP ${resp.status}`);
    }
    const html = await submitThanks(ctx, resp.finalUrl || url, resp.text);
    const downloadUrl = findDownloadUrl(html);
    if (!downloadUrl) {
      throw new Error("f2h download link not found");
    }
    return {
      url: resolveRelativeUrl(resp.finalUrl || url, downloadUrl) ?? downloadUrl,
      filename: parseInfo(resp.text).name,
    };
  },
});
