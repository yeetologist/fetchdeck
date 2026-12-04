import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const MAIN_PATTERN =
  "^https?://(?:www\\.)?imagebam\\.com/(image|view|gallery)/([A-Za-z0-9]+)/?(?:[/?#].*)?$";
const THUMB_PATTERN =
  "^https?://thumbs\\d+\\.imagebam\\.com/\\d+/[A-Za-z0-9]+/[A-Za-z0-9]+/([A-Za-z0-9]+)(_t)?\\.[A-Za-z]{3,5}(?:[/?#].*)?$";

const MAIN_RE = new RegExp(MAIN_PATTERN, "i");
const THUMB_RE = new RegExp(THUMB_PATTERN, "i");
const MAX_PAGES = 50;

function isOfflineHtml(status: number, html: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return /Image not found|>\s*Image violated our terms of service|>\s*The requested image could not be located|>\s*The image has been deleted|The gallery you are looking for/i.test(
    html,
  );
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ html: string; finalUrl: string }> {
  let resp = await ctx.http.fetch(url, {
    headers: { Cookie: "nsfw_inter=1" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isOfflineHtml(resp.status, resp.text)) {
    throw new Error("imagebam item not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imagebam returned HTTP ${resp.status}`);
  }
  if (/>\s*Continue to your image/i.test(resp.text)) {
    const nextUrl = resp.finalUrl || url;
    resp = await ctx.http.fetch(nextUrl, {
      headers: { Cookie: "nsfw_inter=1; sfw_inter=1" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOfflineHtml(resp.status, resp.text)) {
      throw new Error("imagebam item not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imagebam returned HTTP ${resp.status}`);
    }
  }
  return { html: resp.text, finalUrl: resp.finalUrl || url };
}

function filenameFromUrl(rawUrl: string): string | undefined {
  const clean = rawUrl.split(/[?#]/)[0];
  const idx = clean.lastIndexOf("/");
  if (idx < 0 || idx === clean.length - 1) {
    return undefined;
  }
  try {
    return decodeURIComponent(clean.slice(idx + 1));
  } catch {
    return clean.slice(idx + 1);
  }
}

function extractSingleImage(ctx: HostContext, html: string, itemId: string): DecryptedLink | null {
  const loaderImg =
    /class=["'][^"']*image-loader[^"']*["'][^>]*>\s*<img[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(
      html,
    )?.[1] ??
    ctx.html.select(html, "img.main-image[src]")[0]?.attrs.src?.trim() ??
    /['"](https?:\/\/\d+\.imagebam\.com\/download\/[^<>\s'"]+)['"]/i.exec(html)?.[1] ??
    /['"](https?:\/\/images\d+\.imagebam\.com\/[^<>\s'"]+\.(?:jpe?g|png|gif|webp))['"]/i.exec(
      html,
    )?.[1];
  if (!loaderImg) {
    return null;
  }
  const directUrl = decodeHtmlEntities(loaderImg);
  const escapedId = itemId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titleMatch = new RegExp(`${escapedId}\\?full=1["'][^>]*title=["']([^"']+)["']`, "i").exec(
    html,
  );
  let filename = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : filenameFromUrl(directUrl);
  if (filename && !/\.[a-z0-9]{2,5}$/i.test(filename)) {
    filename = `${filename}.jpg`;
  }
  const sizeMatch =
    /class=["']count text-uppercase["'][^>]*>[^<]*&bull;\s*(\d+[^<]+)<\/span>/i.exec(html);
  const sizeBytes = parseHumanSize(sizeMatch?.[1]);
  return {
    url: directUrl,
    filename,
    sizeBytes,
  };
}

async function crawlGallery(
  ctx: HostContext,
  galleryId: string,
  isNewGallery: boolean,
  initialHtml: string,
  initialUrl: string,
): Promise<{ packageName: string; links: DecryptedLink[] }> {
  const titleEl = ctx.html.select(initialHtml, "#gallery-name")[0]?.text.trim();
  const packageName = titleEl ? `${galleryId} - ${decodeHtmlEntities(titleEl)}` : galleryId;

  const links: DecryptedLink[] = [];
  const seen = new Set<string>();
  let html = initialHtml;
  let currentUrl = initialUrl;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const itemRe = isNewGallery ? /\/view\/([A-Za-z0-9]+)/gi : /\/image\/([A-Za-z0-9]+)/gi;
    let addedOnPage = 0;
    for (const m of html.matchAll(itemRe)) {
      const id = m[1];
      if (id.toLowerCase() === galleryId.toLowerCase() || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const itemPath = isNewGallery ? `/view/${id}` : `/image/${id}`;
      links.push({ url: `https://www.imagebam.com${itemPath}` });
      addedOnPage++;
    }
    if (addedOnPage === 0) {
      break;
    }
    const nextMatch = new RegExp(`href=["'](/[^"']+\\?page=${page + 1})["']`, "i").exec(html);
    if (!nextMatch) {
      break;
    }
    const nextUrl = resolveRelativeUrl(currentUrl, decodeHtmlEntities(nextMatch[1]));
    if (!nextUrl) {
      break;
    }
    const next = await fetchPage(ctx, nextUrl);
    html = next.html;
    currentUrl = next.finalUrl;
  }

  if (links.length === 0) {
    throw new Error("no images found in imagebam gallery");
  }
  return { packageName, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imagebam",
    name: "ImageBam",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [MAIN_PATTERN, THUMB_PATTERN],
  },

  canHandle(url: string): boolean {
    return MAIN_RE.test(url) || THUMB_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const thumbMatch = THUMB_RE.exec(url);
    if (thumbMatch) {
      const id = thumbMatch[1];
      const isNew = Boolean(thumbMatch[2]);
      return [`https://www.imagebam.com/${isNew ? "view" : "image"}/${id}`];
    }

    const mainMatch = MAIN_RE.exec(url);
    if (!mainMatch) {
      throw new Error("invalid imagebam url");
    }
    const kind = mainMatch[1].toLowerCase();
    const id = mainMatch[2];
    const page = await fetchPage(ctx, url);

    if (
      kind === "gallery" ||
      (kind === "view" && /class=["'][^"']*links gallery/i.test(page.html))
    ) {
      return crawlGallery(ctx, id, kind === "view", page.html, page.finalUrl);
    }

    const single = extractSingleImage(ctx, page.html, id);
    if (!single) {
      throw new Error("imagebam image url not found");
    }
    return { links: [single] };
  },
});
