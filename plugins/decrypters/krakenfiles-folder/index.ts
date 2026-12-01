import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  type DecrypterResult,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?krakenfiles\\.com/profiles/([A-Za-z0-9_]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 50;

function baseProfileUrl(url: string): string {
  const match = /^(https?:\/\/(?:www\.)?krakenfiles\.com\/profiles\/[A-Za-z0-9_]+)/i.exec(url);
  return match ? match[1] : url.split("?")[0];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "krakenfiles-folder",
    name: "Krakenfiles Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url): Promise<DecrypterResult> {
    if (!URL_RE.test(url)) {
      throw new Error("invalid krakenfiles profile url");
    }

    const queue: string[] = [url];
    const visited = new Set<string>();
    const seenFiles = new Set<string>();
    const links: DecryptedLink[] = [];
    let packageName: string | undefined;

    while (queue.length > 0 && visited.size < MAX_PAGES) {
      const pageUrl = queue.shift();
      if (!pageUrl || visited.has(pageUrl)) {
        continue;
      }
      visited.add(pageUrl);

      const resp = await ctx.http.fetch(pageUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (visited.size === 1) {
          throw new Error("krakenfiles folder not found");
        }
        continue;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`krakenfiles returned HTTP ${resp.status}`);
      }

      if (!packageName) {
        const crumbs = ctx.html.select(resp.text, "ol.breadcrumb li");
        const crumbName = crumbs.at(-1)?.text.trim();
        if (crumbName) {
          packageName = decodeHtmlEntities(crumbName);
        }
      }

      const fileCards = ctx.html.select(resp.text, ".nk-file-item, .file-item");
      for (const card of fileCards) {
        const anchor = ctx.html.select(card.html, "a[href*='/view/']")[0];
        const href = anchor?.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(resp.finalUrl || pageUrl, href);
        if (!resolved || seenFiles.has(resolved)) {
          continue;
        }
        seenFiles.add(resolved);
        const titleEl = ctx.html.select(card.html, ".title, .nk-file-name")[0];
        const metaEl = ctx.html.select(card.html, ".nk-file-meta")[0];
        const rawTitle = titleEl?.text.trim() || anchor?.text.trim();
        const fileSize = metaEl ? parseHumanSize(metaEl.text) : undefined;
        links.push({
          url: resolved,
          fileName: rawTitle ? decodeHtmlEntities(rawTitle) : undefined,
          fileSize,
        });
      }

      for (const anchor of ctx.html.select(resp.text, "a[href*='/view/']")) {
        const href = anchor.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(resp.finalUrl || pageUrl, href);
        if (!resolved || seenFiles.has(resolved)) {
          continue;
        }
        seenFiles.add(resolved);
        const rawTitle = anchor.text.trim();
        links.push({
          url: resolved,
          fileName: rawTitle ? decodeHtmlEntities(rawTitle) : undefined,
        });
      }

      const base = baseProfileUrl(resp.finalUrl || pageUrl);
      for (const folderEl of ctx.html.select(resp.text, "[data-id][data-dirname]")) {
        const folderId = folderEl.attrs["data-id"]?.trim();
        if (!folderId) {
          continue;
        }
        const subUrl = `${base}?folder=${encodeURIComponent(folderId)}`;
        if (!visited.has(subUrl) && !queue.includes(subUrl)) {
          queue.push(subUrl);
        }
      }

      const nextAnchor = ctx.html.select(resp.text, "a[rel='next']")[0];
      const nextHref = nextAnchor?.attrs.href?.trim();
      if (nextHref) {
        const nextUrl = resolveRelativeUrl(resp.finalUrl || pageUrl, nextHref);
        if (nextUrl && !visited.has(nextUrl) && !queue.includes(nextUrl)) {
          queue.push(nextUrl);
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in krakenfiles folder");
    }

    return { packageName, links };
  },
});
