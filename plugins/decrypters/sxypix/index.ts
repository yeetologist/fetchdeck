import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?sxypix\\.com/(?:watch\\?g=|w/)([a-f0-9]{32})";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "sxypix",
    name: "SxyPix",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const hash = URL_RE.exec(url)?.[1];
    if (!hash) {
      throw new Error("invalid sxypix url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.text.includes("class='gnf'")) {
      throw new Error("sxypix gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sxypix returned HTTP ${resp.status}`);
    }
    const x = /data-x\s*=\s*'(.*?)'/.exec(resp.text)?.[1];
    const aid = /data-aid\s*=\s*'(.*?)'/.exec(resp.text)?.[1];
    const pid = /data-photoid\s*=\s*'([a-f0-9]{32})'/.exec(resp.text)?.[1];
    if (x === undefined || !pid) {
      throw new Error("sxypix gallery data not found");
    }
    const params = [
      ["x", x],
      ...(aid ? [["aid", aid]] : []),
      ["pid", pid],
      ["ghash", hash],
      ["width", "1720"],
    ];
    const api = await ctx.http.fetch("https://sxypix.com/php/gall.php", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: url,
      },
      body: params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&"),
    });
    const items = parseJsonObject<{ r?: string[] }>(api.text, "sxypix gallery").r ?? [];
    const links = [
      ...new Set(
        items
          .map((html) => /data-src='([^']+)'/.exec(html)?.[1]?.replace(/\\\//g, "/"))
          .filter((src): src is string => !!src)
          .map((src) => (src.startsWith("//") ? `https:${src}` : src)),
      ),
    ];
    if (links.length === 0) {
      throw new Error("no images in sxypix gallery");
    }
    const title =
      /<title>\s*([^<\n]+?)\s*(?:\n[^<]*)?-\s*(?:PICS\.VC|SxyPix\.com)\s*<\/title>/i.exec(
        resp.text,
      )?.[1];
    return { packageName: title ? decodeHtmlEntities(title) : hash, links };
  },
});
