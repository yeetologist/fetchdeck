import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  type DecrypterResult,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?scnlog\\.(?:me|eu|life)/((?:[a-z0-9_-]+/?){2,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const EXCLUDED_PATH_RE = /\/(?:feed|feedback)\/?(?:$|[?#])/i;
const SELF_HOST_RE = /^https?:\/\/(?:www\.)?scnlog\.(?:me|eu|life)(?:\/|$)/i;
const EXTERNAL_HREF_RE = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["']/gi;

export default defineDecrypterPlugin({
  manifest: {
    id: "scnlog",
    name: "Scnlog",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url) && !EXCLUDED_PATH_RE.test(url);
  },

  async decryptLinks(ctx, url): Promise<DecrypterResult> {
    if (!this.canHandle(url)) {
      throw new Error("invalid scnlog url");
    }

    const normalizedUrl = url.replace(
      /^(https?:\/\/(?:www\.)?)scnlog\.(?:eu|life)/i,
      "$1scnlog.me",
    );
    const resp = await ctx.http.fetch(normalizedUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 403 ||
      resp.status === 404 ||
      resp.status === 410 ||
      /<title>\s*404 Page Not Found\s*<\/title>/i.test(resp.text) ||
      /Links have been removed due to DMCA request/i.test(resp.text) ||
      resp.text.trim().length < 200
    ) {
      throw new Error("release not found on scnlog");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`scnlog returned HTTP ${resp.status}`);
    }

    const releaseMatch = /<strong>Release:<\/strong>\s*([^<]+)/i.exec(resp.text);
    const packageName = releaseMatch ? decodeHtmlEntities(releaseMatch[1]).trim() : undefined;

    const dlContainer = ctx.html.select(resp.text, "div.download")[0];
    const searchScope = dlContainer?.html ?? resp.text;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    if (dlContainer) {
      for (const anchor of ctx.html.select(searchScope, "a[href]")) {
        const href = anchor.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const resolved = resolveRelativeUrl(
          resp.finalUrl || normalizedUrl,
          decodeHtmlEntities(href),
        );
        if (!resolved || !/^https?:\/\//i.test(resolved) || SELF_HOST_RE.test(resolved)) {
          continue;
        }
        if (!seen.has(resolved)) {
          seen.add(resolved);
          links.push({ url: resolved });
        }
      }
    }

    if (links.length === 0) {
      const musicSearch =
        /href=["'](https?:\/\/[^"']*scnlog\.[^"'/]+\/music\/\?s=[^"']+)["']/i.exec(resp.text);
      if (musicSearch) {
        links.push({ url: decodeHtmlEntities(musicSearch[1]) });
      }
    }

    if (links.length === 0 && !dlContainer) {
      for (const match of resp.text.matchAll(EXTERNAL_HREF_RE)) {
        const candidate = decodeHtmlEntities(match[1]).trim();
        if (!SELF_HOST_RE.test(candidate) && !seen.has(candidate)) {
          seen.add(candidate);
          links.push({ url: candidate });
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no download links found on scnlog");
    }

    return { packageName, links };
  },
});
