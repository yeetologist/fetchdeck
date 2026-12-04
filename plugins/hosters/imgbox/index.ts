import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?imgbox\\.com/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED = new Set([
  "g",
  "help",
  "login",
  "privacy",
  "register",
  "tos",
  "images",
  "dmca",
  "gallery",
  "assets",
]);

function parseId(url: string): string | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const id = match[1];
  return RESERVED.has(id.toLowerCase()) ? null : id;
}

async function fetchImgBox(
  ctx: HostContext,
  id: string,
): Promise<{ found: false } | { found: true; imageUrl: string; filename: string }> {
  const resp = await ctx.http.fetch(`https://imgbox.com/${id}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.finalUrl.includes("imgbox.com/login") ||
    />\s*The page you (?:are|were) looking for/i.test(resp.text) ||
    /The image in question does not exist|The image has been deleted due to a DMCA complaint/i.test(
      resp.text,
    )
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imgbox returned HTTP ${resp.status}`);
  }

  const containerImg = ctx.html.select(resp.text, ".image-container img[src]")[0];
  const rawUrl =
    containerImg?.attrs.src ??
    /"(https?:\/\/(?:i|[a-z0-9-]+)\.imgbox\.com\/[^<>"]+)"/i.exec(resp.text)?.[1];
  if (!rawUrl) {
    return { found: false };
  }
  const imageUrl = decodeHtmlEntities(rawUrl).trim();
  const titleAttr = containerImg?.attrs.title?.trim();
  const fallbackName = decodeURIComponent(imageUrl.slice(imageUrl.lastIndexOf("/") + 1));
  const filename = titleAttr ? decodeHtmlEntities(titleAttr) : fallbackName || `${id}.jpg`;

  return { found: true, imageUrl, filename };
}

export default defineHosterPlugin({
  manifest: {
    id: "imgbox",
    name: "ImgBox",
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
    const result = await fetchImgBox(ctx, id);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const id = parseId(url);
    if (!id) {
      throw new Error("invalid imgbox url");
    }
    const result = await fetchImgBox(ctx, id);
    if (!result.found) {
      throw new Error("image not found on imgbox");
    }
    return {
      url: result.imageUrl,
      filename: result.filename,
    };
  },
});
