import { blockedError, type ContentCipher, type HostContext, isChallenge } from "../sdk/index.ts";

const MEGA_API_URL = "https://g.api.mega.co.nz/cs";
const ZERO_IV_B64 = "AAAAAAAAAAAAAAAAAAAAAA==";
const MAX_EAGAIN_RETRIES = 3;

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_ALPHABET.length; i += 1) {
  B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i;
}
B64_LOOKUP["-".charCodeAt(0)] = 62;
B64_LOOKUP["_".charCodeAt(0)] = 63;

export function base64ToBytes(input: string): Uint8Array {
  const clean = input.replace(/[\s=]+/g, "");
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outPos = 0;
  let bits = 0;
  let bitCount = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    const val = code < 128 ? B64_LOOKUP[code] : -1;
    if (val < 0) {
      throw new Error("mega: invalid base64 character");
    }
    bits = (bits << 6) | val;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      out[outPos] = (bits >> bitCount) & 0xff;
      outPos += 1;
    }
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHABET[(triple >> 18) & 0x3f];
    out += B64_ALPHABET[(triple >> 12) & 0x3f];
    out += has1 ? B64_ALPHABET[(triple >> 6) & 0x3f] : "=";
    out += has2 ? B64_ALPHABET[triple & 0x3f] : "=";
  }
  return out;
}

export function decodeUtf8(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const cp = ((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const cp = ((b0 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i + 1] & 0x3f) << 12) |
        ((bytes[i + 2] & 0x3f) << 6) |
        (bytes[i + 3] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 4;
    } else {
      out += "\ufffd";
      i += 1;
    }
  }
  return out;
}

export function deriveFileCipher(nodeKeyBytes: Uint8Array): {
  readonly aesKey: Uint8Array;
  readonly iv: Uint8Array;
  readonly cipher: ContentCipher;
} {
  if (nodeKeyBytes.length !== 32) {
    throw new Error("mega: file key must be 32 bytes");
  }
  const aesKey = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    aesKey[i] = nodeKeyBytes[i] ^ nodeKeyBytes[i + 16];
  }
  const iv = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    iv[i] = nodeKeyBytes[16 + i];
  }
  return {
    aesKey,
    iv,
    cipher: {
      alg: "aes-128-ctr",
      key: bytesToBase64(aesKey),
      iv: bytesToBase64(iv),
    },
  };
}

export function unwrapNodeKey(
  ctx: HostContext,
  encryptedKeyB64Url: string,
  folderKeyBytes: Uint8Array,
): Uint8Array {
  if (folderKeyBytes.length !== 16) {
    throw new Error("mega: folder key must be 16 bytes");
  }
  const encBytes = base64ToBytes(encryptedKeyB64Url);
  if (encBytes.length === 0 || encBytes.length % 16 !== 0) {
    throw new Error("mega: invalid encrypted node key length");
  }
  const decryptedB64 = ctx.crypto.aesDecrypt({
    mode: "ecb",
    key: bytesToBase64(folderKeyBytes),
    data: bytesToBase64(encBytes),
  });
  return base64ToBytes(decryptedB64);
}

export function decryptAttributes(
  ctx: HostContext,
  encryptedAttrB64Url: string,
  nodeKeyBytes: Uint8Array,
): { readonly n?: string } {
  let aesKey: Uint8Array;
  if (nodeKeyBytes.length === 16) {
    aesKey = nodeKeyBytes;
  } else if (nodeKeyBytes.length === 32) {
    aesKey = deriveFileCipher(nodeKeyBytes).aesKey;
  } else {
    throw new Error("mega: invalid node key length");
  }

  const raw = base64ToBytes(encryptedAttrB64Url);
  const rem = raw.length % 16;
  const padded = rem === 0 ? raw : new Uint8Array(raw.length + (16 - rem));
  if (rem !== 0) {
    padded.set(raw);
  }
  const plainB64 = ctx.crypto.aesDecrypt({
    mode: "cbc",
    key: bytesToBase64(aesKey),
    iv: ZERO_IV_B64,
    data: bytesToBase64(padded),
  });
  const text = decodeUtf8(base64ToBytes(plainB64)).replace(/\0+$/g, "");
  if (!text.startsWith("MEGA")) {
    throw new Error("mega: invalid decryption key");
  }
  const jsonText = text.slice(4);
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as { readonly n?: string };
    }
  } catch {
    // Handled below.
  }
  throw new Error("mega: invalid attribute JSON");
}

export class MegaApiError extends Error {
  readonly code: number;
  readonly offline: boolean;

  constructor(code: number, message: string, offline: boolean) {
    super(message);
    this.code = code;
    this.offline = offline;
  }
}

