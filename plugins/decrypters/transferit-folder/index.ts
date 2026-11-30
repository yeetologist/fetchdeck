import { base64ToBytes, decodeUtf8, decryptAttributes, MegaApiError } from "../../lib/mega.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://bt7.api.mega.co.nz/cs";
const URL_PATTERN = "^https?://(?:www\\.)?transfer\\.it/t/([A-Za-z0-9_-]{12,})(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TransferInfoResponse {
  readonly t?: string;
  readonly pw?: unknown;
}

interface TransferNode {
  readonly h?: string;
  readonly t?: number;
  readonly a?: string;
  readonly k?: string;
  readonly s?: number;
}

interface TransferListResponse {
  readonly f?: readonly TransferNode[];
}

function deterministicSeq(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return 100_000 + (hash % 899_999_000);
}

async function callTransferApi<T>(
  ctx: HostContext,
  command: Readonly<Record<string, unknown>>,
  transferId?: string,
): Promise<T> {
  const payload = JSON.stringify([command]);
  const seq = deterministicSeq(`${transferId ?? ""}:${payload}`);
  const xParam = transferId ? `&x=${encodeURIComponent(transferId)}` : "";
  const url = `${API_BASE}?id=${seq}&v=3&domain=transferit${xParam}`;
  const resp = await ctx.http.fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`transfer.it API returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("transfer.it API returned invalid JSON");
  }
  if (typeof parsed === "number") {
    throw new MegaApiError(parsed, `transfer.it API error ${parsed}`, parsed === -9);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("transfer.it API returned unexpected response");
  }
  const first = parsed[0];
  if (typeof first === "number") {
    if (first === -14) {
      throw new Error("transfer.it transfer is password protected");
    }
    throw new MegaApiError(first, `transfer.it API error ${first}`, first === -9);
  }
  if (first !== null && typeof first === "object") {
    const obj = first as Record<string, unknown>;
    if (typeof obj.e === "number" && obj.e < 0) {
      if (obj.e === -14) {
        throw new Error("transfer.it transfer is password protected");
      }
      throw new MegaApiError(obj.e, `transfer.it API error ${obj.e}`, obj.e === -9);
    }
    return first as T;
  }
  throw new Error("transfer.it API returned unexpected entry");
}

function isTruthyPasswordFlag(pw: unknown): boolean {
  return pw !== undefined && pw !== null && pw !== false && pw !== 0 && pw !== "0" && pw !== "";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "transferit-folder",
    name: "Transfer.it Transfers",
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
      throw new Error("invalid transfer.it url");
    }
    const transferId = match[1];
    const info = await callTransferApi<TransferInfoResponse>(ctx, { a: "xi", xh: transferId });
    if (isTruthyPasswordFlag(info.pw)) {
      throw new Error("transfer.it transfer is password protected");
    }

    let packageName = transferId;
    if (typeof info.t === "string" && info.t.length > 0) {
      try {
        const decoded = decodeUtf8(base64ToBytes(info.t)).trim();
        if (decoded) {
          packageName = decoded;
        }
      } catch {
        // Keep transferId fallback.
      }
    }

    const listing = await callTransferApi<TransferListResponse>(
      ctx,
      { a: "f", c: 1, r: 1 },
      transferId,
    );
    const nodes = Array.isArray(listing.f) ? listing.f : [];
    const links: DecryptedLink[] = [];
    for (const node of nodes) {
      if (node.t !== 0 || typeof node.h !== "string" || typeof node.k !== "string") {
        continue;
      }
      let filename = node.h;
      if (typeof node.a === "string") {
        try {
          const attrs = decryptAttributes(ctx, node.a, base64ToBytes(node.k));
          if (attrs.n?.trim()) {
            filename = attrs.n.trim();
          }
        } catch {
          // Keep node handle fallback.
        }
      }
      links.push({
        url: `https://transfer.it/t/${transferId}/node/${node.h}#${node.k}`,
        filename,
        sizeBytes: typeof node.s === "number" && Number.isFinite(node.s) ? node.s : undefined,
      });
    }

    if (links.length === 0) {
      throw new Error("no files found in transfer.it transfer");
    }

    return { packageName, links };
  },
});
