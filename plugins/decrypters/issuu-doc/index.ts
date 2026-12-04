import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const NORMAL_PATTERN =
  "^https?://(?:www\\.)?issuu\\.com/([a-z0-9_.-]+)/docs/([a-z0-9_.-]+)(?:[/?#].*)?$";
const EMBED_PATTERN = "^https?://e\\.issuu\\.com/embed\\.html#(\\d+)/(\\d+)(?:[/?#].*)?$";
const NORMAL_RE = new RegExp(NORMAL_PATTERN, "i");
const EMBED_RE = new RegExp(EMBED_PATTERN, "i");

interface EmbedConfig {
  readonly ownerUsername?: string;
  readonly documentURI?: string;
}

interface DynamicDocResponse {
  readonly metadata?: {
    readonly title?: string;
    readonly downloadable?: boolean;
  };
}

interface ReaderResponse {
  readonly document?: {
    readonly pages?: readonly { readonly imageUri?: string }[];
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "issuu-doc",
    name: "Issuu Document",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [NORMAL_PATTERN, EMBED_PATTERN],
  },

  canHandle(url: string): boolean {
    return NORMAL_RE.test(url) || EMBED_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    let ownerUsername: string;
    let documentUri: string;

    const embedMatch = EMBED_RE.exec(url);
    if (embedMatch) {
      const cfgResp = await ctx.http.fetch(`https://e.issuu.com/config/${embedMatch[2]}.json`);
      if (isChallenge(cfgResp)) {
        throw blockedError();
      }
      if (cfgResp.status === 404) {
        throw new Error("document not found");
      }
      if (cfgResp.status < 200 || cfgResp.status >= 300) {
        throw new Error(`issuu embed config returned HTTP ${cfgResp.status}`);
      }
      const cfg = parseJsonObject<EmbedConfig>(cfgResp.text, "issuu embed config");
      if (!cfg.ownerUsername || !cfg.documentURI) {
        throw new Error("issuu embed config missing document identifiers");
      }
      ownerUsername = cfg.ownerUsername;
      documentUri = cfg.documentURI;
    } else {
      const normalMatch = NORMAL_RE.exec(url);
      if (!normalMatch) {
        throw new Error("invalid issuu document url");
      }
      ownerUsername = normalMatch[1];
      documentUri = normalMatch[2];
    }

    const metaResp = await ctx.http.fetch(
      `https://issuu.com/call/reader/dynamic/${ownerUsername}/${documentUri}`,
    );
    if (isChallenge(metaResp)) {
      throw blockedError();
    }
    if (metaResp.status === 404 || metaResp.text.includes("Document does not exist")) {
      throw new Error("document not found");
    }
    if (metaResp.status < 200 || metaResp.status >= 300) {
      throw new Error(`issuu metadata returned HTTP ${metaResp.status}`);
    }
    const metaData = parseJsonObject<DynamicDocResponse>(metaResp.text, "issuu metadata");
    const title = metaData.metadata?.title?.trim() || documentUri;

    const readerResp = await ctx.http.fetch(
      `https://reader3.isu.pub/${ownerUsername}/${documentUri}/reader3_4.json`,
    );
    if (isChallenge(readerResp)) {
      throw blockedError();
    }
    if (readerResp.status === 404) {
      throw new Error("document pages not found");
    }
    if (readerResp.status < 200 || readerResp.status >= 300) {
      throw new Error(`issuu reader returned HTTP ${readerResp.status}`);
    }
    const readerData = parseJsonObject<ReaderResponse>(readerResp.text, "issuu reader");
    const pages = readerData.document?.pages ?? [];
    if (pages.length === 0) {
      throw new Error("no pages found in issuu document");
    }

    const links: DecryptedLink[] = [];
    for (let i = 0; i < pages.length; i += 1) {
      const imageUri = pages[i]?.imageUri?.trim();
      if (!imageUri) {
        continue;
      }
      const pageUrl = /^https?:\/\//i.test(imageUri) ? imageUri : `https://${imageUri}`;
      const num = String(i + 1).padStart(4, "0");
      links.push({
        url: pageUrl,
        filename: `${title}_page_${num}.jpg`,
      });
    }

    if (links.length === 0) {
      throw new Error("no page images found in issuu document");
    }

    return {
      packageName: `${title} by ${ownerUsername} (${links.length} pages)`,
      links,
    };
  },
});
