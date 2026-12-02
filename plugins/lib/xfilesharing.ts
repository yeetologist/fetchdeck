import {
  blockedError,
  type DecrypterPlugin,
  defineDecrypterPlugin,
  defineHosterPlugin,
  type HostContext,
  type HosterPlugin,
  type HttpRequestOptions,
  type HttpResponse,
  isChallenge,
} from "../sdk/index.ts";
import {
  buildSiteMap,
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  hostAlternation,
  mapConcurrent,
  parseHumanSize,
  resolveRelativeUrl,
  type SiteEntry,
} from "./common.ts";

export interface XfsSite extends SiteEntry {
  readonly name?: string;
}

export interface XfsSiteOverride {
  readonly methodFree?: string;
}

/** Per-domain overrides for XFileSharingPro hosts that deviate from defaults. */
export const XFS_SITE_OVERRIDES: Readonly<Record<string, XfsSiteOverride>> = {};

/** 98 census-ok XFileSharingPro domains (with movedTo domains promoted and old hosts kept as aliases). */
export const XFS_SITES: readonly XfsSite[] = [
  { host: "10gb.download", aliases: ["10gb.vn"] },
  { host: "1vid.xyz" },
  { host: "abstream.to" },
  { host: "anafast.org" },
  { host: "apkadmin.com" },
  { host: "asfile.al" },
  { host: "beatexs.com" },
  { host: "bezsms.org" },
  { host: "brupload.net" },
  { host: "btafile.com" },
  { host: "cdnplus.org" },
  { host: "clicknplay.to" },
  {
    host: "clicknupload.click",
    aliases: [
      "clicknupload.link",
      "clicknupload.red",
      "clicknupload.to",
      "clicknupload.cc",
      "clicknupload.co",
      "clicknupload.org",
      "clicknupload.com",
      "clicknupload.me",
      "clicknupload.club",
      "clicknupload.online",
      "clicknupload.download",
      "clicknupload.vip",
      "clicknupload.site",
      "clicknupload.xyz",
      "clicknupload.one",
      "clicknupload.name",
      "clicknupload.space",
      "clickndownload.org",
      "clickndownload.space",
      "clickndownload.click",
      "clickndownload.link",
      "clickndownload.site",
      "clickndownload.online",
      "clicknupload.cfd",
      "clickndownload.cloud",
      "clickndownload.cfd",
    ],
  },
  { host: "cloubix.com" },
  { host: "cloud-share.in" },
  { host: "cloudghost.net", aliases: ["elephantafiles.com"] },
  { host: "cosmobox.org" },
  {
    host: "dailyuploads.net",
    aliases: ["dailyuploads.cc", "dailyuploads.im", "dailyuploads.io"],
  },
  { host: "daofile.com", aliases: ["dsht.link"] },
  { host: "datavaults.co" },
  { host: "ddownload.com", aliases: ["ddl.to"] },
  { host: "depic.me" },
  { host: "dl-file.com" },
  { host: "dosya.co" },
  { host: "downloadani.me" },
  { host: "downloadwella.com" },
  // shortcut: Cloudflare Turnstile on the free form is not solved, upgrade when the family handles .cf-turnstile
  { host: "downup.me", aliases: ["downup.space", "dwp.la"] },
  { host: "dupload.net", aliases: ["dupload.org", "dupload.com"] },
  { host: "easybytez.org" },
  { host: "elitefile.net", aliases: ["elfile.net"] },
  { host: "ex-load.com" },
  { host: "ezvn.net" },
  { host: "fappic.com" },
  { host: "fastbit.cc" },
  { host: "fastfile.cc" },
  { host: "fastream.to" },
  { host: "file-upload.org", aliases: ["file-up.org"] },
  { host: "file.al", aliases: ["1f.al"] },
  { host: "fileaxa.com" },
  { host: "fileblade.com" },
  { host: "filedot.sc", aliases: ["filedot.st", "filedot.to", "filedot.xyz", "filedot.top"] },
  { host: "filefox.cc" },
  { host: "fileq.net" },
  { host: "fileserve.com" },
  { host: "filespace.com", aliases: ["spaceforfiles.com"] },
  { host: "filespayouts.com", aliases: ["filespayout.com"] },
  { host: "fileupload.pw" },
  { host: "filextras.com" },
  { host: "filezz.cloud" },
  { host: "firefiles.org" },
  { host: "forafile.com" },
  { host: "fsvid.lol" },
  { host: "hd-vk.com" },
  { host: "hot4share.com" },
  { host: "hotlink.cc", aliases: ["redirect.codes"] },
  { host: "hxfile.co" },
  {
    host: "imagetwist.com",
    aliases: ["croea.com", "imageshimage.com", "imagexport.com", "imagenpic.com"],
  },
  { host: "imgnova.cc" },
  { host: "imgpv.com" },
  { host: "isra.cloud" },
  {
    host: "katfile.com",
    aliases: [
      "katfile.co",
      "katfile.biz",
      "katfile.space",
      "katfile.ws",
      "katfile.vip",
      "katfile.online",
      "katfile.cloud",
    ],
  },
  { host: "kenfiles.com", aliases: ["kfs.space"] },
  { host: "larhu.website", aliases: ["larhu.com"] },
  {
    host: "lulustream.com",
    aliases: [
      "luluvdo.com",
      "luluvid.com",
      "lulu.st",
      "tnmr.org",
      "lulu0.ovh",
      "luluvdoo.com",
      "cdn1.site",
      "lulust.com",
      "luluvido.com",
      "lplaygo.com",
    ],
  },
  {
    host: "mega4upload.net",
    aliases: ["mega4upload.com", "mega4up.org", "mega4up.com"],
  },
  { host: "megadb.net" },
  { host: "miravd.com", aliases: ["miravid.club"] },
  { host: "mp4plus.org" },
  { host: "mp4upload.com" },
  { host: "mwdy.cc", aliases: ["mwdy.org"] },
  { host: "myfiles.onl" },
  { host: "myqloud.org" },
  { host: "nowplay.to" },
  { host: "obligao.com" },
  { host: "okprime.site" },
  { host: "okstream.im" },
  { host: "phun.imagetwist.com" },
  { host: "pubg-file.si" },
  { host: "rapidcloud.cc" },
  { host: "rapidx.cloud" },
  { host: "rarlink.com" },
  { host: "safedock.io" },
  { host: "sakurafile.com" },
  { host: "send.now", aliases: ["send.cm", "tusfiles.com", "tusfiles.net"] },
  { host: "silkfile.com" },
  { host: "streamhg.com", aliases: ["hlsflex.com"] },
  { host: "streamruby.com" },
  {
    host: "streamwish.com",
    aliases: [
      "streamwish.to",
      "awish.pro",
      "embedwish.com",
      "wishembed.pro",
      "vidcloud.top",
      "gdplry.online",
      "jwplayerhls.com",
      "wishonly.site",
      "dwish.pro",
      "cloudwish.xyz",
      "playerwish.com",
      "rapidplayers.com",
      "swiftplayers.com",
      "ultpreplayer.com",
      "recordplay.biz",
      "hgplaycdn.com",
      "hailindihg.com",
      "auvexiug.com",
      "davioad.com",
      "habetar.com",
      "hglink.to",
      "kravaxxa.com",
      "zuvioeb.com",
      "tryzendm.com",
      "yuguaab.com",
      "xenolyzb.com",
      "guxhag.com",
      "guxhag.hg",
      "dumbalag.com",
      "haxloppd.com",
      "medixiru.com",
      "hgcloud.to",
      "hgplayer.sbs",
      "audinifer.com",
      "vibuxer.com",
      "hanerix.com",
      "masukestin.com",
      "playnixes.com",
      "hglamioz.com",
      "niramirus.com",
      "huntrexus.com",
    ],
  },
  { host: "subyshare.com" },
  { host: "takefile.link" },
  { host: "thefileslocker.net", aliases: ["thefileslocker.com"] },
  { host: "theuser.cloud" },
  { host: "tiny-files.com" },
  { host: "transfaze.com" },
  { host: "tstorage.info" },
  { host: "turbovid.me" },
  { host: "ubiqfile.com" },
  {
    host: "up-4ever.net",
    aliases: ["upload-4ever.com", "up-4ever.org", "up-4ever.com", "up-4.net"],
  },
  { host: "upload42.com" },
  { host: "uploadao.com" },
  { host: "uploadcloud.pro" },
  {
    host: "1uploadflix.net",
    aliases: ["uploadflix.cc", "uploadflix.com", "dl.uploadflix.cc", "dl.uploadflix.com"],
  },
  { host: "uploadhive.com" },
  { host: "uploadhub.pics", aliases: ["uploadhub.ws", "uploadhub.io"] },
  { host: "uploadrar.com", aliases: ["uploadrar.net", "cloud.getpczone.com"] },
  { host: "uploady.io", aliases: ["uploadydl.com", "uploady.to"] },
  { host: "upzur.com" },
  {
    host: "uqload.vc",
    aliases: [
      "uqload.is",
      "uqload.bz",
      "uqload.cx",
      "uqload.net",
      "uqload.ws",
      "uqload.to",
      "uqload.io",
      "uqload.co",
      "uqload.com",
      "uqload.cc",
    ],
  },
  { host: "usersdrive.com" },
  { host: "veev.to", aliases: ["doods.to"] },
  { host: "vidnest.live", aliases: ["vidnest.io"] },
  { host: "vidoba.org", aliases: ["vidroba.com", "vidoba.net"] },
  { host: "vids.plus" },
  {
    host: "vidspeed.space",
    aliases: ["vidspeed.org", "vidspeeds.com", "vidspeed.net", "vidspeeds.org"],
  },
  { host: "vidzy.org" },
  { host: "vipr.im" },
  { host: "vtube.network", aliases: ["vtube.to", "vtbe.to"] },
  { host: "wetafiles.com" },
  { host: "wipfiles.net" },
  { host: "world-files.com" },
  { host: "xfilesharing.com" },
  { host: "ximagesharing.com" },
  { host: "xubster.com" },
];

