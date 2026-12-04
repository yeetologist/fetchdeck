import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?sendspace\\.com/(folder|filegroup)/([0-9A-Za-z%]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const FILE_LINK_RE = /^https?:\/\/(?:\w+\.)?sendspace\.com\/(?:file|pro\/dl)\/[0-9A-Za-z]+/i;
const SUBFOLDER_RE = /^https?:\/\/(?:www\.)?sendspace\.com\/(?:folder|filegroup)\/[0-9A-Za-z%]+/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "sendspace-folder",
    name: "Sendspace Folder",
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
      throw new Error("invalid sendspace folder url");
    }
    const kind = match[1].toLowerCase();
    const folderId = match[2];
    const targetUrl = url.replace(/^http:\/\//i, "https://");

    const resp = await ctx.http.fetch(targetUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /404 Page Not Found|It has either been moved/i.test(resp.text)
    ) {
      throw new Error("sendspace folder not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sendspace folder returned HTTP ${resp.status}`);
    }
    if (/>\s*This folder is currently empty/i.test(resp.text)) {
      throw new Error("sendspace folder is empty");
    }

    const baseUrl = resp.finalUrl || targetUrl;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    if (kind === "filegroup") {
      for (const group of ctx.html.select(resp.text, "div.groupedFile")) {
        const anchor = ctx.html.select(group.html, "a[href]")[0];
        const href = anchor?.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
        if (!resolved || seen.has(resolved)) {
          continue;
        }
        seen.add(resolved);
        const h4Match = /<h4><b>(.*?)<\/b>\s*(.*?)<\/h4>/i.exec(group.html);
        const filename = h4Match ? decodeHtmlEntities(h4Match[1]).trim() : undefined;
        const sizeBytes = parseHumanSize(h4Match?.[2]);
        links.push({ url: resolved, filename, sizeBytes });
      }
      if (links.length === 0) {
        throw new Error("no files found in sendspace filegroup");
      }
      return { packageName: `Sendspace ${folderId}`, links };
    }

    const headings = ctx.html.select(resp.text, "h1.droid");
    const lastHeading = headings.length > 0 ? headings[headings.length - 1].text.trim() : undefined;
    const packageName = lastHeading ? decodeHtmlEntities(lastHeading) : folderId;

    for (const row of ctx.html.select(resp.text, "tr")) {
      const anchor = ctx.html.select(row.html, "a[href]")[0];
      const href = anchor?.attrs.href?.trim();
      if (!href) {
        continue;
      }
      const resolved = resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
      if (!resolved || seen.has(resolved)) {
        continue;
      }
      if (/\/folder\/(?:Shared|Folder)(?:$|%)/i.test(resolved)) {
        continue;
      }
      if (FILE_LINK_RE.test(resolved)) {
        seen.add(resolved);
        const filename = decodeHtmlEntities(anchor.text).trim() || undefined;
        const tds = ctx.html.select(row.html, "td");
        const sizeText = tds.map((td) => td.text).find((t) => /\d+\s*[kmgt]?i?b\b/i.test(t));
        links.push({ url: resolved, filename, sizeBytes: parseHumanSize(sizeText) });
      } else if (SUBFOLDER_RE.test(resolved) && resolved !== baseUrl) {
        seen.add(resolved);
        links.push({ url: resolved });
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in sendspace folder");
    }
    return { packageName, links };
  },
});
