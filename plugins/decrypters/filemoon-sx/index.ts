import { buildSiteMap, escapeRegexHost } from "../../lib/common.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

/** Domains the video hoster answers on (the crawler only normalises the link). */
const SITES = [
  "filemoon.sx",
  "bysejikuar.com",
  "bysedikamoum.com",
  "byse.sx",
  "byseraguci.com",
  "bysezejataos.com",
  "filemoon.to",
  "filemoon.eu",
  "filemooon.link",
  "morgan0928-6v7c14vs.fun",
  "bf0skv.org",
  "ghajini-emtftw1o.lol",
  "f51rm.com",
  "bysekoze.com",
  "bysesayeveum.com",
  "bysesukior.com",
  "bysefujedu.com",
].map((host) => ({ host }));

const SITE_MAP = buildSiteMap(SITES);
/** Domains that only serve an error page; links are moved to the main domain. */
const DEAD_DOMAINS = new Set([
  "filemoon.eu",
  "morgan0928-6v7c14vs.fun",
  "bf0skv.org",
  "ghajini-emtftw1o.lol",
  "f51rm.com",
]);
const MAIN_DOMAIN = "filemoon.sx";
const URL_RE = /^(https?):\/\/(?:www\.)?([^/]+)(\/[a-z]{1,4}\/[a-z0-9]+(?:\/[^/]*)?)$/i;

function canonicalUrl(url: string): string | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const [, scheme, host, path] = match;
  const segment = path.split("/")[1];
  // Old style links use a four letter route instead of `/e/`; the hoster only knows the latter.
  const normalizedPath =
    segment === "d" || segment === "e" ? path : path.replace(`/${segment}/`, "/e/");
  const normalizedHost = DEAD_DOMAINS.has(host.toLowerCase()) ? MAIN_DOMAIN : host;
  return `${scheme}://${normalizedHost}${normalizedPath}`;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "filemoon-sx",
    name: "Filemoon",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      `^https?://(?:www\\.)?(?:${SITES.map((site) => escapeRegexHost(site.host)).join("|")})/[a-z]{1,4}/[a-z0-9]+`,
    ],
  },

  canHandle(url: string): boolean {
    const host = /^https?:\/\/(?:www\.)?([^/]+)/i.exec(url)?.[1];
    return host !== undefined && SITE_MAP.has(host.toLowerCase());
  },

  decryptLinks(_ctx, url) {
    const canonical = canonicalUrl(url);
    if (!canonical) {
      throw new Error("invalid filemoon url");
    }
    return [canonical];
  },
});
