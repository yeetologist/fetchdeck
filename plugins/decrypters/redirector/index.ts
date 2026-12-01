import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

// Census-ok short-link and redirector URL patterns.
const REDIRECTOR_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?baidu\\.com/link\\?url=[A-Za-z0-9\\-_]+",
  "^https?://(?:www\\.)?bit\\.ly/[\\w\\-_]+",
  "^https?://[\\w.]*share\\.google/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?google\\.com/share\\.google\\?q=[A-Za-z0-9]+",
  "^https?://(?:www\\.)?eepurl\\.com/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?cutt\\.ly/[\\w]+",
  "^https?://pin\\.it/[A-Za-z0-9]+",
  "^https?://api\\.pinterest\\.com/url_shortener/[A-Za-z0-9]+/redirect/?",
  "^https?://(?:www\\.)?mydealz\\.de/visit/threaddesc/\\d+/\\d+",
  "^https?://(?:www\\.)?db\\.tt/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?u\\.to/[A-Za-z0-9\\-]+",
  "^https?://(?:www\\.)?(?:rb\\.gy|rebrandly\\.com)/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?ift\\.tt/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?trib\\.al/[\\w]+",
  "^https?://video\\.nudevista\\.com/video/.+",
  "^https?://(?:www\\.)?pip\\.bz/[A-Za-z0-9\\-]+",
  "^https?://(?:www\\.)?lc\\.cx/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?t\\.ymlp\\d+\\.com/[a-z0-9]+/click\\.php",
  "^https?://(?:www\\.)?gg\\.gg/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?yhoo\\.it/[\\w]+",
  "^https?://(?:www\\.)?chilp\\.it/\\??\\w{6}",
  "^https?://(?:www\\.)?ab\\.co/[\\w]+",
  "^https?://(?:www\\.)?engt\\.co/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?a-s\\.re/[A-Za-z0-9]+",
  "^https?://(?:\\w+\\.)?afl\\.to/[A-Za-z0-9]{7}",
  "^https?://baffleswerv\\.cc/\\?bs=.*",
  "^https?://crop\\.dog/[A-Za-z0-9_]+",
  "^https?://[\\w.]*easyurl\\.net(?:/[A-Za-z0-9]+)?",
  "^https?://(?:www\\.)?ligman\\.me/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?lowlifeinc\\.us2\\.list-manage\\.com/track/click\\?u=[a-z0-9]+&id=[a-z0-9]+&e=[a-z0-9]+",
  "^https?://(?:www\\.)?maticulo\\.us/[\\w]+",
  "^https?://[\\w.]*pettyurl\\.com/[0-9a-z]+",
  "^https?://(?:www\\.)?prfrtv\\.co/links/[A-Za-z0-9]+/?",
  "^https?://(?:www\\.)?rapidsky\\.net/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?securely\\.link/[A-Za-z0-9]+",
  "^https?://sendurl\\.me/[A-Za-z0-9]+",
  "^https?://snd\\.sc/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?tma\\.cx/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?tmblr\\.co/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?tiny\\.cc/[0-9A-Za-z]+",
  "^https?://(?:www\\.)?vk\\.cc/[A-Za-z0-9]+",
  "^https?://(?:www\\.)?xh\\.video/(?:embed/[A-Za-z0-9]+|[A-Za-z]/[A-Za-z0-9]+)",
  "^https?://(?:\\w+\\.)?yourserie\\.com/l/\\w+",
  "^https?://go\\.microsoft\\.com/fwlink/?\\?linkid=\\d+",
];

const REDIRECTOR_REGEXES = REDIRECTOR_PATTERNS.map((pattern) => new RegExp(pattern, "i"));
const TINY_CC_RESERVED =
  /^https?:\/\/(?:www\.)?tiny\.cc\/(?:url|example|help|tools|qrcodes|api|contact|terms|domains|app)(?:$|[/?#])/i;

function matchesRedirector(url: string): boolean {
  if (TINY_CC_RESERVED.test(url)) {
    return false;
  }
  return REDIRECTOR_REGEXES.some((re) => re.test(url));
}

function headerValue(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function unwrapKnownWrapper(url: string): string {
  if (/^https?:\/\/bitly\.com\/a\/warning\?/i.test(url)) {
    const match = /[?&]url=([^&]+)/i.exec(url);
    if (match) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return url;
      }
    }
  }
  if (/^https?:\/\/(?:(?:www|m)\.)?vk\.(?:com|ru)\/(?:away\.php)?\?/i.test(url)) {
    const match = /[?&]to=([^&]+)/i.exec(url);
    if (match) {
      try {
        const decoded = decodeHtmlEntities(decodeURIComponent(match[1]));
        if (/^https?:\/\//i.test(decoded)) {
          return decoded;
        }
      } catch {
        return url;
      }
    }
  }
  return url;
}

function extractHtmlRedirect(baseUrl: string, html: string): string | null {
  const metaMatch =
    /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["']?\d+\s*;\s*url=([^"'>\s]+)["']?/i.exec(
      html,
    );
  if (metaMatch) {
    return resolveRelativeUrl(baseUrl, decodeHtmlEntities(metaMatch[1]));
  }
  const iframeMatch = /<iframe[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(html);
  if (iframeMatch) {
    return decodeHtmlEntities(iframeMatch[1]);
  }
  const jsMatch = /window\.location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(html);
  if (jsMatch) {
    return decodeHtmlEntities(jsMatch[1]);
  }
  return null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "redirector",
    name: "Generic Redirectors",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: REDIRECTOR_PATTERNS,
  },

  canHandle(url: string): boolean {
    return matchesRedirector(url);
  },

  async decryptLinks(ctx, url) {
    if (!matchesRedirector(url)) {
      throw new Error("invalid redirector url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("redirect target not found");
    }

    const location = headerValue(resp.headers, "location");
    let target: string | null = location
      ? resolveRelativeUrl(resp.finalUrl || url, location)
      : null;

    if (!target && resp.finalUrl && resp.finalUrl !== url && !matchesRedirector(resp.finalUrl)) {
      target = resp.finalUrl;
    }

    if (!target) {
      target = extractHtmlRedirect(resp.finalUrl || url, resp.text);
    }

    if (!target) {
      throw new Error("no redirect target found");
    }

    const unwrapped = unwrapKnownWrapper(target);
    return [unwrapped];
  },
});
