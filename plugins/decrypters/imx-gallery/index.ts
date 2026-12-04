import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?imx\\.to/g/([a-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 100;

export default defineDecrypterPlugin({
  manifest: {
    id: "imx-gallery",
    name: "IMX.to Gallery",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid imx.to gallery url");
    }
    const galleryId = match[1];
    let currentUrl = `https://imx.to/g/${galleryId}`;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let packageName = galleryId;
    let totalSizeBytes: number | undefined;
    let totalExpected: number | undefined;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(currentUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (page === 1) {
          throw new Error("imx.to gallery not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`imx.to gallery returned HTTP ${resp.status}`);
      }

      if (page === 1) {
        const galSum = /class\s*=\s*"gal-sum"[^>]*>([\s\S]*?)<\/p/i.exec(resp.text)?.[1] ?? "";
        const sizeStr =
          />\s*([0-9.]+\s*[TGKMB]+)/i.exec(galSum)?.[1] ??
          /Size\s*<span[^>]*>([^<]+)<\/span>/i.exec(resp.text)?.[1];
        const countStr =
          /(\d[\d,]*)\s*<[^>]*>\s*images/i.exec(galSum)?.[1] ??
          /Images\s*<span[^>]*>([0-9,]+)<\/span>/i.exec(resp.text)?.[1];
        const finalUrl = resp.finalUrl || currentUrl;
        if (!finalUrl.includes(galleryId) && !sizeStr) {
          throw new Error("imx.to gallery not found");
        }
        if (countStr === "0") {
          throw new Error("imx.to gallery is empty");
        }
        totalSizeBytes = parseHumanSize(sizeStr ? decodeHtmlEntities(sizeStr) : undefined);
        if (countStr) {
          const parsed = Number.parseInt(countStr.replace(/,/g, ""), 10);
          if (Number.isFinite(parsed) && parsed > 0) {
            totalExpected = parsed;
          }
        }
        const rawTitle =
          ctx.html.select(resp.text, ".gal-title")[0]?.text.trim() ||
          ctx.html.select(resp.text, ".title")[0]?.text.trim() ||
          /<title>\s*IMX\.to\s*\/\s*([^<>"]+?)\s*<\/title>/i.exec(resp.text)?.[1] ||
          /<title>\s*([^<>"]+?)\s*<\/title>/i
            .exec(resp.text)?.[1]
            ?.replace(/\s*[–-]?\s*IMX\.to\s*[–-]?\s*/i, "");
        if (rawTitle) {
          packageName = decodeHtmlEntities(rawTitle).trim() || galleryId;
        }
      }

      let addedThisPage = 0;
      for (const m of resp.text.matchAll(/imx\.to\/i\/([a-z0-9]+)/gi)) {
        const imageId = m[1];
        if (seen.has(imageId)) {
          continue;
        }
        seen.add(imageId);
        const rawName = new RegExp(`${imageId}"[^>]*title\\s*=\\s*"([^"]+)"`, "i").exec(
          resp.text,
        )?.[1];
        const name = rawName ? decodeHtmlEntities(rawName).trim() : imageId;
        links.push({
          url: `https://imx.to/i/${imageId}`,
          filename: /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.jpg`,
        });
        addedThisPage++;
      }

      if (addedThisPage === 0) {
        break;
      }
      if (totalExpected !== undefined && links.length >= totalExpected) {
        break;
      }

      const nextRe = new RegExp(`href=["'](/g/${galleryId}\\?page=${page + 1})["']`, "i");
      const nextHref = nextRe.exec(resp.text)?.[1];
      if (!nextHref) {
        break;
      }
      const nextUrl = resolveRelativeUrl(resp.finalUrl || currentUrl, nextHref);
      if (!nextUrl) {
        break;
      }
      currentUrl = nextUrl;
    }

    if (links.length === 0) {
      throw new Error("imx.to gallery has no images");
    }
    if (links.length === 1 && totalSizeBytes !== undefined) {
      const single = links[0];
      if (typeof single !== "string") {
        links[0] = { ...single, sizeBytes: totalSizeBytes };
      }
    }
    return { packageName, links };
  },
});