function mapApiError(code: number): MegaApiError {
  switch (code) {
    case -2:
      return new MegaApiError(code, "mega: invalid link or arguments", true);
    case -3:
      return new MegaApiError(code, "mega: temporary server error, retry later", false);
    case -4:
      return new MegaApiError(code, "mega: rate limited, retry later", false);
    case -6:
      return new MegaApiError(code, "mega: too many requests for this resource", false);
    case -7:
      return new MegaApiError(code, "mega: resource out of range", true);
    case -8:
      return new MegaApiError(code, "mega: resource expired", true);
    case -9:
      return new MegaApiError(code, "mega: file or folder not found", true);
    case -11:
      return new MegaApiError(code, "mega: access denied", true);
    case -16:
      return new MegaApiError(code, "mega: resource blocked or removed", true);
    case -17:
      return new MegaApiError(code, "mega: transfer quota exceeded", false);
    case -18:
      return new MegaApiError(code, "mega: resource temporarily unavailable", false);
    default:
      return new MegaApiError(code, `mega: API error ${code}`, false);
  }
}

function deterministicSeq(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return 100_000 + (hash % 899_999_000);
}

export async function megaApiCall<T>(
  ctx: HostContext,
  command: Readonly<Record<string, unknown>>,
  folderHandle?: string,
): Promise<T> {
  const payload = JSON.stringify([command]);
  const baseSeq = deterministicSeq(`${folderHandle ?? ""}:${payload}`);

  for (let attempt = 0; attempt <= MAX_EAGAIN_RETRIES; attempt += 1) {
    const seq = baseSeq + attempt;
    const url = folderHandle
      ? `${MEGA_API_URL}?id=${seq}&n=${encodeURIComponent(folderHandle)}`
      : `${MEGA_API_URL}?id=${seq}`;
    const resp = await ctx.http.fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`mega API returned HTTP ${resp.status}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(resp.text);
    } catch {
      throw new Error("mega API returned invalid JSON");
    }

    if (typeof parsed === "number") {
      if (parsed === -3 && attempt < MAX_EAGAIN_RETRIES) {
        continue;
      }
      throw mapApiError(parsed);
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error("mega API returned unexpected response");
    }

    const first = parsed[0];
    if (typeof first === "number") {
      if (first === -3 && attempt < MAX_EAGAIN_RETRIES) {
        continue;
      }
      throw mapApiError(first);
    }

    if (first !== null && typeof first === "object") {
      const obj = first as Record<string, unknown>;
      if (typeof obj.e === "number" && obj.e < 0) {
        if (obj.e === -3 && attempt < MAX_EAGAIN_RETRIES) {
          continue;
        }
        throw mapApiError(obj.e);
      }
      return first as T;
    }

    throw new Error("mega API returned unexpected entry");
  }

  throw mapApiError(-3);
}

interface RawFolderNode {
  readonly h?: string;
  readonly p?: string;
  readonly t?: number;
  readonly a?: string;
  readonly k?: string;
  readonly s?: number;
}

interface FolderListResponse {
  readonly f?: readonly RawFolderNode[];
}

export interface DecryptedFolderNode {
  readonly handle: string;
  readonly parent: string;
  readonly kind: "file" | "folder";
  readonly name: string;
  readonly sizeBytes?: number;
  readonly keyBytes: Uint8Array;
}

export async function fetchFolderNodes(
  ctx: HostContext,
  folderHandle: string,
  folderKeyB64Url: string,
): Promise<DecryptedFolderNode[]> {
  const folderKeyBytes = base64ToBytes(folderKeyB64Url);
  if (folderKeyBytes.length !== 16) {
    throw new Error("mega: folder key must be 16 bytes");
  }

  const res = await megaApiCall<FolderListResponse>(
    ctx,
    { a: "f", c: 1, r: 1, ca: 1 },
    folderHandle,
  );
  if (!Array.isArray(res.f)) {
    throw new Error("mega: folder listing missing node array");
  }

  const nodes: DecryptedFolderNode[] = [];
  for (const raw of res.f) {
    if (
      typeof raw.h !== "string" ||
      typeof raw.t !== "number" ||
      (raw.t !== 0 && raw.t !== 1) ||
      typeof raw.k !== "string" ||
      typeof raw.a !== "string"
    ) {
      continue;
    }
    const colon = raw.k.lastIndexOf(":");
    const encKey = colon >= 0 ? raw.k.slice(colon + 1) : raw.k;
    if (!encKey) {
      continue;
    }
    const keyBytes = unwrapNodeKey(ctx, encKey, folderKeyBytes);
    const attrs = decryptAttributes(ctx, raw.a, keyBytes);
    const name = typeof attrs.n === "string" && attrs.n.length > 0 ? attrs.n : raw.h;
    nodes.push({
      handle: raw.h,
      parent: typeof raw.p === "string" ? raw.p : "",
      kind: raw.t === 0 ? "file" : "folder",
      name,
      sizeBytes: raw.t === 0 && typeof raw.s === "number" ? raw.s : undefined,
      keyBytes,
    });
  }
  return nodes;
}

export function extractDownloadUrl(g: unknown): string {
  if (typeof g === "string" && g.length > 0) {
    return g;
  }
  if (Array.isArray(g) && g.length === 1 && typeof g[0] === "string" && g[0].length > 0) {
    return g[0];
  }
  throw new Error("mega: download URL missing or unsupported split response");
}
