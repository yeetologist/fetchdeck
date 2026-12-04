import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const POST_PATTERN = "^https?://(?:[\\w-]+\\.)?bdsmlr\\.com/post/(\\d+)/?(?:[/?#].*)?$";
const BLOG_PATH_PATTERN = "^https?://(?:www\\.)?bdsmlr\\.com/blog/([\\w-]+)(?:/?)(?:[/?#].*)?$";
const SUBDOMAIN_PATTERN = "^https?://([\\w-]+)\\.bdsmlr\\.com/?(?:[?#].*)?$";

const POST_RE = new RegExp(POST_PATTERN, "i");
const BLOG_PATH_RE = new RegExp(BLOG_PATH_PATTERN, "i");
const SUBDOMAIN_RE = new RegExp(SUBDOMAIN_PATTERN, "i");
const RESERVED_SUBS = new Set(["www", "api-prod", "cdn", "ocdn"]);
const API_BASE = "https://api-prod.bdsmlr.com/v2/api";
const MAX_PAGES = 20;

interface BdsmlrMediaItem {
  readonly original?: {
    readonly url?: string;
  };
}

interface BdsmlrPost {
  readonly id?: string | number;
  readonly blogName?: string;
  readonly mediaRepresentation?: {
    readonly items?: readonly BdsmlrMediaItem[];
  };
  readonly content?: {
    readonly url?: string;
  };
}

interface PostDetailResponse {
  readonly post?: BdsmlrPost;
}

interface BlogAffinityResponse {
  readonly blogId?: string | number;
  readonly blogName?: string;
}

interface BlogActivityResponse {
  readonly timelineItems?: ReadonlyArray<{ readonly post?: BdsmlrPost }>;
  readonly page?: {
    readonly nextPageToken?: string | null;
  };
}

function collectPostMedia(post: BdsmlrPost, seen: Set<string>, out: DecryptedLink[]): void {
  const postId = post.id !== undefined ? String(post.id) : "";
  const username = (post.blogName ?? "bdsmlr").toLowerCase();
  const items = post.mediaRepresentation?.items ?? [];
  let idx = 0;
  for (const item of items) {
    const mediaUrl = item.original?.url?.trim();
    if (!mediaUrl || seen.has(mediaUrl)) {
      continue;
    }
    seen.add(mediaUrl);
    idx += 1;
    const extMatch = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(mediaUrl);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
    const suffix = items.length > 1 ? `_${idx}` : "";
    const filename = postId ? `${username}_${postId}${suffix}${ext}` : undefined;
    out.push({ url: mediaUrl, filename });
  }
  if (idx === 0 && post.content?.url) {
    const extUrl = post.content.url.trim();
    if (extUrl && !seen.has(extUrl)) {
      seen.add(extUrl);
      out.push({ url: extUrl });
    }
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "bdsmlr",
    name: "BDSMLR",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [POST_PATTERN, BLOG_PATH_PATTERN, SUBDOMAIN_PATTERN],
  },

  canHandle(url: string): boolean {
    if (POST_RE.test(url) || BLOG_PATH_RE.test(url)) {
      return true;
    }
    const sub = SUBDOMAIN_RE.exec(url)?.[1]?.toLowerCase();
    return Boolean(sub && !RESERVED_SUBS.has(sub));
  },

  async decryptLinks(ctx, url) {
    const postMatch = POST_RE.exec(url);
    if (postMatch) {
      const postId = Number.parseInt(postMatch[1], 10);
      const resp = await ctx.http.fetch(`${API_BASE}/get-post-detail`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ post_id: postId }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("bdsmlr post not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`bdsmlr api returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<PostDetailResponse>(resp.text, "bdsmlr post");
      if (!data.post) {
        throw new Error("bdsmlr post not found");
      }
      const links: DecryptedLink[] = [];
      collectPostMedia(data.post, new Set<string>(), links);
      if (links.length === 0) {
        throw new Error("no media found in bdsmlr post");
      }
      const blog = (data.post.blogName ?? "bdsmlr").toLowerCase();
      return {
        packageName: `${blog}_${postMatch[1]}`,
        links,
      };
    }

    const blogName = BLOG_PATH_RE.exec(url)?.[1] ?? SUBDOMAIN_RE.exec(url)?.[1];
    if (!blogName || RESERVED_SUBS.has(blogName.toLowerCase())) {
      throw new Error("invalid bdsmlr url");
    }

    const infoResp = await ctx.http.fetch(`${API_BASE}/blog-tag-affinity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blog_name: blogName }),
    });
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    if (infoResp.status === 404 || infoResp.status === 410) {
      throw new Error("bdsmlr blog not found");
    }
    if (infoResp.status < 200 || infoResp.status >= 300) {
      throw new Error(`bdsmlr api returned HTTP ${infoResp.status}`);
    }
    const blogInfo = parseJsonObject<BlogAffinityResponse>(infoResp.text, "bdsmlr blog");
    if (blogInfo.blogId === undefined || blogInfo.blogId === null) {
      throw new Error("bdsmlr blog not found");
    }

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let pageToken: string | undefined;

    for (let i = 0; i < MAX_PAGES; i++) {
      const pageObj: Record<string, unknown> = { page_size: 15 };
      if (pageToken) {
        pageObj.page_token = pageToken;
      }
      const actResp = await ctx.http.fetch(`${API_BASE}/list-blog-activity`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blog_id: blogInfo.blogId,
          sort_field: 1,
          order: 2,
          post_types: [1, 2, 3, 4, 5, 6, 7],
          activity_kinds: ["post", "reblog", "like", "comment"],
          page: pageObj,
          page_size: 15,
        }),
      });
      if (isChallenge(actResp)) {
        throw blockedError();
      }
      if (actResp.status < 200 || actResp.status >= 300) {
        throw new Error(`bdsmlr activity api returned HTTP ${actResp.status}`);
      }
      const act = parseJsonObject<BlogActivityResponse>(actResp.text, "bdsmlr activity");
      const timeline = act.timelineItems ?? [];
      if (timeline.length === 0) {
        break;
      }
      for (const entry of timeline) {
        if (entry.post) {
          collectPostMedia(entry.post, seen, links);
        }
      }
      const next = act.page?.nextPageToken;
      if (!next) {
        break;
      }
      pageToken = next;
    }

    if (links.length === 0) {
      throw new Error("no media found in bdsmlr blog");
    }
    return {
      packageName: blogInfo.blogName || blogName,
      links,
    };
  },
});
