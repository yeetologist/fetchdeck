import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  type DecrypterResult,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9]+\\.)?porn3dx\\.com/post/(\\d+)(?:/([a-z0-9_-]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface LdMediaPart {
  contentUrl?: string;
}

interface LdPost {
  name?: string;
  headline?: string;
  contentUrl?: string;
  image?: string | string[];
  hasPart?: LdMediaPart | LdMediaPart[];
}

function addUniqueUrl(target: string | undefined, seen: Set<string>, links: DecryptedLink[]): void {
  if (!target) {
    return;
  }
  const clean = decodeHtmlEntities(target).trim();
  if (!/^https?:\/\//i.test(clean) || seen.has(clean)) {
    return;
  }
  seen.add(clean);
  links.push({ url: clean });
}

export default defineDecrypterPlugin({
  manifest: {
    id: "porn3dx",
    name: "Porn3DX",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url): Promise<DecrypterResult> {
    if (!URL_RE.test(url)) {
      throw new Error("invalid porn3dx post url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("porn3dx post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`porn3dx returned HTTP ${resp.status}`);
    }

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let packageName: string | undefined;

    for (const script of ctx.html.select(resp.text, 'script[type="application/ld+json"]')) {
      let ld: LdPost;
      try {
        ld = parseJsonObject<LdPost>(script.text, "porn3dx ld+json");
      } catch {
        continue;
      }
      if (!packageName && (ld.name || ld.headline)) {
        packageName = decodeHtmlEntities(ld.name ?? ld.headline ?? "").trim() || undefined;
      }
      addUniqueUrl(ld.contentUrl, seen, links);
      const parts = Array.isArray(ld.hasPart) ? ld.hasPart : ld.hasPart ? [ld.hasPart] : [];
      for (const part of parts) {
        addUniqueUrl(part.contentUrl, seen, links);
      }
      const images = Array.isArray(ld.image) ? ld.image : ld.image ? [ld.image] : [];
      for (const img of images) {
        addUniqueUrl(img, seen, links);
      }
    }

    for (const match of resp.text.matchAll(
      /https?:\/\/iframe\.mediadelivery\.net\/embed\/\d+\/[a-z0-9-]+/gi,
    )) {
      addUniqueUrl(match[0], seen, links);
    }

    for (const match of resp.text.matchAll(
      /https?:\/\/porn3dx\.com\/videos\/embed\/[a-z0-9-]+/gi,
    )) {
      addUniqueUrl(match[0], seen, links);
    }

    for (const match of resp.text.matchAll(/data-full-url=["'](https?:\/\/[^"']+)["']/gi)) {
      addUniqueUrl(match[1], seen, links);
    }

    for (const match of resp.text.matchAll(
      /https?:\/\/media\.[^"'\s<>]+\/post\/\d+\/large\.[a-z]+/gi,
    )) {
      addUniqueUrl(match[0], seen, links);
    }

    if (links.length === 0) {
      throw new Error("no media links found on porn3dx post");
    }

    return { packageName, links };
  },
});
