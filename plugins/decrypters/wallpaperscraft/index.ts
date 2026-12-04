import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?wallpaperscraft\\.com/(?:download/[^/]+_\\d+/(\\d+x\\d+)|wallpaper/[^/]+_\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "wallpaperscraft",
    name: "WallpapersCraft",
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
      throw new Error("invalid wallpaperscraft url");
    }
    const wishedRes = match[1];
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("wallpaper not found on wallpaperscraft");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`wallpaperscraft returned HTTP ${resp.status}`);
    }

    const mainImg =
      ctx.html.select(resp.text, "img.wallpaper__image[src]")[0]?.attrs.src?.trim() ??
      /class=["']wallpaper__image["'][^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1];
    if (!mainImg) {
      throw new Error("wallpaper image url not found");
    }
    const mainRes = /(\d+x\d+)\.[a-z]+$/i.exec(mainImg)?.[1];
    if (!mainRes) {
      throw new Error("wallpaper resolution token not found");
    }

    const originalRes =
      /Original Resolution:\s*<a[^>]*>(\d+x\d+)/i.exec(resp.text)?.[1] ??
      /Original Resolution\s*:\s*(\d+x\d+)/i.exec(resp.text)?.[1];

    const resolutions: string[] = [];
    const seen = new Set<string>();
    const resRe = /href=["']\/download\/[^/"']+\/(\d+x\d+)["']/gi;
    let m = resRe.exec(resp.text);
    while (m !== null) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        resolutions.push(m[1]);
      }
      m = resRe.exec(resp.text);
    }
    if (resolutions.length === 0) {
      resolutions.push(mainRes);
    }

    const rawTitle =
      ctx.html.select(resp.text, "h1.gui-h2.gui-heading")[0]?.text.trim() ??
      ctx.html.select(resp.text, "h1")[0]?.text.trim() ??
      "wallpaper";
    const packageName = decodeHtmlEntities(rawTitle)
      .replace(/^Download\s+/i, "")
      .trim();

    const preferred =
      (wishedRes && resolutions.find((r) => r.toLowerCase() === wishedRes.toLowerCase())) ||
      (originalRes && resolutions.find((r) => r.toLowerCase() === originalRes.toLowerCase()));

    const selected = preferred ? [preferred] : resolutions;
    const links: DecryptedLink[] = selected.map((res) => {
      const imgUrl = mainImg.replace(mainRes, res);
      const filename = imgUrl.split("/").pop()?.split("?")[0];
      return { url: imgUrl, filename };
    });

    return { packageName, links };
  },
});
