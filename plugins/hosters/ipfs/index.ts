import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const CID = "(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})";
const HTTP_PATTERN = `^https?://(cloudflare-ipfs\\.com|ipfs\\.io|ipfs\\.video|gateway\\.ipfs\\.io)/ipfs/(${CID})(/[^?#]*)?(?:\\?([^#]*))?(?:#.*)?(?:[/?#].*)?$`;
const SCHEME_PATTERN = `^ipfs://(${CID})(/[^?#]*)?(?:\\?([^#]*))?(?:#.*)?$`;
const HTTP_RE = new RegExp(HTTP_PATTERN, "i");
const SCHEME_RE = new RegExp(SCHEME_PATTERN, "i");

interface ParsedIpfs {
  readonly gatewayUrl: string;
  readonly filename: string;
}

function parseQueryFilename(query: string | undefined): string | undefined {
  if (!query) {
    return undefined;
  }
  const match = /(?:^|&)filename=([^&]+)/i.exec(query);
  if (!match) {
    return undefined;
  }
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded.length > 0 ? decoded : undefined;
  } catch {
    return match[1];
  }
}

function parseIpfsUrl(url: string): ParsedIpfs | null {
  const httpMatch = HTTP_RE.exec(url);
  if (httpMatch) {
    let host = httpMatch[1].toLowerCase();
    if (host === "ipfs.video") {
      host = "ipfs.io";
    }
    const cid = httpMatch[2];
    const subPath = httpMatch[3] ?? "";
    const query = httpMatch[4];
    const queryName = parseQueryFilename(query);
    const pathName =
      subPath.length > 1 ? decodeURIComponent(subPath.slice(subPath.lastIndexOf("/") + 1)) : "";
    const filename = queryName || pathName || cid;
    const gatewayUrl = `https://${host}/ipfs/${cid}${subPath}`;
    return { gatewayUrl, filename };
  }

  const schemeMatch = SCHEME_RE.exec(url);
  if (schemeMatch) {
    const cid = schemeMatch[1];
    const subPath = schemeMatch[2] ?? "";
    const query = schemeMatch[3];
    const queryName = parseQueryFilename(query);
    const pathName =
      subPath.length > 1 ? decodeURIComponent(subPath.slice(subPath.lastIndexOf("/") + 1)) : "";
    const filename = queryName || pathName || cid;
    const gatewayUrl = `https://ipfs.io/ipfs/${cid}${subPath}`;
    return { gatewayUrl, filename };
  }

  return null;
}

export default defineHosterPlugin({
  manifest: {
    id: "ipfs",
    name: "IPFS Gateway",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [HTTP_PATTERN, SCHEME_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseIpfsUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseIpfsUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(parsed.gatewayUrl, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`ipfs gateway returned HTTP ${resp.status}`);
    }
    const len = resp.headers["content-length"];
    const sizeBytes = len ? Number.parseInt(len, 10) : undefined;
    return {
      state: "online",
      filename: parsed.filename,
      sizeBytes: sizeBytes && Number.isFinite(sizeBytes) ? sizeBytes : undefined,
    };
  },

  async resolveDownload(_ctx, url) {
    const parsed = parseIpfsUrl(url);
    if (!parsed) {
      throw new Error("invalid ipfs url");
    }
    return {
      url: parsed.gatewayUrl,
      filename: parsed.filename,
    };
  },
});