export interface XfsPluginOptions {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly sites: readonly XfsSite[];
  readonly overrides?: Readonly<Record<string, XfsSiteOverride>>;
  readonly urlPatterns?: readonly string[];
}

const MAX_STEPS = 5;
const MAX_WAIT_SECONDS = 600;
const MAX_FOLDER_PAGES = 50;

const FILE_URL_RE =
  /^https?:\/\/(?:www\.)?([^/?#]+)\/(?:embed-|e\/|d\/)?([a-z0-9]{12})(?:\.html|\/([^/?#]+))?(?:([?#].*))?$/;
const FOLDER_URL_RE =
  /^https?:\/\/(?:www\.)?([^/?#]+)\/(users\/[^/?#]+(?:\/[^/?#]+)*|folder\/[^/?#]+(?:\/[^/?#]+)?)(?:[?#].*)?$/i;

interface ParsedFileUrl {
  readonly site: XfsSite;
  readonly baseUrl: string;
  readonly fuid: string;
  readonly urlFilename?: string;
}

interface ParsedFolderUrl {
  readonly site: XfsSite;
  readonly baseUrl: string;
  readonly path: string;
  readonly slug?: string;
}

export function buildXfsFileUrlPatterns(sites: readonly XfsSite[]): readonly string[] {
  return [
    `^https?://(?:www\\.)?(?:${hostAlternation(sites)})/(?:embed-|e/|d/)?[a-z0-9]{12}(?:\\.html|/[^/?#]+)?(?:[?#].*)?$`,
  ];
}

export function buildXfsFolderUrlPatterns(sites: readonly XfsSite[]): readonly string[] {
  return [
    `^https?://(?:www\\.)?(?:${hostAlternation(sites)})/(?:users/[^/?#]+(?:/[^/?#]+)*|folder/[^/?#]+(?:/[^/?#]+)?)(?:[?#].*)?$`,
  ];
}

function parseFileUrl(siteMap: ReadonlyMap<string, XfsSite>, url: string): ParsedFileUrl | null {
  const match = FILE_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const queryOrHash = match[4] ?? "";
  if (/[?&]op=/i.test(queryOrHash)) {
    return null;
  }
  const site = siteMap.get(match[1].toLowerCase());
  if (!site) {
    return null;
  }
  let urlFilename: string | undefined;
  if (match[3]) {
    const raw = match[3].replace(/\.html$/i, "");
    try {
      urlFilename = decodeURIComponent(raw).trim() || undefined;
    } catch {
      urlFilename = raw.trim() || undefined;
    }
  }
  return {
    site,
    baseUrl: `https://${site.host}`,
    fuid: match[2],
    urlFilename,
  };
}

function parseFolderUrl(
  siteMap: ReadonlyMap<string, XfsSite>,
  url: string,
): ParsedFolderUrl | null {
  const match = FOLDER_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const site = siteMap.get(match[1].toLowerCase());
  if (!site) {
    return null;
  }
  const path = `/${match[2]}`;
  const segments = match[2].split("/").filter((s) => s.length > 0);
  let slug: string | undefined;
  if (segments[0]?.toLowerCase() === "users" && segments.length >= 4) {
    slug = segments[segments.length - 1];
  } else if (segments[0]?.toLowerCase() === "folder" && segments.length >= 3) {
    slug = segments[segments.length - 1];
  }
  if (slug) {
    try {
      slug = decodeURIComponent(slug).replace(/[_+]/g, " ").trim() || undefined;
    } catch {
      slug = slug.replace(/[_+]/g, " ").trim() || undefined;
    }
  }
  return {
    site,
    baseUrl: `https://${site.host}`,
    path,
    slug,
  };
}

async function fetchPage(
  ctx: HostContext,
  url: string,
  options?: HttpRequestOptions,
): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url, options);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

function isOfflineMarkup(finalUrl: string, html: string): boolean {
  if (/\/404(?:\.html)?(?:[?#]|$)/i.test(finalUrl)) {
    return true;
  }
  return /(?:file not found|image not found|video not found|file was removed|file was deleted|no such file|file has been deleted|(?:file|image) you were looking for could not be found|arquivo n[ãa]o encontrado|reason for deletion)/i.test(
    html,
  );
}

function isPremiumOnly(html: string): boolean {
  return /(?:only available for premium|upgrade your account|available (?:to|for)[^<]*premium users only|premium account is required|this file can only be downloaded by premium)/i.test(
    html,
  );
}

function isDownloadLimit(html: string): boolean {
  return /(?:you have to wait\s+\d|reached the download[- ]limit|you have reached the download[- ]limit|download limit reached)/i.test(
    html,
  );
}

function cleanPageTitle(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const cleaned = decodeHtmlEntities(raw)
    .replace(/^\s*Download\s+/i, "")
    .replace(/\s*[-|]\s*[^-|]+$/, "")
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

function extractFilename(ctx: HostContext, html: string, fallback?: string): string | undefined {
  const fnameInput = ctx.html.select(html, 'input[name="fname"]')[0]?.attrs.value?.trim();
  if (fnameInput) {
    return decodeHtmlEntities(fnameInput);
  }
  for (const selector of ["h2", "h1"]) {
    const heading = ctx.html.select(html, selector)[0]?.text.trim();
    if (heading && heading.length > 0 && !/^(?:download|free download|error)$/i.test(heading)) {
      return heading.replace(/^Download\s+/i, "").trim() || undefined;
    }
  }
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  if (ogTitle) {
    const cleaned = cleanPageTitle(ogTitle);
    if (cleaned) {
      return cleaned;
    }
  }
  const title = cleanPageTitle(ctx.html.select(html, "title")[0]?.text);
  return title ?? fallback;
}

function extractSize(html: string): number | undefined {
  const parenMatch = /\(([0-9]+(?:[.,][0-9]+)?\s*(?:t|g|m|k)?i?b)\)/i.exec(html);
  if (parenMatch) {
    const size = parseHumanSize(parenMatch[1]);
    if (size !== undefined) {
      return size;
    }
  }
  const labelMatch =
    /(?:file\s*)?size\s*:\s*(?:<[^>]+>\s*)*([0-9]+(?:[.,][0-9]+)?\s*(?:t|g|m|k)?i?b)/i.exec(html);
  if (labelMatch) {
    return parseHumanSize(labelMatch[1]);
  }
  return undefined;
}

/**
 * Decode XFileSharingPro's CSS-positioned digit CAPTCHA:
 * `<span style="position:absolute;padding-left:Npx;...">&#DD;</span>`
 * sorted by `padding-left` ascending and HTML-entity decoded (ADR-028).
 */
export function decodeCodeCaptcha(html: string): string | null {
  const re =
    /<span[^>]+style=["'][^"']*position\s*:\s*absolute[^"']*padding-left\s*:\s*(\d+)px[^"']*["'][^>]*>([^<]+)<\/span>/gi;
  const digits: Array<{ left: number; value: string }> = [];
  let match = re.exec(html);
  while (match !== null) {
    const left = Number.parseInt(match[1], 10);
    const decoded = decodeHtmlEntities(match[2]).trim();
    if (Number.isFinite(left) && decoded.length > 0) {
      digits.push({ left, value: decoded });
    }
    match = re.exec(html);
  }
  if (digits.length === 0) {
    return null;
  }
  digits.sort((a, b) => a.left - b.left);
  return digits.map((d) => d.value).join("");
}

function extractCountdownSeconds(ctx: HostContext, html: string): number | null {
  const selectors = [
    "#countdown .seconds",
    "#countdown_str .seconds",
    "#countdown span",
    "#countdown_str",
    "#countdown",
  ];
  for (const selector of selectors) {
    const text = ctx.html.select(html, selector)[0]?.text.trim();
    if (text) {
      const numMatch = /\b(\d+)\b/.exec(text);
      if (numMatch) {
        const value = Number.parseInt(numMatch[1], 10);
        if (Number.isFinite(value) && value > 0) {
          return Math.min(MAX_WAIT_SECONDS, Math.max(1, value));
        }
      }
    }
  }
  const jsMatch = /\b(?:var\s+)?countdown\s*=\s*(\d+)/i.exec(html);
  if (jsMatch) {
    const value = Number.parseInt(jsMatch[1], 10);
    if (Number.isFinite(value) && value > 0) {
      return Math.min(MAX_WAIT_SECONDS, Math.max(1, value));
    }
  }
  return null;
}

function getHeaderCaseInsensitive(
  headers: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

function isHtmlContentType(headers: Readonly<Record<string, string>>): boolean {
  const ct = getHeaderCaseInsensitive(headers, "content-type");
  if (!ct) {
    return true;
  }
  return /\b(?:text\/html|application\/xhtml)/i.test(ct);
}

function extractDirectDownloadUrl(
  ctx: HostContext,
  resp: HttpResponse,
  requestedUrl: string,
): string | null {
  const location = getHeaderCaseInsensitive(resp.headers, "location")?.trim();
  if (location && !isHtmlContentType(resp.headers)) {
    const resolved = resolveRelativeUrl(resp.finalUrl, location);
    if (resolved) {
      return resolved;
    }
  }
  if (!isHtmlContentType(resp.headers) && resp.finalUrl !== requestedUrl) {
    return resp.finalUrl;
  }

  for (const selector of [
    "#direct_link a[href]",
    "a#direct_link[href]",
    "a.download-btn[href]",
    ".download-btn a[href]",
    "a.btn-dow[href]",
    'a[title^="Download file" i][href]',
  ]) {
    const href = ctx.html.select(resp.text, selector)[0]?.attrs.href?.trim();
    if (href && !href.startsWith("#") && !/^javascript:/i.test(href)) {
      const resolved = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(href));
      if (resolved) {
        return resolved;
      }
    }
  }

  for (const anchor of ctx.html.select(resp.text, "a[href]")) {
    const text = anchor.text.trim();
    if (/click here to download/i.test(text)) {
      const href = anchor.attrs.href?.trim();
      if (href && !href.startsWith("#") && !/^javascript:/i.test(href)) {
        const resolved = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(href));
        if (resolved) {
          return resolved;
        }
      }
    }
  }

  const sourceSrc = ctx.html.select(resp.text, "source[src]")[0]?.attrs.src?.trim();
  if (sourceSrc) {
    const resolved = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(sourceSrc));
    if (resolved) {
      return resolved;
    }
  }

  const playerMatch = /\bfile\s*:\s*["']([^"']+\.(?:mp4|m3u8|mkv|webm)(?:\?[^"']*)?)["']/i.exec(
    resp.text,
  );
  if (playerMatch?.[1]) {
    const resolved = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(playerMatch[1]));
    if (resolved) {
      return resolved;
    }
  }

  return null;
}

interface XfsForm {
  readonly op: "download1" | "download2";
  readonly action: string;
  readonly html: string;
  readonly fields: Map<string, string>;
}

function findDownloadForm(ctx: HostContext, pageUrl: string, html: string): XfsForm | null {
  for (const form of ctx.html.select(html, "form")) {
    const fields = collectFormFields(ctx, form.html);
    const op = fields.get("op")?.trim().toLowerCase();
    if (op !== "download1" && op !== "download2") {
      continue;
    }
    const actionAttr = form.attrs.action?.trim() ?? "";
    const action =
      (actionAttr ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr)) : null) ?? pageUrl;
    return { op, action, html: form.html, fields };
  }
  return null;
}

