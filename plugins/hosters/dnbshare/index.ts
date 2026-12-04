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
  '^https?://(?:[A-Za-z0-9.-]+\\.)?dnbshare\\.com/download/([^<>"\\s/]+?)(?:\\.mp3|\\.html)(?:[/?#].*)?$';
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE =
  /not found\.|was deleted due to low activity|was deleted due to reported infringement/i;
const MAX_WAIT_SECONDS = 30;

interface PageInfo {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function parsePage(html: string): PageInfo {
  const rawName =
    /name="file" value="([^<>"]*)"/i.exec(html)?.[1] ??
    /<em>Filename<\/em>:(.*?)</i.exec(html)?.[1];
  const rawSize = /<em>Filesize<\/em>:\s*(.*?)<\/li>/i.exec(html)?.[1];
  const filename = rawName
    ? decodeHtmlEntities(rawName)
        .replace(/<[^>]+>/g, "")
        .trim()
    : undefined;
  return {
    filename: filename || undefined,
    sizeBytes: parseHumanSize(rawSize?.replace(/<[^>]+>/g, "").replace(/,/g, ".")),
  };
}

type PageResult =
  | { readonly offline: true }
  | { readonly offline: false; readonly html: string; readonly finalUrl: string };

async function fetchPage(ctx: HostContext, url: string): Promise<PageResult> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    return { offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`dnbshare returned HTTP ${resp.status}`);
  }
  return { offline: false, html: resp.text, finalUrl: resp.finalUrl || url };
}

export default defineHosterPlugin({
  manifest: {
    id: "dnbshare",
    name: "dnbshare",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchPage(ctx, url);
    if (page.offline) {
      return { state: "offline" };
    }
    const info = parsePage(page.html);
    if (!info.filename) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchPage(ctx, url);
    if (page.offline) {
      throw new Error("file not found on dnbshare");
    }
    const info = parsePage(page.html);

    const form = ctx.html.select(page.html, "form").find((item) => item.attrs.id === "dlform");
    if (form) {
      const fields = new Map<string, string>();
      for (const [key, value] of collectFormFields(ctx, form.html)) {
        fields.set(key.replace(/^dlform-/, ""), value);
      }
      const waitSeconds = Number(/var c = (\d+);/.exec(page.html)?.[1] ?? 10);
      if (Number.isFinite(waitSeconds) && waitSeconds > 0) {
        await ctx.wait(Math.min(waitSeconds, MAX_WAIT_SECONDS));
      }
      const action = form.attrs.action
        ? (resolveRelativeUrl(page.finalUrl, form.attrs.action) ?? page.finalUrl)
        : page.finalUrl;
      const resp = await ctx.http.fetch(action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: page.finalUrl,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const finalUrl = resp.finalUrl;
      if (finalUrl && finalUrl !== page.finalUrl && /^https?:\/\//i.test(finalUrl)) {
        return { url: finalUrl, filename: info.filename };
      }
    }

    for (const anchor of ctx.html.select(page.html, "a[href]")) {
      const href = decodeHtmlEntities(anchor.attrs.href?.trim() ?? "");
      if (/play=1/i.test(href)) {
        return { url: href.replace(/play=1/i, "play=0"), filename: info.filename };
      }
    }
    throw new Error("dnbshare download link not found");
  },
});
