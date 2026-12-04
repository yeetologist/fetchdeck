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
  "^https?://(?:\\w+\\.)?imx\\.to/(?:(?:u/)?(?:i|t)/\\d+/\\d+/\\d+/([a-z0-9]+)\\.[a-z]+|(?:i/|img-)([a-z0-9]+))(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractImageId(url: string): string | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return match[1] ?? match[2] ?? null;
}

function extractMetadata(html: string, imageId: string): { filename: string; sizeBytes?: number } {
  const titleMatch =
    /<title>\s*IMX\.to\s*\/\s*([^<>"]+?)\s*<\/title>/i.exec(html) ??
    /class\s*=\s*"img-title"[^>]*>\s*([^<]+?)\s*<\//i.exec(html);
  const rawName = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : "";
  const filename = rawName
    ? /\.[a-z0-9]{2,5}$/i.test(rawName)
      ? rawName
      : `${rawName}.jpg`
    : `${imageId}.jpg`;
  const sizeMatch =
    />\s*File size\s*(?:<[^>]*>\s*)+([^<]+?)\s*</i.exec(html) ??
    /FILESIZE\s*<span[^>]*>([^<]+)<\/span>/i.exec(html);
  const sizeBytes = parseHumanSize(sizeMatch ? decodeHtmlEntities(sizeMatch[1]) : undefined);
  return { filename, sizeBytes };
}

function findDirectImageUrl(ctx: HostContext, html: string): string | null {
  for (const img of ctx.html.select(html, "img[src]")) {
    const src = img.attrs.src?.trim();
    if (src && /https?:\/\/[^/]+\/u\/i\//i.test(src)) {
      return decodeHtmlEntities(src);
    }
  }
  const match = /"(https?:\/\/[^/"]+\/u\/i\/[^"]+)"/i.exec(html);
  return match ? decodeHtmlEntities(match[1]) : null;
}

async function fetchImagePage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; imageId: string }> {
  const imageId = extractImageId(url);
  if (!imageId) {
    return { found: false };
  }
  const pageUrl = `https://imx.to/i/${imageId}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || pageUrl;
  if (resp.status === 404 || resp.status === 410 || !finalUrl.includes(imageId)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imx.to returned HTTP ${resp.status}`);
  }
  return { found: true, html: resp.text, finalUrl, imageId };
}

export default defineHosterPlugin({
  manifest: {
    id: "imx",
    name: "IMX.to",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchImagePage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMetadata(page.html, page.imageId);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchImagePage(ctx, url);
    if (!page.found) {
      throw new Error("image not found on imx.to");
    }
    let html = page.html;
    let currentUrl = page.finalUrl;

    let downloadUrl = findDirectImageUrl(ctx, html);
    if (!downloadUrl) {
      const continueForm = ctx.html
        .select(html, "form")
        .find((form) => form.html.includes("imgContinue"));
      if (continueForm) {
        const fields = collectFormFields(ctx, continueForm.html);
        if (!fields.has("imgContinue")) {
          fields.set("imgContinue", "Continue to your image");
        }
        const action = continueForm.attrs.action?.trim();
        const postUrl = action
          ? (resolveRelativeUrl(currentUrl, action) ?? currentUrl)
          : currentUrl;
        const postResp = await ctx.http.fetch(postUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: currentUrl,
          },
          body: encodeFormBody(fields),
        });
        if (isChallenge(postResp)) {
          throw blockedError();
        }
        if (postResp.status < 200 || postResp.status >= 300) {
          throw new Error(`imx.to continue form returned HTTP ${postResp.status}`);
        }
        html = postResp.text;
        currentUrl = postResp.finalUrl || postUrl;
        downloadUrl = findDirectImageUrl(ctx, html);
      }
    }

    if (!downloadUrl) {
      throw new Error("imx.to image url not found");
    }
    const { filename } = extractMetadata(html, page.imageId);
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: currentUrl },
    };
  },
});