function extractTokenCaptcha(
  ctx: HostContext,
  html: string,
): { provider: "recaptcha" | "hcaptcha"; siteKey: string } | null {
  for (const el of ctx.html.select(html, ".g-recaptcha[data-sitekey]")) {
    const siteKey = el.attrs["data-sitekey"]?.trim();
    if (siteKey) {
      return { provider: "recaptcha", siteKey };
    }
  }
  for (const el of ctx.html.select(html, ".h-captcha[data-sitekey]")) {
    const siteKey = el.attrs["data-sitekey"]?.trim();
    if (siteKey) {
      return { provider: "hcaptcha", siteKey };
    }
  }
  return null;
}

function assertPageOk(resp: HttpResponse, label: string): void {
  if (resp.status === 404 || isOfflineMarkup(resp.finalUrl, resp.text)) {
    throw new Error("file not found");
  }
  if (isPremiumOnly(resp.text)) {
    throw new Error("premium only");
  }
  if (isDownloadLimit(resp.text)) {
    throw new Error("download limit: retry later");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`${label} returned HTTP ${resp.status}`);
  }
}

export function createXfsHoster(options: XfsPluginOptions): HosterPlugin {
  const siteMap = buildSiteMap(options.sites);
  const overrides = options.overrides ?? XFS_SITE_OVERRIDES;
  const urlPatterns = options.urlPatterns ?? buildXfsFileUrlPatterns(options.sites);

  return defineHosterPlugin({
    manifest: {
      id: options.id,
      name: options.name,
      version: options.version,
      kind: "hoster",
      urlPatterns,
    },

    canHandle(url: string): boolean {
      return parseFileUrl(siteMap, url) !== null;
    },

    async checkOnline(ctx, url) {
      const parsed = parseFileUrl(siteMap, url);
      if (!parsed) {
        throw new Error(`invalid ${options.id} url`);
      }

      const resp = await fetchPage(ctx, `${parsed.baseUrl}/${parsed.fuid}`);
      if (resp.status === 404 || isOfflineMarkup(resp.finalUrl, resp.text)) {
        return { state: "offline" };
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`${options.id} returned HTTP ${resp.status}`);
      }

      return {
        state: "online",
        filename: extractFilename(ctx, resp.text, parsed.urlFilename),
        sizeBytes: extractSize(resp.text),
      };
    },

    async resolveDownload(ctx, url) {
      const parsed = parseFileUrl(siteMap, url);
      if (!parsed) {
        throw new Error(`invalid ${options.id} url`);
      }

      const siteOverride = overrides[parsed.site.host.toLowerCase()];
      let reqUrl = `${parsed.baseUrl}/${parsed.fuid}`;
      let curResp = await fetchPage(ctx, reqUrl);
      let filename = extractFilename(ctx, curResp.text, parsed.urlFilename);

      for (let step = 0; step < MAX_STEPS; step += 1) {
        const direct = extractDirectDownloadUrl(ctx, curResp, reqUrl);
        if (direct) {
          return {
            url: direct,
            filename,
            headers: { Referer: curResp.finalUrl },
          };
        }

        assertPageOk(curResp, options.id);

        if (!filename) {
          filename = extractFilename(ctx, curResp.text, parsed.urlFilename);
        }

        const form = findDownloadForm(ctx, curResp.finalUrl, curResp.text);
        if (!form) {
          if (ctx.html.select(curResp.text, 'input[name="password"]').length > 0) {
            throw new Error("password protected");
          }
          throw new Error(`${options.id} download link not found`);
        }

        if (ctx.html.select(form.html, 'input[name="password"]').length > 0) {
          throw new Error("password protected");
        }

        if (form.op === "download1") {
          const buttonVal =
            ctx.html.select(form.html, 'button[name="method_free"]')[0]?.attrs.value?.trim() ??
            ctx.html.select(form.html, 'button[name="method_free"]')[0]?.text.trim();
          const existing = form.fields.get("method_free")?.trim();
          form.fields.set(
            "method_free",
            existing || buttonVal || siteOverride?.methodFree || "Free Download",
          );
          form.fields.delete("method_premium");
          form.fields.delete("mega_premium");
        }

        const waitSeconds = extractCountdownSeconds(ctx, curResp.text);
        if (waitSeconds !== null) {
          await ctx.wait(waitSeconds);
        }

        const codeCaptcha = decodeCodeCaptcha(form.html) ?? decodeCodeCaptcha(curResp.text);
        if (codeCaptcha !== null) {
          form.fields.set("code", codeCaptcha);
        }

        const tokenCaptcha =
          extractTokenCaptcha(ctx, form.html) ?? extractTokenCaptcha(ctx, curResp.text);
        if (tokenCaptcha) {
          const token = await ctx.captcha.solve({
            kind: "token",
            provider: tokenCaptcha.provider,
            siteKey: tokenCaptcha.siteKey,
            pageUrl: curResp.finalUrl,
          });
          if (tokenCaptcha.provider === "hcaptcha") {
            form.fields.set("h-captcha-response", token);
            form.fields.set("g-recaptcha-response", token);
          } else {
            form.fields.set("g-recaptcha-response", token);
          }
        }

        const referer = curResp.finalUrl;
        reqUrl = form.action;
        curResp = await fetchPage(ctx, form.action, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: referer,
          },
          body: encodeFormBody(form.fields),
        });
      }

      const finalDirect = extractDirectDownloadUrl(ctx, curResp, reqUrl);
      if (finalDirect) {
        return {
          url: finalDirect,
          filename,
          headers: { Referer: curResp.finalUrl },
        };
      }
      throw new Error(`${options.id} download link not found`);
    },
  });
}

