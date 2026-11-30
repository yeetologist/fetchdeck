import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://my.hidrive.com/api";
const URL_PATTERN =
  "^https?://(?:my\\.hidrive\\.com|(?:www\\.)?hidrive\\.strato\\.com)/share/([^/?#]+)(?:/([^#]*))?(?:#(\\$.*))?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_FOLDERS = 50;

interface ShareInfoResponse {
  readonly has_password?: boolean;
}

interface ShareTokenResponse {
  readonly access_token?: string;
  readonly root_name?: string;
}

interface DirMember {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly path?: string;
  readonly size?: number;
}

interface DirResponse {
  readonly members?: readonly DirMember[];
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "hidrive-share",
    name: "STRATO HiDrive Share",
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
      throw new Error("invalid hidrive share url");
    }
    const shareId = match[1];
    let startPath = "/";
    if (match[2]) {
      startPath = `/${match[2]}`;
    } else if (match[3]) {
      const frag = match[3].replace(/^\$/, "");
      if (frag.startsWith("/")) {
        startPath = frag;
      }
    }

    const infoResp = await ctx.http.fetch(
      `${API_BASE}/share/info?id=${encodeURIComponent(shareId)}`,
      { headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" } },
    );
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    if (infoResp.status === 404 || infoResp.status === 410) {
      throw new Error("hidrive share not found");
    }
    if (infoResp.status < 200 || infoResp.status >= 300) {
      throw new Error(`hidrive share info returned HTTP ${infoResp.status}`);
    }
    const info = parseJsonObject<ShareInfoResponse>(infoResp.text, "hidrive share info");
    if (info.has_password === true) {
      throw new Error("hidrive share is password protected");
    }

    const tokResp = await ctx.http.fetch(`${API_BASE}/share/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: `id=${encodeURIComponent(shareId)}`,
    });
    if (isChallenge(tokResp)) {
      throw blockedError();
    }
    if (tokResp.status === 403) {
      throw new Error("hidrive share is password protected");
    }
    if (tokResp.status < 200 || tokResp.status >= 300) {
      throw new Error(`hidrive share token returned HTTP ${tokResp.status}`);
    }
    const tok = parseJsonObject<ShareTokenResponse>(tokResp.text, "hidrive share token");
    const accessToken = tok.access_token?.trim();
    if (!accessToken) {
      throw new Error("hidrive access token missing");
    }

    const packageName = tok.root_name ? decodeHtmlEntities(tok.root_name).trim() : shareId;
    const queue: string[] = [startPath];
    const visited = new Set<string>();
    const links: DecryptedLink[] = [];
    const fields = encodeURIComponent(
      "id,path,members.id,members.name,members.path,members.type,members.size",
    );

    while (queue.length > 0 && visited.size < MAX_FOLDERS) {
      const currentPath = queue.shift();
      if (!currentPath || visited.has(currentPath)) {
        continue;
      }
      visited.add(currentPath);

      const dirUrl = `${API_BASE}/dir?path=${encodeURIComponent(currentPath)}&fields=${fields}&members=all&limit=0%2C5000&sort=none`;
      const dirResp = await ctx.http.fetch(dirUrl, {
        headers: {
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (isChallenge(dirResp)) {
        throw blockedError();
      }
      if (dirResp.status < 200 || dirResp.status >= 300) {
        throw new Error(`hidrive dir API returned HTTP ${dirResp.status}`);
      }
      const dir = parseJsonObject<DirResponse>(dirResp.text, "hidrive dir");
      for (const member of dir.members ?? []) {
        if (member.type === "file" && member.id) {
          const filename = member.name ? safeDecode(member.name).trim() : member.id;
          const sizeBytes =
            typeof member.size === "number" && Number.isFinite(member.size) && member.size >= 0
              ? member.size
              : undefined;
          links.push({
            url: `https://my.hidrive.com/share/${shareId}#file_id=${member.id}`,
            filename,
            ...(sizeBytes !== undefined ? { sizeBytes } : {}),
          });
        } else if (member.type === "dir" && member.path) {
          queue.push(safeDecode(member.path));
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in hidrive share");
    }
    return {
      packageName,
      links,
    };
  },
});
