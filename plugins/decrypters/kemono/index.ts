import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS =
  "(?:pawchive\\.pw|pawchive\\.st|kemono\\.cr|kemono\\.su|kemono\\.party|coomer\\.st|coomer\\.su|coomer\\.party)";
const POST_PATTERN = `^https?://(?:www\\.)?(${HOSTS})/([^/]+)/user/([\\w\\-.]+)/post/((?:p-)?[a-z0-9]+)(?:/revision/\\d+)?(?:[/?#].*)?$`;
const PROFILE_PATTERN = `^https?://(?:www\\.)?(${HOSTS})/([^/]+)/user/([\\w\\-.]+)/?(?:\\?.*)?(?:[/?#].*)?$`;
const POST_RE = new RegExp(POST_PATTERN, "i");
const PROFILE_RE = new RegExp(PROFILE_PATTERN, "i");

interface KemonoFile {
  readonly name?: string;
  readonly path?: string;
  readonly preview_only?: boolean;
}

interface KemonoPost {
  readonly id?: string;
  readonly title?: string;
  readonly has_full?: boolean;
  readonly preview_state?: string;
  readonly file?: KemonoFile;
  readonly attachments?: readonly KemonoFile[];
}

interface KemonoPostEnvelope {
  readonly post?: KemonoPost;
}

function canonicalHost(host: string): string {
  const lower = host.toLowerCase();
  if (lower.startsWith("pawchive.")) {
    return "pawchive.pw";
  }
  if (lower.startsWith("coomer.")) {
    return "coomer.st";
  }
  return "kemono.cr";
}

function collectPostFiles(
  host: string,
  post: KemonoPost,
  seen: Set<string>,
  out: DecryptedLink[],
): void {
  const hasFull =
    post.has_full !== false ||
    (typeof post.preview_state === "string" && post.preview_state.toLowerCase() === "scraped");

  const items: KemonoFile[] = [];
  if (post.file?.path) {
    items.push(post.file);
  }
  if (Array.isArray(post.attachments)) {
    for (const att of post.attachments) {
      if (att?.path) {
        items.push(att);
      }
    }
  }

  for (const item of items) {
    const path = item.path;
    if (!path) {
      continue;
    }
    const useFull = hasFull && !item.preview_only;
    const base = useFull ? `https://${host}/data` : `https://${host}/thumbnail/data`;
    const fileUrl =
      useFull && item.name ? `${base}${path}?f=${encodeURIComponent(item.name)}` : `${base}${path}`;
    if (seen.has(fileUrl)) {
      continue;
    }
    seen.add(fileUrl);
    const filename = item.name ? (useFull ? item.name : `thumb_${item.name}`) : undefined;
    out.push({ url: fileUrl, filename });
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "kemono",
    name: "Kemono / Pawchive",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [POST_PATTERN, PROFILE_PATTERN],
  },

  canHandle(url: string): boolean {
    return POST_RE.test(url) || PROFILE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const postMatch = POST_RE.exec(url);
    if (postMatch) {
      const host = canonicalHost(postMatch[1]);
      const service = postMatch[2];
      const userId = postMatch[3];
      const postId = postMatch[4];
      const apiUrl = `https://${host}/api/v1/${encodeURIComponent(service)}/user/${encodeURIComponent(userId)}/post/${encodeURIComponent(postId)}`;
      const resp = await ctx.http.fetch(apiUrl, { headers: { Accept: "text/css" } });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("kemono post not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`kemono api returned HTTP ${resp.status}`);
      }
      const envelope = parseJsonObject<KemonoPostEnvelope & KemonoPost>(resp.text, "kemono post");
      const post = envelope.post ?? envelope;
      const links: DecryptedLink[] = [];
      collectPostFiles(host, post, new Set<string>(), links);
      if (links.length === 0) {
        throw new Error("no files found in kemono post");
      }
      return {
        packageName: post.title?.trim() || `${service}_${userId}_${postId}`,
        links,
      };
    }

    const profileMatch = PROFILE_RE.exec(url);
    if (!profileMatch) {
      throw new Error("invalid kemono url");
    }
    const host = canonicalHost(profileMatch[1]);
    const service = profileMatch[2];
    const userId = profileMatch[3];
    const apiUrl = `https://${host}/api/v1/${encodeURIComponent(service)}/user/${encodeURIComponent(userId)}/posts?o=0`;
    const resp = await ctx.http.fetch(apiUrl, { headers: { Accept: "text/css" } });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("kemono profile not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`kemono api returned HTTP ${resp.status}`);
    }

    let posts: unknown;
    try {
      posts = JSON.parse(resp.text);
    } catch {
      throw new Error("kemono profile returned invalid JSON");
    }
    if (!Array.isArray(posts) || posts.length === 0) {
      throw new Error("kemono profile has no posts");
    }

    const links: DecryptedLink[] = [];
    for (const entry of posts) {
      const id =
        entry !== null && typeof entry === "object" && "id" in entry
          ? String((entry as { id: unknown }).id)
          : "";
      if (id) {
        links.push({ url: `https://${host}/${service}/user/${userId}/post/${id}` });
      }
    }
    if (links.length === 0) {
      throw new Error("kemono profile has no posts");
    }
    return {
      packageName: `${service}_${userId}`,
      links,
    };
  },
});
