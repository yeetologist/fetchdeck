import { parseJsonObject } from "../../lib/common.ts";
import { sha256Hex } from "../../lib/sha256.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const API_BASE = "https://api.gofile.io";
const FOLDER_RE = /^https?:\/\/(?:www\.)?gofile\.io\/(?:#download#|d\/)([A-Za-z0-9-]+)/i;
const SHARE_RE = /^https?:\/\/(?:www\.)?gofile\.io\/\?c=([A-Za-z0-9-]+)(?:$|#(?!file=))/i;
const MAX_DEPTH = 3;

interface Entry {
  readonly id?: string;
  readonly type?: string;
  readonly code?: string;
  readonly name?: string;
  readonly size?: number;
  readonly link?: string;
  readonly directLink?: string;
  readonly passwordStatus?: string;
  readonly canAccess?: boolean;
  readonly children?: Readonly<Record<string, Entry>>;
}

interface ApiResponse {
  readonly status?: string;
  readonly data?: Entry;
}

/** Website token the API expects next to the bearer token. */
function websiteToken(token: string): string {
  const block = Math.floor(Date.now() / 1000 / 14400);
  return sha256Hex(`fetchdeck::${""}::${token}::${block}::9844d94d963d30`);
}

async function guestToken(ctx: HostContext): Promise<string> {
  const resp = await ctx.http.fetch(`${API_BASE}/accounts`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://gofile.io",
      Referer: "https://gofile.io/",
    },
    body: "{}",
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gofile account returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<{ status?: string; data?: { token?: string } }>(resp.text, "gofile");
  const token = data.data?.token;
  if (data.status?.toLowerCase() !== "ok" || !token) {
    throw new Error("gofile could not create a guest token");
  }
  return token;
}

async function contents(ctx: HostContext, id: string, token: string): Promise<Entry> {
  const resp = await ctx.http.fetch(`${API_BASE}/contents/${id}?contentId=${id}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Website-Token": websiteToken(token),
      Origin: "https://gofile.io",
      Referer: "https://gofile.io/",
    },
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gofile contents returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<ApiResponse>(resp.text, "gofile");
  if (data.status !== "ok" || !data.data) {
    throw new Error(`gofile contents failed: ${data.status ?? "unknown"}`);
  }
  if (data.data.canAccess === false) {
    throw new Error("gofile link is private");
  }
  if (
    data.data.passwordStatus === "passwordRequired" ||
    data.data.passwordStatus === "passwordWrong"
  ) {
    // shortcut: password-protected gofile folders are not supported.
    throw new Error("gofile link needs a password");
  }
  return data.data;
}

function fileLink(folderId: string, fileId: string): DecryptedLink {
  return { url: `https://gofile.io/?c=${folderId}#file=${fileId}` };
}

async function collect(
  ctx: HostContext,
  folderId: string,
  token: string,
  depth: number,
  seen: Set<string>,
  out: DecryptedLink[],
): Promise<string | undefined> {
  if (depth > MAX_DEPTH || seen.has(folderId)) {
    return undefined;
  }
  seen.add(folderId);
  const data = await contents(ctx, folderId, token);
  if (data.type === "file") {
    out.push(fileLink(folderId, data.id ?? folderId));
    return undefined;
  }
  if (data.type !== "folder") {
    throw new Error("gofile link has an unsupported type");
  }
  for (const [childId, child] of Object.entries(data.children ?? {})) {
    if (child.type === "file") {
      out.push(fileLink(folderId, childId));
    } else if (child.type === "folder" && child.code) {
      await collect(ctx, child.code, token, depth + 1, seen, out);
    }
  }
  return data.name?.trim() || undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gofile-crawler",
    name: "Gofile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?gofile\\.io/(?:#download#|d/)[A-Za-z0-9-]+",
      // The `#file=` share links belong to the gofile hoster; `canHandle` rejects them.
      "^https?://(?:www\\.)?gofile\\.io/\\?c=[A-Za-z0-9-]+",
    ],
  },

  canHandle(url: string): boolean {
    return FOLDER_RE.test(url) || SHARE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const folderId = FOLDER_RE.exec(url)?.[1] ?? SHARE_RE.exec(url)?.[1];
    if (!folderId) {
      throw new Error("invalid gofile url");
    }
    const token = await guestToken(ctx);
    const links: DecryptedLink[] = [];
    const name = await collect(ctx, folderId, token, 0, new Set<string>(), links);
    if (links.length === 0) {
      throw new Error("gofile folder is empty");
    }
    return {
      packageName: name || folderId,
      links,
    };
  },
});
