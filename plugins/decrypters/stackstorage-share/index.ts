import { headerValue, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://([\\w\\-]+)\\.stackstorage\\.com/s/([A-Za-z0-9\\-_]+)(?:\\?.*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PAGE_SIZE = 100;
const MAX_FOLDERS = 50;
const MAX_PAGES = 50;

interface StackNode {
  readonly id?: string | number;
  readonly name?: string;
  readonly dir?: boolean;
  readonly size?: number;
}

interface StackNodesResponse {
  readonly nodes?: readonly StackNode[];
  readonly total?: number;
}

function nodeToLink(subdomain: string, shareId: string, node: StackNode): DecryptedLink | null {
  if (node.id === undefined || node.id === null) {
    return null;
  }
  const nodeId = String(node.id);
  const filename = node.name?.trim() || nodeId;
  const sizeBytes =
    typeof node.size === "number" && Number.isFinite(node.size) && node.size >= 0
      ? node.size
      : undefined;
  return {
    url: `https://${subdomain}.stackstorage.com/s/${shareId}/file/${encodeURIComponent(nodeId)}/${encodeURIComponent(filename)}`,
    filename,
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "stackstorage-share",
    name: "TransIP STACK Share",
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
      throw new Error("invalid stackstorage share url");
    }
    const [, subdomain, shareId] = match;
    const baseApi = `https://${subdomain}.stackstorage.com/api/v2/share/${shareId}`;

    const authResp = await ctx.http.fetch(baseApi, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"password":""}',
    });
    if (isChallenge(authResp)) {
      throw blockedError();
    }
    if (authResp.status === 404 || authResp.status === 410 || authResp.status === 503) {
      throw new Error("stackstorage share not found");
    }
    if (authResp.status === 401) {
      throw new Error("stackstorage share is password protected");
    }
    if (authResp.status === 412) {
      throw new Error("stackstorage share requires an account");
    }
    if (authResp.status < 200 || authResp.status >= 300) {
      throw new Error(`stackstorage auth returned HTTP ${authResp.status}`);
    }
    const shareToken = headerValue(authResp.headers, "x-sharetoken");
    if (!shareToken) {
      throw new Error("stackstorage share token missing");
    }

    const sessionHeaders = {
      Cookie: `ShareSession=${shareToken}`,
      "X-Sharetoken": shareToken,
    };

    const rootResp = await ctx.http.fetch(baseApi, { headers: sessionHeaders });
    if (isChallenge(rootResp)) {
      throw blockedError();
    }
    if (rootResp.status < 200 || rootResp.status >= 300) {
      throw new Error(`stackstorage root info returned HTTP ${rootResp.status}`);
    }
    const rootNode = parseJsonObject<StackNode>(rootResp.text, "stackstorage root");
    if (rootNode.id === undefined || rootNode.id === null) {
      throw new Error("stackstorage root id missing");
    }

    if (rootNode.dir !== true) {
      const single = nodeToLink(subdomain, shareId, rootNode);
      if (!single) {
        throw new Error("stackstorage file info missing");
      }
      return { links: [single] };
    }

    const packageName = rootNode.name?.trim() || shareId;
    const queue: string[] = [String(rootNode.id)];
    const visited = new Set<string>();
    const links: DecryptedLink[] = [];

    while (queue.length > 0 && visited.size < MAX_FOLDERS) {
      const parentId = queue.shift();
      if (!parentId || visited.has(parentId)) {
        continue;
      }
      visited.add(parentId);

      let offset = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const listUrl = `${baseApi}/nodes?limit=${PAGE_SIZE}&orderBy=default&reverse=false&namePrefixExclude=&parentID=${encodeURIComponent(parentId)}&search=&mediaType=all&offset=${offset}`;
        const listResp = await ctx.http.fetch(listUrl, { headers: sessionHeaders });
        if (isChallenge(listResp)) {
          throw blockedError();
        }
        if (listResp.status < 200 || listResp.status >= 300) {
          throw new Error(`stackstorage nodes API returned HTTP ${listResp.status}`);
        }
        const data = parseJsonObject<StackNodesResponse>(listResp.text, "stackstorage nodes");
        const nodes = data.nodes ?? [];
        if (nodes.length === 0) {
          break;
        }
        for (const node of nodes) {
          if (node.dir === true && node.id !== undefined && node.id !== null) {
            queue.push(String(node.id));
          } else {
            const link = nodeToLink(subdomain, shareId, node);
            if (link) {
              links.push(link);
            }
          }
        }
        offset += nodes.length;
        const total = typeof data.total === "number" ? data.total : undefined;
        if (nodes.length < PAGE_SIZE || (total !== undefined && offset >= total)) {
          break;
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in stackstorage share");
    }
    return {
      packageName,
      links,
    };
  },
});