function buildFolderPageUrl(basePageUrl: string, page: number): string {
  if (page <= 1) {
    return basePageUrl;
  }
  const stripped = basePageUrl.replace(/([?&])page=\d+&?/i, "$1").replace(/[?&]$/, "");
  const sep = stripped.includes("?") ? "&" : "?";
  return `${stripped}${sep}page=${page}`;
}

const FOLDER_PAGE_CONCURRENCY = 4;

function discoverFolderPages(ctx: HostContext, html: string, minPage: number): number[] {
  const found = new Set<number>();
  for (const anchor of ctx.html.select(html, "a[href]")) {
    const href = anchor.attrs.href?.trim();
    if (!href) {
      continue;
    }
    const match = /[?&]page=(\d+)(?:[&#]|$)/i.exec(href);
    if (!match) {
      continue;
    }
    const num = Number.parseInt(match[1], 10);
    if (num >= minPage && num <= MAX_FOLDER_PAGES) {
      found.add(num);
    }
  }
  return [...found].sort((a, b) => a - b);
}

function collectFolderPageLinks(
  ctx: HostContext,
  siteMap: ReadonlyMap<string, XfsSite>,
  expectedHost: string,
  resp: HttpResponse,
  seenUrls: Set<string>,
  links: string[],
): number {
  let added = 0;
  for (const anchor of ctx.html.select(resp.text, "a[href]")) {
    const href = anchor.attrs.href?.trim();
    if (!href) {
      continue;
    }
    const resolved = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(href));
    if (!resolved) {
      continue;
    }
    const file = parseFileUrl(siteMap, resolved);
    if (!file || file.site.host !== expectedHost) {
      continue;
    }
    const canonical = `${file.baseUrl}/${file.fuid}`;
    if (!seenUrls.has(canonical)) {
      seenUrls.add(canonical);
      links.push(canonical);
      added += 1;
    }
  }
  return added;
}

export function createXfsDecrypter(options: XfsPluginOptions): DecrypterPlugin {
  const siteMap = buildSiteMap(options.sites);
  const urlPatterns = options.urlPatterns ?? buildXfsFolderUrlPatterns(options.sites);

  return defineDecrypterPlugin({
    manifest: {
      id: options.id,
      name: options.name,
      version: options.version,
      kind: "decrypter",
      urlPatterns,
    },

    canHandle(url: string): boolean {
      return parseFolderUrl(siteMap, url) !== null;
    },

    async decryptLinks(ctx, url) {
      const parsed = parseFolderUrl(siteMap, url);
      if (!parsed) {
        throw new Error(`invalid ${options.id} url`);
      }

      const baseFolderUrl = `${parsed.baseUrl}${parsed.path}`;
      const seenUrls = new Set<string>();
      const links: string[] = [];
      let packageName = parsed.slug;

      const firstResp = await fetchPage(ctx, buildFolderPageUrl(baseFolderUrl, 1));
      if (firstResp.status === 404 || isOfflineMarkup(firstResp.finalUrl, firstResp.text)) {
        throw new Error("folder not found");
      }
      if (firstResp.status < 200 || firstResp.status >= 300) {
        throw new Error(`${options.id} returned HTTP ${firstResp.status}`);
      }

      const title =
        ctx.html.select(firstResp.text, "h2")[0]?.text.trim() ||
        ctx.html.select(firstResp.text, "h1")[0]?.text.trim() ||
        cleanPageTitle(ctx.html.select(firstResp.text, "title")[0]?.text);
      if (title) {
        packageName = title;
      }
      collectFolderPageLinks(ctx, siteMap, parsed.site.host, firstResp, seenUrls, links);

      const fetchedPages = new Set<number>([1]);
      let nextBatch = discoverFolderPages(ctx, firstResp.text, 2);

      while (nextBatch.length > 0) {
        for (const p of nextBatch) {
          fetchedPages.add(p);
        }
        const responses = await mapConcurrent(nextBatch, FOLDER_PAGE_CONCURRENCY, (page) =>
          fetchPage(ctx, buildFolderPageUrl(baseFolderUrl, page)),
        );
        const discoveredNext = new Set<number>();
        let stop = false;
        for (const resp of responses) {
          if (resp.status === 404 || isOfflineMarkup(resp.finalUrl, resp.text)) {
            stop = true;
            break;
          }
          if (resp.status < 200 || resp.status >= 300) {
            throw new Error(`${options.id} returned HTTP ${resp.status}`);
          }
          const added = collectFolderPageLinks(
            ctx,
            siteMap,
            parsed.site.host,
            resp,
            seenUrls,
            links,
          );
          if (added === 0) {
            stop = true;
            break;
          }
          for (const p of discoverFolderPages(ctx, resp.text, 2)) {
            if (!fetchedPages.has(p)) {
              discoveredNext.add(p);
            }
          }
        }
        if (stop) {
          break;
        }
        nextBatch = [...discoveredNext].sort((a, b) => a - b);
      }

      return { packageName, links };
    },
  });
}
