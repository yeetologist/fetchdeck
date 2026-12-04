import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?majorgeeks\\.com/files/details/([^/?#]+)\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "majorgeeks-details",
    name: "MajorGeeks Details",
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
      throw new Error("invalid majorgeeks details url");
    }
    const slug = match[1];
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      (!resp.text.includes("report_a_bad_link.html") && !resp.text.includes("/SoftwareApplication"))
    ) {
      throw new Error("majorgeeks software page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`majorgeeks returned HTTP ${resp.status}`);
    }

    const titleMatch =
      /<strong>([^<]+)<\/strong>\s*<!--\s*Template:\s*files_details_nav_next\s*-->/i.exec(
        resp.text,
      );
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : slug;
    const sizeMatch = /itemprop=["']fileSize["'][^>]*content=["']([^"']+)["']/i.exec(resp.text);
    const sizeBytes = parseHumanSize(sizeMatch?.[1]);

    const baseUrl = resp.finalUrl || url;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let mirrorCount = 0;

    for (const m of resp.text.matchAll(/(mg\/(?:get|getmirror)\/[^"',\s]+,\d+\.html)/gi)) {
      const rel = m[1];
      if (seen.has(rel)) {
        continue;
      }
      seen.add(rel);
      const escaped = rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const variantMatch = new RegExp(
        `${escaped}["'][^>]*><strong>Download([^<]+)<\\/strong>`,
        "i",
      ).exec(resp.text);
      if (!variantMatch && rel.endsWith(",1.html")) {
        continue;
      }
      const fullUrl = resolveRelativeUrl(baseUrl, `/${rel}`);
      if (!fullUrl) {
        continue;
      }
      if (rel.toLowerCase().includes("getmirror")) {
        mirrorCount++;
      }
      links.push({ url: fullUrl, sizeBytes });
    }

    if (links.length === 0) {
      throw new Error("no download links found on majorgeeks page");
    }
    if (mirrorCount === links.length) {
      return { packageName: title, links: [links[0]] };
    }
    return { packageName: title, links };
  },
});
