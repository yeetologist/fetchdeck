import { extractLinks } from "../../lib/common.ts";
import { base64ToBytes, decodeUtf8 } from "../../lib/mega.ts";
import { type DecrypterResult, defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?hovatek\\.com/redirectcode\\.php\\?link=([A-Za-z0-9_/+=-]+)(?:&.*)?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?noriskdomain\\.com/go/\\?url=([A-Za-z0-9_/+=-]+)(?:&.*)?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?hbrowse\\.com/redirect/([A-Za-z0-9_/+=-]+)(?:[/?#].*)?$",
  "^https?://(?:www\\.)?bookgn\\.com/out/\\?([A-Za-z0-9_/+=-]+)(?:[/?#].*)?$",
  "^https?://(?:www\\.)?vip-files\\.net/download/\\?([A-Za-z0-9_/+=-]+)(?:[/?#].*)?$",
  "^https?://(?:www\\.)?psdkeys\\.com/download\\.php\\?url=([A-Za-z0-9_/+=-]+)(?:&.*)?(?:[/?#].*)?$",
  "^https?://(?:www\\.)?ctvout\\.buzz/\\?go=([A-Za-z0-9_/+=-]+)(?:&.*)?(?:[/?#].*)?$",
];
const URL_REGEXES = URL_PATTERNS.map((pattern) => new RegExp(pattern, "i"));
const PROTOCOL_RE = /^(?:https?|ftp):\/\//i;
const MAX_PASSES = 20;

function extractEncodedPayload(url: string): string | null {
  for (const re of URL_REGEXES) {
    const match = re.exec(url);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "generic-base64",
    name: "Generic Base64 Link Decoder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return URL_REGEXES.some((re) => re.test(url));
  },

  async decryptLinks(_ctx, url): Promise<DecrypterResult> {
    const payload = extractEncodedPayload(url);
    if (!payload) {
      throw new Error("unsupported base64 redirector url");
    }

    let current = safeDecodeUriComponent(payload).trim();
    for (let i = 0; i < MAX_PASSES; i += 1) {
      if (PROTOCOL_RE.test(current)) {
        break;
      }
      current = safeDecodeUriComponent(current).trim();
      if (PROTOCOL_RE.test(current)) {
        break;
      }
      try {
        const decoded = decodeUtf8(base64ToBytes(current)).trim();
        if (!decoded || decoded === current) {
          break;
        }
        current = decoded;
      } catch {
        break;
      }
    }

    const found = extractLinks(current);
    if (found.length === 0) {
      throw new Error("no valid target url inside base64 payload");
    }
    return found;
  },
});
