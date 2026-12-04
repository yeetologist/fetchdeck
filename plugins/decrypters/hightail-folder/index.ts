import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const LEGACY_PATTERN =
  "^https?://(?:www\\.)?(?:yousendit|hightail)\\.com(/download/[A-Za-z0-9\\-_]+)(?:[/?#].*)?$";
const SPACE_PATTERN =
  "^https?://spaces\\.hightail\\.com/(?:space|receive)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const LEGACY_RE = new RegExp(LEGACY_PATTERN, "i");
const SPACE_RE = new RegExp(SPACE_PATTERN, "i");

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeBase64Ascii(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i);
    const hasB = i + 1 < input.length;
    const hasC = i + 2 < input.length;
    const b = hasB ? input.charCodeAt(i + 1) : 0;
    const c = hasC ? input.charCodeAt(i + 2) : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triple >> 18) & 63];
    out += B64_CHARS[(triple >> 12) & 63];
    out += hasB ? B64_CHARS[(triple >> 6) & 63] : "=";
    out += hasC ? B64_CHARS[triple & 63] : "=";
  }
  return out;
}

interface SessionResponse {
  readonly sessionId?: string;
}

interface LinkResolveResponse {
  readonly spaceUrl?: string;
}

interface SpaceResponse {
  readonly id?: string;
  readonly errorMessage?: string;
}

interface HightailChild {
  readonly fileId?: string;
  readonly versionId?: string;
  readonly name?: string;
  readonly size?: number;
  readonly isDirectory?: boolean;
}

interface FilesResponse {
  readonly name?: string;
  readonly children?: readonly HightailChild[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "hightail-folder",
    name: "Hightail Space",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [LEGACY_PATTERN, SPACE_PATTERN],
  },

  canHandle(url: string): boolean {
    return LEGACY_RE.test(url) || SPACE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const legacyMatch = LEGACY_RE.exec(url);
    const spaceMatch = SPACE_RE.exec(url);
    if (!legacyMatch && !spaceMatch) {
      throw new Error("invalid hightail url");
    }

    const sessionResp = await ctx.http.fetch(
      "https://api.spaces.hightail.com/api/v1/auth/sessionInfo",
      { headers: { Accept: "application/json, text/plain, */*" } },
    );
    if (isChallenge(sessionResp)) {
      throw blockedError();
    }
    if (sessionResp.status < 200 || sessionResp.status >= 300) {
      throw new Error(`hightail session API returned HTTP ${sessionResp.status}`);
    }
    const sessionId = parseJsonObject<SessionResponse>(
      sessionResp.text,
      "hightail session",
    ).sessionId?.trim();
    if (!sessionId) {
      throw new Error("hightail sessionId missing");
    }
    const apiHeaders = {
      Accept: "application/json, text/plain, */*",
      Cookie: `sessionId=${sessionId}`,
    };

    let spaceId: string | undefined;
    if (legacyMatch) {
      const encoded = encodeBase64Ascii(legacyMatch[1]);
      const linkResp = await ctx.http.fetch(
        `https://api.spaces.hightail.com/api/v1/link/${encoded}`,
        { headers: apiHeaders },
      );
      if (isChallenge(linkResp)) {
        throw blockedError();
      }
      if (linkResp.status === 404 || linkResp.status === 410 || linkResp.status === 500) {
        throw new Error("hightail space not found");
      }
      if (linkResp.status < 200 || linkResp.status >= 300) {
        throw new Error(`hightail link API returned HTTP ${linkResp.status}`);
      }
      spaceId = parseJsonObject<LinkResolveResponse>(
        linkResp.text,
        "hightail link",
      ).spaceUrl?.trim();
    } else if (spaceMatch) {
      spaceId = spaceMatch[1];
    }
    if (!spaceId) {
      throw new Error("hightail space id not found");
    }

    const spaceResp = await ctx.http.fetch(
      `https://api.spaces.hightail.com/api/v1/spaces/url/${encodeURIComponent(spaceId)}?status=SEND`,
      { headers: apiHeaders },
    );
    if (isChallenge(spaceResp)) {
      throw blockedError();
    }
    if (spaceResp.status === 404 || spaceResp.status === 410) {
      throw new Error("hightail space not found");
    }
    if (spaceResp.status < 200 || spaceResp.status >= 300) {
      throw new Error(`hightail space API returned HTTP ${spaceResp.status}`);
    }
    const spaceData = parseJsonObject<SpaceResponse>(spaceResp.text, "hightail space");
    if (spaceData.errorMessage) {
      throw new Error("hightail space expired or not found");
    }
    const longSpaceId = spaceData.id?.trim();
    if (!longSpaceId) {
      throw new Error("hightail space internal id missing");
    }

    const filesResp = await ctx.http.fetch(
      `https://api.spaces.hightail.com/api/v1/files/${encodeURIComponent(longSpaceId)}?depth=1&limit=10000&offset=0&sort=custom`,
      { headers: apiHeaders },
    );
    if (isChallenge(filesResp)) {
      throw blockedError();
    }
    if (filesResp.status < 200 || filesResp.status >= 300) {
      throw new Error(`hightail files API returned HTTP ${filesResp.status}`);
    }
    const filesData = parseJsonObject<FilesResponse>(filesResp.text, "hightail files");
    const children = filesData.children ?? [];
    const links: DecryptedLink[] = [];
    for (const child of children) {
      if (child.isDirectory || !child.fileId || !child.versionId) {
        continue;
      }
      links.push({
        url: `https://download.spaces.hightail.com/api/v1/download/${encodeURIComponent(longSpaceId)}/${encodeURIComponent(child.fileId)}/${encodeURIComponent(child.versionId)}`,
        filename: child.name?.trim() || child.fileId,
        sizeBytes: typeof child.size === "number" && child.size >= 0 ? child.size : undefined,
      });
    }
    if (links.length === 0) {
      throw new Error("hightail space has no downloadable files");
    }
    return {
      packageName: filesData.name?.trim() || spaceId,
      links,
    };
  },
});
