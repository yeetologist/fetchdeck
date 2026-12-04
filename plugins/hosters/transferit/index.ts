import {
  base64ToBytes,
  decryptAttributes,
  extractDownloadUrl,
  MegaApiError,
} from "../../lib/mega.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://bt7.api.mega.co.nz/cs";
const URL_PATTERN =
  "^https?://(?:www\\.)?transfer\\.it/t/([A-Za-z0-9_-]{12,})/node/([A-Za-z0-9_-]+)(?:#([A-Za-z0-9_-]+))?(?:\\?.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TransferItGetResponse {
  readonly g?: unknown;
  readonly s?: number;
  readonly at?: string;
}

function deterministicSeq(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return 100_000 + (hash % 899_999_000);
}

function mapTransferError(code: number): MegaApiError {
  if (code === -14) {
    return new MegaApiError(code, "transfer.it transfer is password protected", false);
  }
  const offline =
    code === -2 || code === -7 || code === -8 || code === -9 || code === -11 || code === -16;
  return new MegaApiError(code, `transfer.it API error ${code}`, offline);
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
    throw mapTransferError(parsed);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("transfer.it API returned unexpected response");
  }
  const first = parsed[0];
  if (typeof first === "number") {
    throw mapTransferError(first);
  }
  if (first !== null && typeof first === "object") {
    const obj = first as Record<string, unknown>;
    if (typeof obj.e === "number" && obj.e < 0) {
      throw mapTransferError(obj.e);
    }
    return first as T;
  }
  throw new Error("transfer.it API returned unexpected entry");
}

function parseNodeUrl(
  url: string,
): { readonly transferId: string; readonly nodeId: string; readonly nodeKey?: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return {
    transferId: match[1],
    nodeId: match[2],
    nodeKey: match[3],
  };
}

function decodeFilename(
  ctx: HostContext,
  at: string | undefined,
  nodeKey: string | undefined,
  fallback: string,
): string {
  if (!at || !nodeKey) {
    return fallback;
  }
  try {
    const attrs = decryptAttributes(ctx, at, base64ToBytes(nodeKey));
    return attrs.n?.trim() || fallback;
  } catch {
    return fallback;
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "transferit",
    name: "Transfer.it",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const parsed = parseNodeUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    try {
      const res = await callTransferApi<TransferItGetResponse>(
        ctx,
        { a: "g", n: parsed.nodeId, pt: 1, g: 1, ssl: 1 },
        parsed.transferId,
      );
      const filename = decodeFilename(ctx, res.at, parsed.nodeKey, parsed.nodeId);
      return {
        state: "online",
        filename,
        sizeBytes: typeof res.s === "number" && Number.isFinite(res.s) ? res.s : undefined,
      };
    } catch (err) {
      if (err instanceof MegaApiError && err.offline) {
        return { state: "offline" };
      }
      throw err;
    }
  },

  async resolveDownload(ctx, url) {
    const parsed = parseNodeUrl(url);
    if (!parsed) {
      throw new Error("invalid transfer.it url");
    }
    const res = await callTransferApi<TransferItGetResponse>(
      ctx,
      { a: "g", n: parsed.nodeId, pt: 1, g: 1, ssl: 1 },
      parsed.transferId,
    );
    const downloadUrl = extractDownloadUrl(res.g);
    const filename = decodeFilename(ctx, res.at, parsed.nodeKey, parsed.nodeId);
    return {
      url: downloadUrl,
      filename,
    };
  },
});
