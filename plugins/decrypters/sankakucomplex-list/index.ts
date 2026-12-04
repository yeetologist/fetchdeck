import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const BOOK_PATTERN =
  "^https?://(?:(?:beta|www|chan)\\.)?sankakucomplex\\.com/(?:([a-z]{2,3})/)?books/([A-Za-z0-9]+)(?:[/?#].*)?$";
const TAGS_PATTERN =
  "^https?://(?:(?:beta|www|chan)\\.)?sankakucomplex\\.com/(?:([a-z]{2,3})/)?(?:posts)?\\?(?:[^#]*&)?tags=[^&#]+(?:[&#].*)?(?:[/?#].*)?$";

const BOOK_RE = new RegExp(BOOK_PATTERN, "i");
const TAGS_RE = new RegExp(TAGS_PATTERN, "i");
const MAX_PAGES = 10;

const API_HEADERS = {
  Origin: "https://www.sankakucomplex.com",
  Referer: "https://www.sankakucomplex.com/",
} as const;

interface SankakuPostItem {
  readonly id?: string | number;
  readonly file_ext?: string;
  readonly file_size?: number;
}

interface SankakuPoolResponse {
  readonly name_en?: string;
  readonly name_ja?: string;
  readonly posts?: readonly SankakuPostItem[];
}

interface SankakuKeysetResponse {
  readonly success?: boolean;
  readonly code?: string;
  readonly data?: readonly SankakuPostItem[];
  readonly meta?: { readonly next?: string | null };
}

function postToLink(post: SankakuPostItem): DecryptedLink | null {
  if (post.id === undefined || post.id === null) {
    return null;
  }
  const id = String(post.id);
  const ext = post.file_ext ? post.file_ext.replace(/^\./, "") : "png";
  return {
    url: `https://chan.sankakucomplex.com/posts/${id}`,
    filename: `${id}.${ext}`,
    sizeBytes:
      typeof post.file_size === "number" && post.file_size >= 0 ? post.file_size : undefined,
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "sankakucomplex-list",
    name: "Sankaku Complex List",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [BOOK_PATTERN, TAGS_PATTERN],
  },

  canHandle(url: string): boolean {
    return BOOK_RE.test(url) || TAGS_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const bookMatch = BOOK_RE.exec(url);
    if (bookMatch) {
      const lang = bookMatch[1] || "en";
      const bookId = bookMatch[2];
      const apiUrl = `https://sankakuapi.com/pools/${encodeURIComponent(bookId)}?lang=${encodeURIComponent(lang)}&includes[]=series&exceptStatuses[]=deleted`;
      const resp = await ctx.http.fetch(apiUrl, { headers: API_HEADERS });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
        throw new Error("sankakucomplex book not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`sankakucomplex book API returned HTTP ${resp.status}`);
      }
      const pool = parseJsonObject<SankakuPoolResponse>(resp.text, "sankakucomplex book API");
      const links: DecryptedLink[] = [];
      for (const post of pool.posts ?? []) {
        const link = postToLink(post);
        if (link) {
          links.push(link);
        }
      }
      if (links.length === 0) {
        throw new Error("no posts found in sankakucomplex book");
      }
      const packageName = pool.name_en?.trim() || pool.name_ja?.trim() || bookId;
      return { packageName, links };
    }

    const tagsMatch = TAGS_RE.exec(url);
    if (!tagsMatch) {
      throw new Error("invalid sankakucomplex list url");
    }
    const lang = tagsMatch[1] || "en";
    const rawTags = /[?&]tags=([^&#]+)/i.exec(url)?.[1];
    if (!rawTags) {
      throw new Error("missing tags in sankakucomplex url");
    }
    const decodedTags = decodeURIComponent(rawTags.replace(/\+/g, " "));
    const encodedTags = encodeURIComponent(decodedTags);

    const links: DecryptedLink[] = [];
    let nextCursor: string | null = null;
    const seenCursors = new Set<string>();

    for (let page = 1; page <= MAX_PAGES; page++) {
      let apiUrl = `https://sankakuapi.com/posts/keyset?lang=${encodeURIComponent(lang)}&limit=40&hide_posts_in_books=in-larger-tags&tags=${encodedTags}`;
      if (nextCursor) {
        apiUrl += `&next=${encodeURIComponent(nextCursor)}`;
      }
      const resp = await ctx.http.fetch(apiUrl, { headers: API_HEADERS });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 400 || resp.status === 404) {
        throw new Error("sankakucomplex search not found");
      }
      if (resp.status === 429) {
        throw new Error("sankakucomplex search requires an account or rate limited");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`sankakucomplex search API returned HTTP ${resp.status}`);
      }
      const body = parseJsonObject<SankakuKeysetResponse>(resp.text, "sankakucomplex search API");
      if (body.code === "snackbar__anonymous_tags-limit") {
        throw new Error("sankakucomplex search requires an account");
      }
      for (const post of body.data ?? []) {
        const link = postToLink(post);
        if (link) {
          links.push(link);
        }
      }
      const next = body.meta?.next ?? null;
      if (!next || seenCursors.has(next)) {
        break;
      }
      seenCursors.add(next);
      nextCursor = next;
    }

    if (links.length === 0) {
      throw new Error("no posts found for sankakucomplex tags");
    }
    return { packageName: decodedTags, links };
  },
});
