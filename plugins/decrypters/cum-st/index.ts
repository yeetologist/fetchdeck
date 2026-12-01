import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?cum\\.st/creators/([^/?#]+)/([\\w:-]+)(?:/(post|dm)/([\\w-]+))?/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://cum.st/api/v1";
const PAGE_SIZE = 50;

interface Attachment {
  readonly locked?: boolean;
  readonly storageKey?: string;
  readonly originalFilename?: string;
  readonly variants?: readonly { readonly name?: string }[];
}

interface Content {
  readonly id?: string;
  readonly attachments?: readonly Attachment[];
}

async function getJson<T>(ctx: HostContext, url: string): Promise<T | undefined> {
  const resp = await ctx.http.fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`cum.st api returned HTTP ${resp.status}`);
  }
  return parseJsonObject<T>(resp.text, "cum.st api");
}

function collect(content: Content, seen: Set<string>, out: DecryptedLink[]): void {
  for (const att of content.attachments ?? []) {
    const names = (att.variants ?? []).map((v) => v.name).filter((n): n is string => !!n);
    const variant = names.find((n) => n.toLowerCase().startsWith("original")) ?? names[0];
    if (att.locked || !att.storageKey || !variant) {
      continue;
    }
    const url = `https://cdn.cum.st/media/${att.storageKey}/${variant}`;
    if (!seen.has(url)) {
      seen.add(url);
      out.push({
        url,
        filename: att.originalFilename || `${att.storageKey}.${variant.split(".").pop()}`,
      });
    }
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "cum-st",
    name: "cum.st",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const m = URL_RE.exec(url);
    if (!m) {
      throw new Error("invalid cum.st url");
    }
    const [, service, creator, kind, contentId] = m;
    const base = `${API}/${encodeURIComponent(service)}/user/${encodeURIComponent(creator)}`;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    if (kind && contentId) {
      const content = await getJson<Content>(
        ctx,
        `${base}/${kind.toLowerCase()}/${encodeURIComponent(contentId)}`,
      );
      if (!content) {
        throw new Error("cum.st post not found");
      }
      collect(content, seen, links);
      if (links.length === 0) {
        throw new Error("no media in cum.st post");
      }
      return { packageName: `${service} - ${creator} - ${contentId}`, links };
    }
    // shortcut: profiles crawl posts only (no DMs / filters); the list endpoint already carries attachments.
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await getJson<{ posts?: Content[] }>(
        ctx,
        `${base}/posts?n=${PAGE_SIZE}&o=${offset}`,
      );
      const posts = page?.posts ?? [];
      const before = links.length;
      for (const post of posts) {
        collect(post, seen, links);
      }
      // A page with nothing new means the API ignored the offset: stop instead of looping forever.
      if (posts.length < PAGE_SIZE || links.length === before) {
        break;
      }
    }
    if (links.length === 0) {
      throw new Error("cum.st profile not found or empty");
    }
    return { packageName: `${service} - ${creator}`, links };
  },
});
