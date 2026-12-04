import { parseJsonObject } from "../../lib/common.ts";
import { sha256Hex } from "../../lib/sha256.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const API_BASE = "https://api.gofile.io";
const FOLDER_RE = /^https?:\/\/(?:www\.)?gofile\.io\/(?:#download#|d\/)([A-Za-z0-9-]+)/i;
const SHARE_RE = /^https?:\/\/(?:www\.)?gofile\.io\/\?c=([A-Za-z0-9-]+)(?:$|#(?!file=))/i;
// Upstream JDownloader UA: gofile validates X-Website-Token against the User-Agent it receives.
const UA = "JDownloader<->Gofile";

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

function websiteToken(token: string): string {
  const block = Math.floor(Date.now() / 1000 / 14400);
  return sha256Hex(`${UA}::${""}::${token}::${block}::9844d94d963d30`);
}

async function guestToken(ctx: HostContext): Promise<string> {
  const resp = await ctx.http.fetch(`${API_BASE}/accounts`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": UA,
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
      "User-Agent": UA,
      "X-Website-Token": websiteToken(token),
      Origin: "https://gofile.io",
      Referer: "https://gofile.io/",
    },
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gofile contents returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<ApiResponse>(resp.text, "gofile");
  if (data.status === "error-rateLimit") {
    throw new Error("gofile rate limit reached, try again later");
  }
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
    throw new Error("gofile link needs a password");
  }
  return data.data;
}

function fileLink(folderId: string, fileId: string, entry: Entry): DecryptedLink {
  // filename marks the link online in LinkGrabber, skipping a per-file guest-token check
  return {
    url: `https://gofile.io/?c=${folderId}#file=${fileId}`,
    filename: entry.name?.trim() || undefined,
    sizeBytes: entry.size && entry.size > 0 ? entry.size : undefined,
  };
}

function listLinks(folderId: string, data: Entry): DecryptedLink[] {
  if (data.type === "file") {
    return [fileLink(folderId, data.id ?? folderId, data)];
  }
  if (data.type !== "folder") {
    throw new Error("gofile link has an unsupported type");
  }
  const out: DecryptedLink[] = [];
  for (const [childId, child] of Object.entries(data.children ?? {})) {
    if (child.type === "file") {
      out.push(fileLink(folderId, childId, child));
    } else if (child.type === "folder" && child.code) {
      out.push({ url: `https://gofile.io/d/${child.code}` });
    }
  }
  return out;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gofile-crawler",
    name: "Gofile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?gofile\\.io/(?:#download#|d/)[A-Za-z0-9-]+",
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
    const data = await contents(ctx, folderId, token);
    const links = listLinks(folderId, data);
    const name = data.type === "folder" ? data.name?.trim() : undefined;
    if (links.length === 0) {
      throw new Error("gofile folder is empty");
    }
    return {
      packageName: name || folderId,
      links,
    };
  },
});
