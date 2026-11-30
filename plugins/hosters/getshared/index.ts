import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?getshared\\.com/([A-Za-z0-9]{8})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface ShareMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): ShareMeta {
  const rawName = /class="name"[^>]*>([^<]+)</i.exec(html)?.[1];
  const rawSize = />([^<]+)<\/b>\s*<br>\s*Total size/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : `file-${fid}.zip`,
    sizeBytes: parseHumanSize(rawSize ? decodeHtmlEntities(rawSize) : undefined),
  };
}

function isPasswordProtected(html: string): boolean {
  return /action="[^"]*handler\/password"/i.test(html);
}

export default defineHosterPlugin({
  manifest: {
    id: "getshared",
    name: "GetShared",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || />\s*Upload not found/i.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`getshared returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return {
      state: "online",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid getshared url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || />\s*Upload not found/i.test(resp.text)) {
      throw new Error("file not found on getshared");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`getshared returned HTTP ${resp.status}`);
    }
    if (isPasswordProtected(resp.text)) {
      throw new Error("getshared upload is password protected");
    }

    const pageUrl = resp.finalUrl || url;
    for (const form of ctx.html.select(resp.text, "form")) {
      const action = form.attrs.action?.trim() ?? "";
      if (!action.includes("handler/download")) {
        continue;
      }
      const target = resolveRelativeUrl(pageUrl, decodeHtmlEntities(action));
      if (!target) {
        break;
      }
      // shortcut: fetch follows the POST redirect, so up to 8 MB of the file body is read just to learn its URL; add a no-follow fetch option to plugin-rt if this host is used much.
      const dl = await ctx.http.fetch(target, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: pageUrl,
        },
        body: encodeFormBody(collectFormFields(ctx, form.html)),
      });
      if (isChallenge(dl)) {
        throw blockedError();
      }
      if (dl.status < 200 || dl.status >= 300) {
        throw new Error(`getshared download handler returned HTTP ${dl.status}`);
      }
      const finalUrl = dl.finalUrl || target;
      if (finalUrl === target) {
        throw new Error("getshared download redirect not found");
      }
      return {
        url: finalUrl,
        filename: extractMeta(resp.text, fid).filename,
        headers: { Referer: pageUrl },
      };
    }
    throw new Error("getshared download form not found");
  },
});
