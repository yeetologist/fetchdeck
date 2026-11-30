import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?ebiblioteca\\.org/(?:lecturas/\\?/v/\\d+|descargar\\.php\\?.+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const COLLECTION_RE = /\/lecturas\/\?\/v\/\d+/i;
const DESCARGA_RE = /Descargar\(\)\s*\{\s*window\.location = '(http[^']+)'/i;

interface Fetched {
  readonly text: string;
  readonly origin: string;
  readonly offline: boolean;
}

async function fetch(ctx: HostContext, url: string): Promise<Fetched> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const origin = splitOriginAndPath(resp.finalUrl || url)?.origin ?? "https://ebiblioteca.org";
  if (resp.status === 404 || resp.status === 410) {
    return { text: resp.text, origin, offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ebiblioteca.org returned HTTP ${resp.status}`);
  }
  const offline = resp.text.includes("ERROR - No se pudo encontrar informaci");
  return { text: resp.text, origin, offline };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ebiblioteca",
    name: "eBiblioteca",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid ebiblioteca url");
    }
    const page = await fetch(ctx, url);

    if (COLLECTION_RE.test(url)) {
      if (page.offline) {
        throw new Error("ebiblioteca collection not found");
      }
      const packageName = /<h3[^>]*><strong>([^<]+)<\/strong><\/h3>/i.exec(page.text)?.[1];
      const items = [...page.text.matchAll(/openUnload\(([0-9, ]+)\)/gi)];
      if (items.length === 0) {
        throw new Error("no ebiblioteca download items found");
      }
      const links: { url: string }[] = [];
      for (const item of items) {
        const [x, cual] = item[1].replace(/ /g, "").split(",");
        if (!x || !cual) {
          continue;
        }
        // `sec` is only a cache-buster in the original flow; a fixed value keeps requests stable.
        const step = await fetch(ctx, `${page.origin}/descargar.php?x=${x}&cual=${cual}&sec=0`);
        const direct = DESCARGA_RE.exec(step.text)?.[1];
        if (direct) {
          links.push({ url: direct });
        }
      }
      if (links.length === 0) {
        throw new Error("no ebiblioteca download links found");
      }
      const result: { links: { url: string }[]; packageName?: string } = { links };
      if (packageName) {
        result.packageName = decodeHtmlEntities(packageName).trim();
      }
      return result;
    }

    if (page.offline || />\s*Error 399/i.test(page.text)) {
      throw new Error("ebiblioteca download not found");
    }
    const direct = DESCARGA_RE.exec(page.text)?.[1];
    if (!direct) {
      throw new Error("no ebiblioteca download link found");
    }
    return { links: [{ url: direct }] };
  },
});
