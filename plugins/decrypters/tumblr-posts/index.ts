import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const POST_URL_RE =
  /^https?:\/\/(?:(?:www\.)?tumblr\.com\/[A-Za-z0-9-]+\/\d+|[A-Za-z0-9-]+\.tumblr\.com\/post\/\d+)(?:[/?#].*)?$/i;
const STATE_SCRIPT_RE =
  /<script type="application\/json" id="___INITIAL_STATE___">([\s\S]*?)<\/script>/;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** Posts on the page, newest first, from the inlined initial-state JSON. */
function pagePosts(page: string): JsonObject[] {
  const raw = STATE_SCRIPT_RE.exec(page)?.[1];
  if (!raw) {
    return [];
  }
  let state: unknown;
  try {
    state = JSON.parse(raw);
  } catch {
    return [];
  }
  const peepr = isObject(state) && isObject(state.PeeprRoute) ? state.PeeprRoute : undefined;
  const timeline = peepr && isObject(peepr.initialTimeline) ? peepr.initialTimeline : undefined;
  const objects = timeline?.objects;
  if (Array.isArray(objects)) {
    return objects.filter(isObject);
  }
  return isObject(objects) ? Object.values(objects).filter(isObject) : [];
}

/** Tumblr's transcoded copies carry the file id in the last path segment; the HD file lives on `vt.`. */
export function hdVideoUrl(url: string): string {
  if (/^https?:\/\/vt\.tumblr\.com\//i.test(url)) {
    return url;
  }
  const id = /\/(tumblr_[^/]+)\/\d+\.[a-z0-9]+$/i.exec(url)?.[1];
  return id ? `https://vt.tumblr.com/${id}.mp4` : url;
}

function contentItems(post: JsonObject): JsonObject[] {
  const items: JsonObject[] = [];
  const own = Array.isArray(post.content) ? post.content : [];
  items.push(...own.filter(isObject));
  const trail = Array.isArray(post.trail) ? post.trail : [];
  for (const repost of trail) {
    if (isObject(repost) && Array.isArray(repost.content)) {
      items.push(...repost.content.filter(isObject));
    }
  }
  return items;
}

function itemLink(item: JsonObject): DecryptedLink | null {
  const type = textField(item, "type");
  if (type === "video") {
    const media = isObject(item.media) ? item.media : undefined;
    const url = textField(item, "url") ?? textField(media, "url");
    return url ? { url: hdVideoUrl(url) } : null;
  }
  if (type === "image") {
    const media = Array.isArray(item.media) ? item.media.find(isObject) : undefined;
    const url = textField(media, "url");
    if (!url) {
      return null;
    }
    // shortcut: `.gifv` renditions stay as-is; add the `.mp4` swap when a player refuses webp.
    return { url };
  }
  return null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "tumblr-posts",
    name: "Tumblr Posts",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:(?:www\\.)?tumblr\\.com/[A-Za-z0-9-]+/\\d+|[A-Za-z0-9-]+\\.tumblr\\.com/post/\\d+)(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return POST_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("post not found");
    }
    if (resp.finalUrl.includes("/login_required/")) {
      throw new Error("post needs a tumblr login");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`tumblr returned HTTP ${resp.status}`);
    }
    const posts = pagePosts(resp.text);
    if (posts.length === 0) {
      throw new Error("post not found");
    }
    const links: DecryptedLink[] = [];
    for (const post of posts) {
      for (const item of contentItems(post)) {
        const link = itemLink(item);
        if (link) {
          links.push(link);
        }
      }
    }
    if (links.length === 0) {
      throw new Error("post has no downloadable media");
    }
    const first = posts[0];
    const blog = textField(first, "blogName") ?? "tumblr";
    const slug = textField(first, "slug");
    return {
      packageName: slug ? `${blog} - ${slug.replace(/-/g, " ")}` : blog,
      links,
    };
  },
});
