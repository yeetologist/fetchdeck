import { decodeHtmlEntities } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?areena\\.yle\\.fi/\\d+-(\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "areena-yle",
    name: "Yle Areena",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const id = URL_RE.exec(url)?.[1] ?? "";
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404) {
      throw new Error("areena item not found");
    }
    let download =
      /<a\s*class\s*=\s*"[^"]*?icon-download[^"]*?"\s*href\s*=\s*"(https?:\/\/.*?)"/.exec(
        page.text,
      )?.[1] ??
      /<link\s*itemprop\s*=\s*"contentUrl"\s*href\s*=\s*"(https?:\/\/.*?)"/.exec(page.text)?.[1];
    const rawName = /<meta\s*itemprop\s*=\s*"name"\s*content\s*=\s*"(.*?)"/.exec(page.text)?.[1];
    const name = rawName ? decodeHtmlEntities(rawName) : id;
    const links: DecryptedLink[] = [];
    const player = /<meta\s*property\s*=\s*"og:video:url"\s*content\s*=\s*"(.*?)"/.exec(
      page.text,
    )?.[1];
    if (player) {
      const conf = await ctx.http.fetch(decodeHtmlEntities(player));
      const dataUrl = /"dataUrl"\s*:\s*"(https?.*?)"/.exec(conf.text)?.[1]?.replace(/\\/g, "");
      if (dataUrl) {
        download ??= dataUrl;
        const flavors = [
          ...conf.text.matchAll(/"containerFormat"\s*:\s*"isom",.*?"id"\s*:\s*"(.*?)"/g),
        ].map((m) => m[1]);
        let m3u8 = `${dataUrl.replace(/\/url\//g, "/applehttp/")}/a.m3u8`;
        if (flavors.length > 0) {
          m3u8 = m3u8.replace(/\/format\//g, `/flavorIds/${flavors.join(",")}/format/`);
        }
        const master = await ctx.http.fetch(m3u8);
        if (master.status === 200) {
          links.push({ url: bestHlsUrl(m3u8, master.text), filename: `${name}.mp4` });
        }
      }
    }
    if (download) {
      links.push({ url: download, filename: `${name}_download.mp4` });
    }
    if (links.length === 0) {
      throw new Error("areena item has no media");
    }
    return { packageName: name, links };
  },
});
