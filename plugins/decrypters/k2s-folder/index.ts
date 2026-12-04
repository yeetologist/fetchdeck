import { parseJson } from "../../lib/multihost.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOST_GROUP =
  "k2s\\.cc|keep2share\\.cc|k2share\\.cc|keep2s\\.cc|keep2\\.cc|fileboom\\.me|fboom\\.me|tezfiles\\.com|publish2\\.me";
const URL_PATTERN = `^https?://(?:[a-z0-9-]+\\.)?(${HOST_GROUP})/folder(?:/info)?/([a-z0-9]{13,})(?:/[^?#]*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const K2S_V1_BASE = "https://api.k2s.cc/v1";
const V1_CLIENT_ID = "k2s_web_app";
const V1_CLIENT_SECRET_HEX = "706A633870795A76377668736365786570464E7A6D753450";
const PAGE_LIMIT = 50;

interface K2sItem {
  readonly id?: string;
  readonly name?: string;
  readonly size?: number;
  readonly is_folder?: boolean;
  readonly type?: string;
  readonly is_available?: boolean;
  readonly isDeleted?: boolean;
}

interface GetFileStatusResponse {
  readonly status?: string;
  readonly name?: string;
  readonly is_available?: boolean;
  readonly is_folder?: boolean;
  readonly files?: readonly K2sItem[];
  readonly message?: string;
}

interface V1TokenResponse {
  readonly access_token?: string;
}

interface V1FilesResponse {
  readonly total?: number;
  readonly items?: readonly K2sItem[];
}

function hexToAscii(hex: string): string {
  let out = "";
  for (let i = 0; i < hex.length; i += 2) {
    out += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16));
  }
  return out;
}

async function listV1Files(ctx: HostContext, folderId: string): Promise<readonly K2sItem[]> {
  const tokenResp = await ctx.http.fetch(`${K2S_V1_BASE}/auth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client_id: V1_CLIENT_ID,
      client_secret: hexToAscii(V1_CLIENT_SECRET_HEX),
      grant_type: "client_credentials",
    }),
  });
  if (isChallenge(tokenResp)) {
    throw blockedError();
  }
  if (tokenResp.status < 200 || tokenResp.status >= 300) {
    throw new Error(`k2s v1 token returned HTTP ${tokenResp.status}`);
  }
  const tokenData = parseJson<V1TokenResponse>(tokenResp.text);
  const accessToken = tokenData?.access_token?.trim();
  if (!accessToken) {
    throw new Error("k2s v1 token missing");
  }

  const all: K2sItem[] = [];
  let offset = 0;
  let total: number | undefined;
  for (let page = 0; page < 40; page++) {
    const resp = await ctx.http.fetch(
      `${K2S_V1_BASE}/files?limit=${PAGE_LIMIT}&offset=${offset}&sort=name&folderId=${encodeURIComponent(folderId)}&withFolders=true`,
      {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`k2s v1 files returned HTTP ${resp.status}`);
    }
    const pageData = parseJson<V1FilesResponse>(resp.text);
    if (typeof pageData?.total === "number") {
      total = pageData.total;
    }
    const items = pageData?.items ?? [];
    if (items.length === 0) {
      break;
    }
    all.push(...items);
    if (total !== undefined && all.length >= total) {
      break;
    }
    offset += items.length;
  }
  return all;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "k2s-folder",
    name: "Keep2Share Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid k2s folder url");
    }
    const host = match[1].toLowerCase();
    const rawId = match[2];
    const folderId = rawId.length === 13 ? rawId.toLowerCase() : rawId;

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    let packageName: string | undefined;
    let offset = 0;

    for (let page = 0; page < 40; page++) {
      const resp = await ctx.http.fetch(`https://${host}/api/v2/getfilestatus`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          id: folderId,
          limit: PAGE_LIMIT,
          offset,
        }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (
        resp.status === 400 ||
        resp.status === 403 ||
        resp.status === 404 ||
        resp.status === 406
      ) {
        throw new Error("k2s folder not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`k2s getfilestatus returned HTTP ${resp.status}`);
      }

      const data = parseJson<GetFileStatusResponse>(resp.text);
      if (!data || data.status === "error") {
        throw new Error(data?.message || "k2s folder not found");
      }
      if (!packageName && typeof data.name === "string" && data.name.trim().length > 0) {
        packageName = data.name.trim();
      }

      let items = data.files ?? [];
      if (items.length === 0 && data.is_available === true && data.is_folder === true) {
        items = await listV1Files(ctx, folderId);
      }
      if (items.length === 0) {
        break;
      }

      let addedThisPage = 0;
      for (const item of items) {
        const id = item.id?.trim();
        if (!id || seen.has(id)) {
          continue;
        }
        seen.add(id);
        addedThisPage++;
        const itemName = item.name?.trim();
        if (item.is_folder === true || item.type === "folder") {
          const folderUrl = itemName
            ? `https://${host}/folder/${id}/${encodeURIComponent(itemName)}`
            : `https://${host}/folder/${id}`;
          links.push(folderUrl);
        } else {
          const fileUrl = itemName
            ? `https://${host}/file/${id}/${encodeURIComponent(itemName)}`
            : `https://${host}/file/${id}`;
          links.push({
            url: fileUrl,
            filename: itemName || undefined,
            sizeBytes: typeof item.size === "number" && item.size >= 0 ? item.size : undefined,
          });
        }
      }

      if (addedThisPage === 0 || items.length < PAGE_LIMIT) {
        break;
      }
      offset += PAGE_LIMIT;
    }

    if (links.length === 0) {
      throw new Error("k2s folder is empty");
    }
    return { packageName, links };
  },
});
