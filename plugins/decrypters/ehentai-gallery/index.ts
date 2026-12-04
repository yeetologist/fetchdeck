import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const GALLERY_URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?e-hentai\\.org/g/(\\d+)/([a-f0-9]+)(?:/|\\?.*)?(?:[/?#].*)?$";
const GALLERY_URL_RE = new RegExp(GALLERY_URL_PATTERN, "i");
const MAX_PAGES = 50;

function extractPageLinks(html: string, galleryId: string): string[] {
  const re = new RegExp(`"(https?://e-hentai\\.org/s/[a-f0-9]+/${galleryId}-\\d+)"`, "gi");
  const seen = new Set<string>();
  const out: string[] = [];
  let match = re.exec(html);
  while (match !== null) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      out.push(match[1]);
    }
    match = re.exec(html);
  }
  return out;
}

function findMaxPage(html: string): number {
  const re = /[?&]p=(\d+)"\s+onclick=/gi;
  let max = 0;
  let match = re.exec(html);
  while (match !== null) {
    const p = Number.parseInt(match[1], 10);
    if (p > max) {
      max = p;
    }
    match = re.exec(html);
  }
  return Math.min(max, MAX_PAGES - 1);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ehentai-gallery",
    name: "E-Hentai Gallery",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [GALLERY_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return GALLERY_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = GALLERY_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid e-hentai gallery url");
    }
    const galleryId = match[1];
    const galleryHash = match[2];
    const baseUrl = `https://e-hentai.org/g/${galleryId}/${galleryHash}/`;

    const firstResp = await ctx.http.fetch(baseUrl, {
      headers: { Cookie: "nw=1" },
    });
    if (isChallenge(firstResp)) {
      throw blockedError();
    }
    if (
      firstResp.status === 404 ||
      /^Invalid page\.?/i.test(firstResp.text.trim()) ||
      firstResp.text.includes("Key missing, or incorrect key provided") ||
      firstResp.text.includes('class="d"')
    ) {
      throw new Error("gallery not found");
    }
    if (firstResp.status < 200 || firstResp.status >= 300) {
      throw new Error(`e-hentai gallery returned HTTP ${firstResp.status}`);
    }

    const gn = ctx.html.select(firstResp.text, "#gn")[0]?.text.trim();
    const titleTag = ctx.html
      .select(firstResp.text, "title")[0]
      ?.text.replace(/\s*-\s*E-Hentai Galleries$/i, "")
      .trim();
    const packageName = decodeHtmlEntities(gn || titleTag || galleryId);

    const maxPage = findMaxPage(firstResp.text);
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    const collect = (html: string): void => {
      for (const link of extractPageLinks(html, galleryId)) {
        if (!seen.has(link)) {
          seen.add(link);
          links.push(link);
        }
      }
    };

    collect(firstResp.text);

    for (let page = 1; page <= maxPage; page += 1) {
      const pageResp = await ctx.http.fetch(`${baseUrl}?p=${page}`, {
        headers: { Cookie: "nw=1" },
      });
      if (isChallenge(pageResp)) {
        throw blockedError();
      }
      if (pageResp.status < 200 || pageResp.status >= 300) {
        break;
      }
      const before = links.length;
      collect(pageResp.text);
      if (links.length === before) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no images found in e-hentai gallery");
    }

    return { packageName, links };
  },
});
