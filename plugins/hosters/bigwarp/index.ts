import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = "(?:bigwarp\\.pro|bigwarp\\.io|bigwarp\\.art|bigwarp\\.cc)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:embed-|e/|d/)?([a-z0-9]{12})(?:_[a-z])?(?:\\.html|/[^/?#]+)?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

function parseFileId(url: string): { fuid: string; urlFilename?: string } | null {
  const match = URL_RE.exec(url);
  if (!match || /[?&]op=/i.test(url)) {
    return null;
  }
  return { fuid: match[1] };
}

function isOfflineMarkup(html: string): boolean {
  return /(?:no such file|file not found|file is no longer available|file has been deleted|name=["']file_code["']\s+value=["']["'])/i.test(
    html,
  );
}

function extractMetadata(
  ctx: Parameters<Parameters<typeof defineHosterPlugin>[0]["checkOnline"]>[0],
  html: string,
  fuid: string,
): { filename: string; sizeBytes?: number } {
  const button = ctx.html.select(html, "form button")[0];
  const buttonName = button ? ctx.html.select(button.html, "b")[0]?.text.trim() : undefined;
  const headerName = /<th[^>]*colspan=["']?2["']?[^>]*>\s*Download\s+([^<]+)</i.exec(html)?.[1];
  const filename =
    (buttonName ? decodeHtmlEntities(buttonName).trim() : undefined) ??
    (headerName ? decodeHtmlEntities(headerName).trim() : undefined) ??
    `${fuid}.mp4`;

  const sizeBytes = parseHumanSize(button?.text ?? html);
  return { filename, sizeBytes };
}

function extractDownloadLink(
  ctx: Parameters<Parameters<typeof defineHosterPlugin>[0]["resolveDownload"]>[0],
  html: string,
  baseUrl: string,
): string | null {
  for (const anchor of ctx.html.select(html, "a[href]")) {
    const text = anchor.text.trim();
    const href = anchor.attrs.href?.trim();
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) {
      continue;
    }
    if (/direct download/i.test(text) || /\/v\/\d+\/\d+\/[^/]+\//i.test(href)) {
      return resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
    }
  }
  return null;
}

export default defineHosterPlugin({
  manifest: {
    id: "bigwarp",
    name: "BigWarp",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseFileId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseFileId(url);
    if (!parsed) {
      throw new Error("invalid bigwarp url");
    }

    const resp = await ctx.http.fetch(`https://bigwarp.pro/d/${parsed.fuid}_n`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || isOfflineMarkup(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`bigwarp returned HTTP ${resp.status}`);
    }

    const meta = extractMetadata(ctx, resp.text, parsed.fuid);
    return {
      state: "online",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseFileId(url);
    if (!parsed) {
      throw new Error("invalid bigwarp url");
    }

    const pageUrl = `https://bigwarp.pro/d/${parsed.fuid}_n`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || isOfflineMarkup(pageResp.text)) {
      throw new Error("file not found on bigwarp");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`bigwarp returned HTTP ${pageResp.status}`);
    }

    const meta = extractMetadata(ctx, pageResp.text, parsed.fuid);
    const finalUrl = pageResp.finalUrl || pageUrl;
    const direct = extractDownloadLink(ctx, pageResp.text, finalUrl);
    if (direct) {
      return {
        url: direct,
        filename: meta.filename,
        headers: { Referer: finalUrl },
      };
    }

    const forms = ctx.html.select(pageResp.text, "form");
    const form =
      forms.find((f) => collectFormFields(ctx, f.html).get("op") === "download_orig") ?? forms[0];
    if (!form) {
      throw new Error("bigwarp download form not found");
    }

    const fields = collectFormFields(ctx, form.html);
    if (!fields.has("op")) {
      fields.set("op", "download_orig");
    }
    if (!fields.has("id")) {
      fields.set("id", parsed.fuid);
    }
    if (!fields.has("mode")) {
      fields.set("mode", "n");
    }

    // Immediate POST triggers Security error1 on server-side hash timestamp check.
    await ctx.wait(1);

    const action = form.attrs.action?.trim()
      ? (resolveRelativeUrl(finalUrl, decodeHtmlEntities(form.attrs.action.trim())) ?? finalUrl)
      : finalUrl;
    const postResp = await ctx.http.fetch(action, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: finalUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`bigwarp POST returned HTTP ${postResp.status}`);
    }

    const dllink = extractDownloadLink(ctx, postResp.text, postResp.finalUrl || action);
    if (!dllink) {
      throw new Error("bigwarp direct download link not found");
    }

    return {
      url: dllink,
      filename: meta.filename,
      headers: { Referer: postResp.finalUrl || action },
    };
  },
});
