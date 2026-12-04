import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?imagenetz\\.de/filesgroup/([a-f0-9]{32})\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /Diese Datei existiert nicht mehr/i;
const LINK_RE = /gDownloadLink' value='(https?:\/\/(?:www\.)?imagenetz\.de\/[A-Za-z0-9]+)'/gi;
const FILE_RE = /href="#file\d+"[^>]*>([^<]+)<small>([^<]+)<\/small>/gi;
const TITLE_RE = /<h3 class='panel-title text-strong'[^>]*>([^<]+)<\/h3>/i;

interface FileMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imagenetz-folder",
    name: "ImageNetz folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid imagenetz folder url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("folder not found on imagenetz");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imagenetz returned HTTP ${resp.status}`);
    }

    const urls: string[] = [];
    for (const match of resp.text.matchAll(LINK_RE)) {
      const link = decodeHtmlEntities(match[1]);
      if (!urls.includes(link)) {
        urls.push(link);
      }
    }
    if (urls.length === 0) {
      throw new Error("imagenetz folder page contained no files");
    }
    const metas: FileMeta[] = [];
    for (const match of resp.text.matchAll(FILE_RE)) {
      metas.push({
        filename: decodeHtmlEntities(match[1]).trim() || undefined,
        sizeBytes: parseHumanSize(match[2]),
      });
    }
    const paired = metas.length === urls.length;
    const title = TITLE_RE.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() || undefined : undefined,
      links: urls.map((link, index) => (paired ? { url: link, ...metas[index] } : { url: link })),
    };
  },
});
