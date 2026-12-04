import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|comics\\.)?8muses\\.com/(?:comics/)?picture/((?:[^/?#]+/)+\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function decodeRot47(raw: string): string {
  if (!raw.startsWith("!")) {
    return raw;
  }
  const unescaped = raw.slice(1).replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
  let out = "";
  for (let i = 0; i < unescaped.length; i++) {
    const cp = unescaped.charCodeAt(i);
    if (cp >= 33 && cp <= 126) {
      out += String.fromCharCode(33 + ((cp + 14) % 94));
    } else {
      out += unescaped[i];
    }
  }
  return out;
}

async function fetchPicture(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; imageUrl: string; filename: string; finalUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const slugPath = match[1].replace(/^\d+-/, "").replace(/\//g, "_");
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || /<b>Notice<\/b>:/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`8muses returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || url;

  const ractiveRaw = /<script\s+id=["']ractive-public["'][^>]*>\s*([\s\S]*?)\s*<\/script>/i.exec(
    resp.text,
  )?.[1];
  const ractive = ractiveRaw ? decodeRot47(ractiveRaw) : "";
  if (ractive.includes('"pictures":[]')) {
    return { found: false };
  }

  const imageDir = /imageDir["']?\s*value\s*=\s*["'](\/data\/.{2}\/)["']/i.exec(resp.text)?.[1];
  const imageName = /imageName["']?\s*value\s*=\s*["']([^<>"']+)["']/i.exec(resp.text)?.[1];
  const imageHost = /imageHost["']?\s*value\s*=\s*["']([^<>"']+)["']/i.exec(resp.text)?.[1];

  let rawUrl: string | undefined;
  if (imageDir && imageName) {
    rawUrl = `${imageDir}${imageName}`;
  } else if (imageHost && imageName) {
    rawUrl = `${imageHost}/image/fl/${imageName}`;
  } else if (imageName) {
    rawUrl = `/image/fl/${imageName}`;
  } else if (ractive) {
    const pub = /"picture"\s*:\s*\{[^}]*"public[^"]*"\s*:\s*"([^"]+)"/i.exec(ractive)?.[1];
    if (pub) {
      rawUrl = `/image/fl/${pub}.jpg`;
    }
  }
  if (!rawUrl) {
    return { found: false };
  }

  const imageUrl = resolveRelativeUrl(finalUrl, decodeHtmlEntities(rawUrl));
  if (!imageUrl) {
    return { found: false };
  }
  const extMatch = /\.([A-Za-z0-9]{3,5})(?:[?#]|$)/.exec(imageUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  const baseName = decodeHtmlEntities(slugPath).trim() || "image";
  const filename = baseName.toLowerCase().endsWith(ext) ? baseName : `${baseName}${ext}`;
  return { found: true, imageUrl, filename, finalUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "eightmuses",
    name: "8muses",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchPicture(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchPicture(ctx, url);
    if (!info.found) {
      throw new Error("picture not found on 8muses");
    }
    return {
      url: info.imageUrl,
      filename: info.filename,
      headers: { Referer: info.finalUrl },
    };
  },
});
