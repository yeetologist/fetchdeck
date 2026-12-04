import { parseJsonObject } from "../../lib/common.ts";
import { sha256Hex } from "../../lib/sha256.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const API_BASE = "https://api.gofile.io";
// Upstream JDownloader UA: gofile validates X-Website-Token against the User-Agent it receives.
const UA = "JDownloader<->Gofile";
const FILE_RE = /^https?:\/\/(?:www\.)?gofile\.io\/\?c=([A-Za-z0-9-]+)#file=([A-Za-z0-9-]+)$/i;

interface Entry {
  readonly id?: string;
  readonly type?: string;
  readonly name?: string;
  readonly size?: number;
  readonly link?: string;
  readonly directLink?: string;
  readonly children?: Readonly<Record<string, Entry>>;
}

interface ApiResponse {
  readonly status?: string;
  readonly data?: Entry;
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

async function folder(ctx: HostContext, id: string, token: string): Promise<ApiResponse> {
  const block = Math.floor(Date.now() / 1000 / 14400);
  const resp = await ctx.http.fetch(`${API_BASE}/contents/${id}?contentId=${id}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": UA,
      "X-Website-Token": sha256Hex(`${UA}::${""}::${token}::${block}::9844d94d963d30`),
      Origin: "https://gofile.io",
      Referer: "https://gofile.io/",
    },
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gofile contents returned HTTP ${resp.status}`);
  }
  return parseJsonObject<ApiResponse>(resp.text, "gofile");
}

interface Target {
  readonly entry: Entry;
  readonly token: string;
}

async function target(ctx: HostContext, url: string): Promise<Target | null> {
  const match = FILE_RE.exec(url);
  if (!match) {
    throw new Error("invalid gofile file url");
  }
  const [, folderId, fileId] = match;
  const token = await guestToken(ctx);
  const response = await folder(ctx, folderId, token);
  if (response.status === "error-rateLimit") {
    throw new Error("gofile rate limit reached, try again later");
  }
  if (response.status !== "ok" || !response.data) {
    return null;
  }
  const data = response.data;
  const entry = data.type === "file" && data.id === fileId ? data : data.children?.[fileId];
  return entry ? { entry, token } : null;
}

function directUrl(entry: Entry): string | null {
  const url = entry.link ?? entry.directLink;
  return url && url.length > 0 ? url : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "gofile",
    name: "Gofile",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?gofile\\.io/\\?c=[A-Za-z0-9-]+#file=[A-Za-z0-9-]+$"],
  },

  canHandle(url: string): boolean {
    return FILE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const found = await target(ctx, url);
    if (!found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: found.entry.name?.trim() || undefined,
      sizeBytes: found.entry.size && found.entry.size > 0 ? found.entry.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const found = await target(ctx, url);
    const download = found ? directUrl(found.entry) : null;
    if (!found || !download) {
      throw new Error("gofile file not found");
    }
    return {
      url: download,
      filename: found.entry.name?.trim() || undefined,
      headers: { Cookie: `accountToken=${found.token}` },
    };
  },
});
