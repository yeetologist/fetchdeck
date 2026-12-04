import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?gfile\\.ro/\\?(?:do=fD&)?fI=([A-Za-z0-9]+)(?:&.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FilePage {
  readonly filename: string;
  readonly directUrl?: string;
}

function parsePage(html: string, fid: string): FilePage {
  const rawName =
    /'\d+'\);">([^<>"]+)<\/a>/i.exec(html)?.[1] ??
    /<td align="center"[^>]+>([^<]+)<\/td>/i.exec(html)?.[1];
  const rawDirect = /"(https?:\/\/[^/"]+\/file\.php[^<>"]*?)"/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() || fid : fid,
    directUrl: rawDirect ? decodeHtmlEntities(rawDirect) : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "gfile",
    name: "GFile.ro",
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
    const pageUrl = `https://www.gfile.ro/?do=fD&fI=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /class="errorbox"/i.test(resp.text) ||
      !resp.text.includes(fid)
    ) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gfile.ro returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    return { state: "online", filename: meta.filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid gfile.ro url");
    }
    const fid = match[1];
    const pageUrl = `https://www.gfile.ro/?do=fD&fI=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (/class="errorbox"/i.test(resp.text) || !resp.text.includes(fid)) {
      throw new Error("file not found on gfile.ro");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gfile.ro returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    if (!meta.directUrl) {
      if (/name="parola"/i.test(resp.text)) {
        throw new Error("gfile.ro links with passwords are not supported");
      }
      throw new Error("gfile.ro download link not found");
    }
    const currentUrl = resp.finalUrl || pageUrl;
    const resolved = resolveRelativeUrl(currentUrl, meta.directUrl);
    if (!resolved) {
      throw new Error("invalid gfile.ro download link");
    }
    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: currentUrl },
    };
  },
});
