import { parseJsonObject } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:mtv\\.com|(?:\\w+\\.)?cc\\.com|nick\\.de|southparkstudios\\.com|southpark\\.de|comedycentral\\.tv|mtv\\.de)/.+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MGID_RE = /mgid:[A-Za-z]+:[A-Za-z0-9_-]+:[A-Za-z0-9.-]+:[A-Za-z0-9_-]+/g;

interface Feed {
  readonly feed?: {
    readonly title?: string;
    readonly items?: readonly { readonly group?: { readonly content?: string } }[];
  };
}

interface Mediagen {
  readonly package?: {
    readonly video?: {
      readonly item?: readonly {
        readonly rendition?: readonly { readonly method?: string; readonly src?: string }[];
      }[];
    };
  };
}

async function get(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url, { headers: { Accept: "application/json" } });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("video not found");
  }
  return resp;
}

/** Asks the mediagen service for HLS renditions as JSON. */
function mediagenJsonUrl(content: string): string {
  const [base, query = ""] = content.split("?", 2);
  const keep = query
    .split("&")
    .filter((p) => p && !/^(?:acceptMethods|tveprovider|format|device)=/.test(p));
  return `${base}?${[...keep, "acceptMethods=hls", "tveprovider=null", "format=json"].join("&")}`;
}

async function crawlMgid(
  ctx: HostContext,
  mgid: string,
  ref: string,
): Promise<{ title: string; links: DecryptedLink[] }> {
  const feedResp = await get(
    ctx,
    `https://media.mtvnservices.com/pmt/e1/access/index.html?uri=${encodeURIComponent(mgid)}&configtype=edge&ref=${encodeURIComponent(ref)}`,
  );
  const feed = parseJsonObject<Feed>(feedResp.text, "viacom feed").feed;
  const title = feed?.title || mgid;
  const items = feed?.items ?? [];
  const out: DecryptedLink[] = [];
  for (const [i, item] of items.entries()) {
    if (!item.group?.content) {
      continue;
    }
    const media = await get(ctx, mediagenJsonUrl(item.group.content));
    if (/esiblocked|error_country_block|not available for your country/i.test(media.text)) {
      throw new Error("geo-blocked: not available from your location");
    }
    const mg = parseJsonObject<Mediagen>(media.text, "viacom mediagen");
    const src = mg.package?.video?.item?.[0]?.rendition?.find((r) => r.method === "hls")?.src;
    if (!src) {
      continue;
    }
    const master = await get(ctx, src);
    const part = items.length > 1 ? `_pt_${String(i + 1).padStart(2, "0")}` : "";
    out.push({ url: bestHlsUrl(src, master.text), filename: `${title}${part}.mp4` });
  }
  return { title, links: out };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "viacom",
    name: "MTV, Comedy Central, South Park, Nick",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const page = await get(ctx, url);
    // The player config's `uri` names the episode; other mgids on the page are teasers.
    const configUri = /"config"\s*:\s*\{[^{}]*?"uri"\s*:\s*"(mgid:[^"]+)"/.exec(page.text)?.[1];
    const mgids = configUri ? [configUri] : [...new Set(page.text.match(MGID_RE) ?? [])];
    const links: DecryptedLink[] = [];
    let packageName: string | undefined;
    for (const mgid of mgids) {
      const crawled = await crawlMgid(ctx, mgid, url);
      packageName ??= crawled.title;
      links.push(...crawled.links);
    }
    if (links.length === 0) {
      throw new Error("viacom: no playable video on this page");
    }
    return { packageName, links };
  },
});
