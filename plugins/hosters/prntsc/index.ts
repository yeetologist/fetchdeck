import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?prnt\\.sc/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED = new Set(["gallery", "mailto", "manifest", "login", "privacy", "tos"]);

function parseId(url: string): string | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const id = match[1];
  return RESERVED.has(id.toLowerCase()) ? null : id;
}

function filenameFromUrl(imageUrl: string, id: string): string {
  const match = /\/([^/?#]+\.[a-z0-9]{2,5})(?:[?#].*)?$/i.exec(imageUrl);
  if (match) {
    return decodeURIComponent(match[1]);
  }
  return `${id}.png`;
}

async function fetchPrntSc(
  ctx: HostContext,
  id: string,
): Promise<{ found: false } | { found: true; imageUrl: string; filename: string }> {
  const pageUrl = `https://prnt.sc/${id}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`prnt.sc returned HTTP ${resp.status}`);
  }
  if (
    resp.text.includes("/img/0_173a7b_211be8ff.png") ||
    (resp.finalUrl && !URL_RE.test(resp.finalUrl))
  ) {
    return { found: false };
  }

  const meta =
    ctx.html.select(resp.text, 'meta[name="twitter:image:src"][content]')[0]?.attrs.content ??
    ctx.html.select(resp.text, 'meta[property="og:image"][content]')[0]?.attrs.content ??
    ctx.html.select(resp.text, "img.screenshot-image[src]")[0]?.attrs.src;
  const imageUrl = meta ? decodeHtmlEntities(meta).trim() : "";
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl) || imageUrl.includes("0_173a7b_211be8ff.png")) {
    return { found: false };
  }

  return {
    found: true,
    imageUrl,
    filename: filenameFromUrl(imageUrl, id),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "prntsc",
    name: "Lightshot (prnt.sc)",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const id = parseId(url);
    if (!id) {
      return { state: "offline" };
    }
    const result = await fetchPrntSc(ctx, id);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const id = parseId(url);
    if (!id) {
      throw new Error("invalid prnt.sc url");
    }
    const result = await fetchPrntSc(ctx, id);
    if (!result.found) {
      throw new Error("screenshot not found on prnt.sc");
    }
    return {
      url: result.imageUrl,
      filename: result.filename,
    };
  },
});
