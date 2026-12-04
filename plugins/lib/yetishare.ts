import {
  blockedError,
  type DecryptedLink,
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
  parseJsonObject,
  resolveRelativeUrl,
  type SiteEntry,
} from "./common.ts";

export interface YetiShareSite extends SiteEntry {
  readonly name?: string;
}

export const YETISHARE_SITES: readonly YetiShareSite[] = [
  { host: "1cloudfile.com" },
  { host: "1filesharing.com" },
  { host: "anonzip.com" },
  { host: "asdocs.net", aliases: ["asdfiles.com"] },
  { host: "bippupload.com" },
  { host: "bowfile.com" },
  { host: "cnubis.com" },
  { host: "dasan.co" },
  { host: "devdrive.cloud" },
  { host: "fhscript.com" },
  { host: "fileknot.io" },
  { host: "fileris.com" },
  { host: "filestank.com" },
  { host: "filezog.com" },
  { host: "fireload.com" },
  { host: "gfxfile.com" },
  { host: "iceyfile.com", aliases: ["iceyfile.net"] },
  { host: "imgporn.to" },
  { host: "iosddl.net" },
  { host: "iwara.zip" },
  { host: "koramaup.com" },
  { host: "loadedfiles.net", aliases: ["loadedfiles.st", "loadedfiles.org"] },
  {
    host: "mediafile.cc",
    aliases: ["mediafiles.cc", "mediafile.cloud", "mediafiles.club"],
  },
  { host: "megaup.net" },
  { host: "rapidshare.io" },
  { host: "rapidstone.com" },
  { host: "sbupload.com", aliases: ["usersdownload.com"] },
  { host: "shareplace.org", aliases: ["shareplace.com"] },
  { host: "sharing.wtf", aliases: ["dirrtyshar.es", "filesharing.io"] },
  { host: "sqzfile.com" },
  { host: "syncs.online" },
  { host: "truefile.cc" },
  { host: "ultimbox.org", aliases: ["ultimbox.com"] },
  { host: "way4share.com" },
  { host: "xenupload.com" },
];

export interface YetiSharePluginOptions {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly sites: readonly YetiShareSite[];
  readonly urlPatterns?: readonly string[];
}

export const EXCLUDED_SEGMENTS = new Set([
  "shared",
  "folder",
  "register",
  "login",
  "account",
  "upgrade",
  "faq",
  "terms",
  "error",
  "contact",
  "privacy",
  "report",
  "api",
  "video",
  "plugins",
  "themes",
  "cache",
  "assets",
  "js",
  "search",
  "index",
]);

const FILE_URL_GENERIC_RE =
  /^https?:\/\/(?:www\.)?([^/?#]+)\/([A-Za-z0-9]+)(?:\/([^/?#]+))?(?:[/?#].*)?$/i;
const FOLDER_URL_GENERIC_RE =
  /^https?:\/\/(?:www\.)?([^/?#]+)\/(shared|folder)\/([A-Za-z0-9_-]+)(?:\/([^/?#]+))?(?:[/?#].*)?$/i;

const MAX_PRE_DOWNLOAD_STEPS = 5;
const MAX_PAGES_PER_FOLDER = 100;
const MAX_SUBFOLDERS = 50;
const MAX_WAIT_SECONDS = 600;

interface FileDetailsResponse {
  readonly success?: boolean;
  readonly html?: string;
  readonly page_title?: string;
  readonly javascript?: string;
}

interface LoadFilesResponse {
  readonly html?: string;
  readonly page_title?: string;
  readonly javascript?: string;
}

interface ParsedFileUrl {
  readonly site: YetiShareSite;
  readonly baseUrl: string;
  readonly fileId: string;
  readonly urlFilename?: string;
}

interface ParsedFolderUrl {
  readonly site: YetiShareSite;
  readonly baseUrl: string;
  readonly kind: "shared" | "folder";
  readonly id: string;
  readonly slug?: string;
}

interface FolderTask {
  readonly pageType: "folder" | "nonaccountshared";
  readonly nodeId: string;
}

export function buildFileUrlPatterns(sites: readonly YetiShareSite[]): readonly string[] {
  return [
    `^https?://(?:www\\.)?(?:${hostAlternation(sites)})/([A-Za-z0-9]+)(?:/([^/?#]+))?(?:[/?#].*)?$`,
  ];
}

export function buildFolderUrlPatterns(sites: readonly YetiShareSite[]): readonly string[] {
  return [
    `^https?://(?:www\\.)?(?:${hostAlternation(sites)})/(shared|folder)/([A-Za-z0-9_-]+)(?:/([^/?#]+))?(?:[/?#].*)?$`,
  ];
}

function parseFileUrl(
  siteMap: ReadonlyMap<string, YetiShareSite>,
  url: string,
): ParsedFileUrl | null {
  const match = FILE_URL_GENERIC_RE.exec(url);
  if (!match) {
    return null;
  }
  const site = siteMap.get(match[1].toLowerCase());
  if (!site) {
    return null;
  }
  const fileId = match[2];
  if (EXCLUDED_SEGMENTS.has(fileId.toLowerCase())) {
    return null;
  }
  let urlFilename: string | undefined;
  if (match[3]) {
    try {
      urlFilename = decodeURIComponent(match[3]).trim() || undefined;
    } catch {
      urlFilename = match[3].trim() || undefined;
    }
  }
  return {
    site,
    baseUrl: `https://${site.host}`,
    fileId,
    urlFilename,
  };
}

function parseFolderUrl(
  siteMap: ReadonlyMap<string, YetiShareSite>,
  url: string,
): ParsedFolderUrl | null {
  const match = FOLDER_URL_GENERIC_RE.exec(url);
  if (!match) {
    return null;
  }
  const site = siteMap.get(match[1].toLowerCase());
  if (!site) {
    return null;
  }
  const kind = match[2].toLowerCase() === "folder" ? "folder" : "shared";
  let slug: string | undefined;
  if (match[4]) {
    try {
      slug = decodeURIComponent(match[4]).replace(/_/g, " ").trim() || undefined;
    } catch {
      slug = match[4].replace(/_/g, " ").trim() || undefined;
    }
  }
  return {
    site,
    baseUrl: `https://${site.host}`,
    kind,
    id: match[3],
    slug,
  };
}

function extractErrorParam(url: string): string | null {
  const match = /[?&]e=([^&#]+)/i.exec(url);
  if (!match) {
    return null;
  }
  try {
    return decodeURIComponent(match[1].replace(/\+/g, " "));
  } catch {
    return match[1];
  }
}

function isPremiumOnly(finalUrl: string, html: string): boolean {
  if (/\/(?:upgrade|register)(?:\.html)?(?:[?#]|$)/i.test(finalUrl)) {
    return true;
  }
  const errParam = extractErrorParam(finalUrl);
  if (errParam && /\b(?:premium|upgrade|register\s+for\s+a\s+premium)\b/i.test(errParam)) {
    return true;
  }
  return /(?:this file is only available (?:to|for) premium|only premium (?:users|members) can download|you must (?:be a )?register(?:ed)?(?: for a premium account)?|premium account (?:is )?required to download|error_you_must_register_for_a_premium_account|you are now required to login in order to download|you need to be a (?:member|registered user) to download|you must be a registered member)/i.test(
    html,
  );
}

function isPasswordProtected(finalUrl: string, html: string): boolean {
  if (/\/file_password(?:\.html)?(?:[?#]|$)/i.test(finalUrl)) {
    return true;
  }
  return (
    html.includes('id="folderPasswordForm"') ||
    /name=["']filePassword["']/i.test(html) ||
    /enter\s+(?:the\s+)?(?:file\s+)?password/i.test(html)
  );
}

function isOfflineMarkup(finalUrl: string, html: string): boolean {
  if (/\/error(?:\.html)?\?e=/i.test(finalUrl)) {
    return true;
  }
  return (
    /\b(?:File not found|File has been removed|File is not publicly available|Oops\s*-\s*Page Not Found)\b/i.test(
      html,
    ) || /Status\s*:\s*<\/span>\s*<span[^>]*>\s*(?:Deleted|Removed)\s*<\/span>/i.test(html)
  );
}

function parseInfoFilename(ctx: HostContext, html: string): string | undefined {
  const headingMatch = /Information about\s+"([^"]+)"/i.exec(html);
  if (headingMatch) {
    const cleaned = decodeHtmlEntities(headingMatch[1]).trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  const metaDesc = ctx.html.select(html, 'meta[name="description"]')[0]?.attrs.content;
  if (metaDesc) {
    const cleaned = metaDesc.replace(/^\s*Information about\s+/i, "").trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return undefined;
}

function parseInfoSize(html: string): number | undefined {
  const match = /Filesize\s*:\s*<\/span>\s*<span[^>]*>\s*([^<]+?)\s*<\/span>/i.exec(html);
  return match ? parseHumanSize(decodeHtmlEntities(match[1])) : undefined;
}

function isDirectDownloadUrl(url: string): boolean {
  return /[?&]download_token=/i.test(url);
}

export function extractDownloadUrl(
  baseUrl: string,
  html: string,
  internalId?: string,
): string | null {
  const openUrlMatch =
    /openUrl\(\s*['"]((?:https?:)?\/\/[^'"]*download_token=[^'"]+)['"]\s*\)/i.exec(html);
  const raw =
    openUrlMatch?.[1] ??
    /<source[^>]+src=['"]((?:https?:)?\/\/[^'"]*download_token=[^'"]+)['"]/i.exec(html)?.[1] ??
    /['"]((?:https?:)?\/\/[^'"]*download_token=[^'"]+)['"]/i.exec(html)?.[1] ??
    (internalId && html.includes(`triggerFileDownload(${internalId}`)
      ? `${baseUrl}/account/direct_download/${internalId}`
      : null);

  if (!raw) {
    return null;
  }
  return resolveRelativeUrl(baseUrl, decodeHtmlEntities(raw));
}

function extractWaitSeconds(html: string): number | null {
  const patterns = [
    /\$\(\s*['"]\.download-timer-seconds['"]\s*\)\.html\(\s*(\d+)\s*\)/i,
    /\bvar\s+seconds\s*=\s*(\d+)\s*;/i,
    /dlTimer\(\s*\{[^}]*?(?:"?seconds"?|"?cooldown"?)\s*:\s*(\d+)/i,
    /\bcountdown\s*[:=]\s*(\d+)/i,
  ];
  for (const re of patterns) {
    const match = re.exec(html);
    if (match) {
      const value = Number.parseInt(match[1], 10);
      if (Number.isFinite(value) && value > 0) {
        return Math.min(MAX_WAIT_SECONDS, Math.max(1, value));
      }
    }
  }
  return null;
}

function extractContinueLink(baseUrl: string, html: string): string | null {
  const patterns = [
    /dlTimer\(\s*\{[^}]*?"?link"?\s*:\s*['"]([^'"]+)['"]/i,
    /\$\(\s*['"]\.download-timer['"]\s*\)\.html\(\s*["']<a[^>]+href=['"]([^'"]+)['"]/i,
    /class=['"][^'"]*btn-free[^'"]*['"][^>]*href=['"]([^'"]+)['"]/i,
    /<a[^>]+href=['"]([^'"]*[?&]pt=[^'"]+)['"]/i,
    /['"]((?:https?:)?\/\/[^'"\s<>]*[?&]pt=[^'"\s<>]+|\/[^'"\s<>]*[?&]pt=[^'"\s<>]+)['"]/i,
  ];
  for (const re of patterns) {
    const match = re.exec(html);
    if (match?.[1]) {
      return resolveRelativeUrl(baseUrl, decodeHtmlEntities(match[1]));
    }
  }
  return null;
}

function extractRecaptchaSiteKey(ctx: HostContext, html: string): string | null {
  for (const el of ctx.html.select(html, "[data-sitekey]")) {
    const key = el.attrs["data-sitekey"]?.trim();
    if (key) {
      return key;
    }
  }
  const noscript = /recaptcha\/api\/noscript\?k=([^"'&\s<>]+)/i.exec(html);
  return noscript?.[1] ?? null;
}

interface ContinueForm {
  readonly action: string;
  readonly fields: Map<string, string>;
  readonly hasRecaptcha: boolean;
}

function findContinueForm(
  ctx: HostContext,
  pageUrl: string,
  html: string,
  continueLink: string | null,
): ContinueForm | null {
  const forms = ctx.html.select(html, "form");
  for (const form of forms) {
    const actionAttr = form.attrs.action?.trim() ?? "";
    const hasPt = /[?&]pt=/i.test(actionAttr);
    const hasSubmitted = /name=["']submitted["']/i.test(form.html);
    const hasRecaptcha =
      /g-recaptcha|data-sitekey|recaptcha\/api/i.test(form.html) ||
      ctx.html.select(form.html, "[data-sitekey]").length > 0;
    if (!hasPt && !hasSubmitted && !hasRecaptcha) {
      continue;
    }
    const action =
      resolveRelativeUrl(pageUrl, decodeHtmlEntities(actionAttr || continueLink || pageUrl)) ??
      pageUrl;
    const fields = collectFormFields(ctx, form.html);
    if (!fields.has("submitted")) {
      fields.set("submitted", "1");
    }
    if (!fields.has("d")) {
      fields.set("d", "1");
    }
    return { action, fields, hasRecaptcha };
  }
  return null;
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

function assertPageOk(resp: HttpResponse, label: string): void {
  if (isPremiumOnly(resp.finalUrl, resp.text)) {
    throw new Error("premium only");
  }
  if (isPasswordProtected(resp.finalUrl, resp.text)) {
    throw new Error("password protected");
  }
  if (resp.status === 404 || isOfflineMarkup(resp.finalUrl, resp.text)) {
    throw new Error("file not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`${label} returned HTTP ${resp.status}`);
  }
}

async function resolveClassicChain(
  ctx: HostContext,
  baseUrl: string,
  initialUrl: string,
  initialHtml: string,
  initialFilename: string | undefined,
): Promise<{ url: string; filename?: string; referer: string }> {
  let curUrl = initialUrl;
  let curHtml = initialHtml;
  let filename = initialFilename;

  for (let step = 0; step < MAX_PRE_DOWNLOAD_STEPS; step += 1) {
    if (!filename) {
      filename =
        parseInfoFilename(ctx, curHtml) ??
        ctx.html.select(curHtml, ".image-name-title")[0]?.text.trim();
    }

    const direct = extractDownloadUrl(baseUrl, curHtml);
    if (direct) {
      const waitSec = extractWaitSeconds(curHtml);
      if (waitSec !== null) {
        await ctx.wait(waitSec);
      }
      return { url: direct, filename, referer: `${baseUrl}/` };
    }

    const continueLink = extractContinueLink(curUrl, curHtml);
    const form = findContinueForm(ctx, curUrl, curHtml, continueLink);
    if (!form && !continueLink) {
      throw new Error("yetishare download link not found");
    }

    const waitSec = extractWaitSeconds(curHtml);
    if (waitSec !== null) {
      await ctx.wait(waitSec);
    }

    let nextResp: HttpResponse;
    if (form) {
      if (form.hasRecaptcha) {
        const siteKey = extractRecaptchaSiteKey(ctx, curHtml);
        if (!siteKey) {
          throw new Error("yetishare recaptcha site key not found");
        }
        const token = await ctx.captcha.solve({
          kind: "token",
          provider: "recaptcha",
          siteKey,
          pageUrl: curUrl,
        });
        form.fields.set("g-recaptcha-response", token);
      }
      nextResp = await fetchPage(ctx, form.action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: curUrl,
        },
        body: encodeFormBody(form.fields),
      });
    } else if (continueLink) {
      nextResp = await fetchPage(ctx, continueLink, {
        headers: { Referer: curUrl },
      });
    } else {
      break;
    }

    if (isDirectDownloadUrl(nextResp.finalUrl)) {
      return { url: nextResp.finalUrl, filename, referer: curUrl };
    }
    assertPageOk(nextResp, "yetishare download page");
    curUrl = nextResp.finalUrl;
    curHtml = nextResp.text;
  }

  throw new Error("yetishare download link not found");
}

function cleanFolderTitle(
  raw: string | undefined,
  siteName: string | undefined,
  stripGenericSiteSuffix: boolean,
): string | undefined {
  if (!raw) {
    return undefined;
  }
  let cleaned = raw.trim();
  if (siteName) {
    const escaped = siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned
      .replace(new RegExp(`\\s+Folder\\s*-\\s*${escaped}$`, "i"), "")
      .replace(new RegExp(`\\s*-\\s*${escaped}$`, "i"), "")
      .trim();
  } else if (stripGenericSiteSuffix) {
    cleaned = cleaned
      .replace(/\s+Folder\s*-\s*[^-]+$/i, "")
      .replace(/\s*-\s*[^-]+$/i, "")
      .trim();
  }
  if (cleaned.length === 0 || /^Shared Files\s*&\s*Folders\b/i.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

const FOLDER_CONCURRENCY = 4;

function discoverYetiPages(html: string, minPage: number): number[] {
  const re = /onclick=["']loadImages\('(?:folder|nonaccountshared)',\s*'?\d*'?\s*,\s*(\d+),/gi;
  const found = new Set<number>();
  let match = re.exec(html);
  while (match !== null) {
    const num = Number.parseInt(match[1], 10);
    if (num >= minPage && num <= MAX_PAGES_PER_FOLDER) {
      found.add(num);
    }
    match = re.exec(html);
  }
  return [...found].sort((a, b) => a - b);
}

export function createYetiShareHoster(options: YetiSharePluginOptions): HosterPlugin {
  const siteMap = buildSiteMap(options.sites);
  const urlPatterns = options.urlPatterns ?? buildFileUrlPatterns(options.sites);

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

      const resp = await fetchPage(ctx, `${parsed.baseUrl}/${parsed.fileId}~i`);
      if (
        resp.status === 404 ||
        !resp.finalUrl.includes("~i") ||
        isOfflineMarkup(resp.finalUrl, resp.text)
      ) {
        return { state: "offline" };
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`${options.id} info returned HTTP ${resp.status}`);
      }

      return {
        state: "online",
        filename: parseInfoFilename(ctx, resp.text) ?? parsed.urlFilename,
        sizeBytes: parseInfoSize(resp.text),
      };
    },

    async resolveDownload(ctx, url) {
      const parsed = parseFileUrl(siteMap, url);
      if (!parsed) {
        throw new Error(`invalid ${options.id} url`);
      }

      const pageUrl = `${parsed.baseUrl}/${parsed.fileId}`;
      const pageResp = await fetchPage(ctx, pageUrl);
      assertPageOk(pageResp, `${options.id} page`);

      const idMatch = /showFileInformation\(\s*(\d+)\s*\)/.exec(pageResp.text);
      if (idMatch) {
        const internalId = idMatch[1];
        const detailsResp = await fetchPage(ctx, `${parsed.baseUrl}/account/ajax/file_details`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "X-Requested-With": "XMLHttpRequest",
            Referer: pageResp.finalUrl,
          },
          body: `u=${internalId}&p=true`,
        });
        if (detailsResp.status < 200 || detailsResp.status >= 300) {
          throw new Error(`${options.id} file_details returned HTTP ${detailsResp.status}`);
        }

        const data = parseJsonObject<FileDetailsResponse>(
          detailsResp.text,
          `${options.id} file_details`,
        );
        if (typeof data.html !== "string" || data.html.length === 0) {
          throw new Error(`${options.id} file_details missing html`);
        }
        if (isPremiumOnly(detailsResp.finalUrl, data.html)) {
          throw new Error("premium only");
        }
        if (isPasswordProtected(detailsResp.finalUrl, data.html)) {
          throw new Error("password protected");
        }

        const waitSec =
          extractWaitSeconds(data.html) ??
          (typeof data.javascript === "string" ? extractWaitSeconds(data.javascript) : null);
        if (waitSec !== null) {
          await ctx.wait(waitSec);
        }

        const filename =
          (typeof data.page_title === "string" && data.page_title.trim().length > 0
            ? data.page_title.trim()
            : undefined) ??
          ctx.html.select(data.html, ".image-name-title")[0]?.text.trim() ??
          parsed.urlFilename;

        const downloadUrl = extractDownloadUrl(parsed.baseUrl, data.html, internalId);
        if (downloadUrl) {
          return {
            url: downloadUrl,
            filename,
            headers: { Referer: `${parsed.baseUrl}/` },
          };
        }

        const resolved = await resolveClassicChain(
          ctx,
          parsed.baseUrl,
          pageResp.finalUrl,
          data.html,
          filename,
        );
        return {
          url: resolved.url,
          filename: resolved.filename,
          headers: { Referer: resolved.referer },
        };
      }

      const resolved = await resolveClassicChain(
        ctx,
        parsed.baseUrl,
        pageResp.finalUrl,
        pageResp.text,
        parsed.urlFilename,
      );
      return {
        url: resolved.url,
        filename: resolved.filename,
        headers: { Referer: resolved.referer },
      };
    },
  });
}

export function createYetiShareDecrypter(options: YetiSharePluginOptions): DecrypterPlugin {
  const siteMap = buildSiteMap(options.sites);
  const urlPatterns = options.urlPatterns ?? buildFolderUrlPatterns(options.sites);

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

      const pageUrl = `${parsed.baseUrl}/${parsed.kind}/${parsed.id}`;
      const pageResp = await fetchPage(ctx, pageUrl);
      if (
        pageResp.status === 404 ||
        /\/account(?:\/login)?(?:[?#]|$)/i.test(pageResp.finalUrl) ||
        !pageResp.finalUrl.toLowerCase().includes(parsed.id.toLowerCase())
      ) {
        throw new Error("folder not found");
      }
      if (pageResp.status < 200 || pageResp.status >= 300) {
        throw new Error(`${options.id} returned HTTP ${pageResp.status}`);
      }

      const loadMatch = /loadImages\(\s*'(folder|nonaccountshared)'\s*,\s*'(\d*)'/.exec(
        pageResp.text,
      );
      let initialTask: FolderTask;
      if (loadMatch) {
        initialTask = {
          pageType: loadMatch[1] === "folder" ? "folder" : "nonaccountshared",
          nodeId: loadMatch[2],
        };
      } else if (parsed.kind === "shared") {
        initialTask = { pageType: "nonaccountshared", nodeId: "" };
      } else {
        throw new Error(`${options.id} missing node id`);
      }

      let packageName =
        cleanFolderTitle(
          ctx.html.select(pageResp.text, "title")[0]?.text,
          parsed.site.name,
          true,
        ) ?? parsed.slug;

      const queue: FolderTask[] = [initialTask];
      const visitedNodes = new Set<string>();
      const seenUrls = new Set<string>();
      const links: DecryptedLink[] = [];

      const fetchFolderPage = async (
        task: FolderTask,
        page: number,
      ): Promise<{ finalUrl: string; data: LoadFilesResponse }> => {
        const body =
          `pageType=${encodeURIComponent(task.pageType)}` +
          `&nodeId=${encodeURIComponent(task.nodeId)}` +
          "&perPage=100&filterOrderBy=" +
          "&additionalParams%5BsearchTerm%5D=" +
          "&additionalParams%5BfilterUploadedDateRange%5D=" +
          `&pageStart=${page}`;

        const ajaxResp = await fetchPage(ctx, `${parsed.baseUrl}/account/ajax/load_files`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "X-Requested-With": "XMLHttpRequest",
            Referer: pageResp.finalUrl,
          },
          body,
        });
        if (ajaxResp.status < 200 || ajaxResp.status >= 300) {
          throw new Error(`${options.id} load_files returned HTTP ${ajaxResp.status}`);
        }
        const data = parseJsonObject<LoadFilesResponse>(ajaxResp.text, `${options.id} load_files`);
        return { finalUrl: ajaxResp.finalUrl, data };
      };

      const ingestFolderHtml = (
        task: FolderTask,
        finalUrl: string,
        data: LoadFilesResponse,
      ): { empty: boolean; added: boolean; html: string } => {
        if (typeof data.html !== "string" || data.html.length === 0) {
          return { empty: true, added: false, html: "" };
        }
        if (isPasswordProtected(finalUrl, data.html)) {
          throw new Error("password protected");
        }
        if (!packageName) {
          packageName = cleanFolderTitle(data.page_title, parsed.site.name, false);
        }
        if (!packageName) {
          for (const crumb of ctx.html.select(data.html, "#folderBreadcrumbs a.btn-white")) {
            const cleaned = cleanFolderTitle(crumb.text, parsed.site.name, false);
            if (cleaned) {
              packageName = cleaned;
              break;
            }
          }
        }

        const prevCount = links.length;
        for (const el of ctx.html.select(data.html, "[dtfullurl]")) {
          const fileUrl = el.attrs.dtfullurl?.trim();
          if (!fileUrl || seenUrls.has(fileUrl)) {
            continue;
          }
          seenUrls.add(fileUrl);
          const filename = el.attrs.dtfilename?.trim() || el.attrs.dttitle?.trim() || undefined;
          const sizeRaw = el.attrs.dtsizeraw?.trim();
          const sizeBytes =
            sizeRaw && /^\d+$/.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : undefined;
          links.push({ url: fileUrl, filename, sizeBytes });
        }

        let foundSubfolder = false;
        for (const folderEl of ctx.html.select(data.html, ".folderIconLi[folderid]")) {
          const subId = folderEl.attrs.folderid?.trim();
          if (!subId || !/^\d+$/.test(subId)) {
            continue;
          }
          foundSubfolder = true;
          if (!packageName) {
            const subName = ctx.html.select(folderEl.html, ".filename")[0]?.text.trim();
            if (subName) {
              packageName = subName;
            }
          }
          queue.push({ pageType: task.pageType, nodeId: subId });
        }

        return {
          empty: false,
          added: links.length > prevCount || foundSubfolder,
          html: data.html,
        };
      };

      const processFolderTask = async (task: FolderTask): Promise<void> => {
        const first = await fetchFolderPage(task, 1);
        const firstRes = ingestFolderHtml(task, first.finalUrl, first.data);
        if (firstRes.empty || !firstRes.added) {
          return;
        }
        const fetchedPages = new Set<number>([1]);
        let nextBatch = discoverYetiPages(firstRes.html, 2);

        while (nextBatch.length > 0) {
          for (const p of nextBatch) {
            fetchedPages.add(p);
          }
          const pageResults = await mapConcurrent(nextBatch, FOLDER_CONCURRENCY, (page) =>
            fetchFolderPage(task, page),
          );
          const discoveredNext = new Set<number>();
          let stop = false;
          for (const pageRes of pageResults) {
            const ingested = ingestFolderHtml(task, pageRes.finalUrl, pageRes.data);
            if (ingested.empty || !ingested.added) {
              stop = true;
              break;
            }
            for (const p of discoverYetiPages(ingested.html, 2)) {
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
      };

      while (queue.length > 0 && visitedNodes.size < MAX_SUBFOLDERS) {
        const batch: FolderTask[] = [];
        while (
          queue.length > 0 &&
          batch.length < FOLDER_CONCURRENCY &&
          visitedNodes.size < MAX_SUBFOLDERS
        ) {
          const task = queue.shift();
          if (!task) {
            break;
          }
          const key = `${task.pageType}:${task.nodeId}`;
          if (visitedNodes.has(key)) {
            continue;
          }
          visitedNodes.add(key);
          batch.push(task);
        }
        if (batch.length === 0) {
          break;
        }
        await Promise.all(batch.map((task) => processFolderTask(task)));
      }

      if (links.length === 0) {
        throw new Error("no files found in folder");
      }

      return {
        packageName: packageName ?? parsed.id,
        links,
      };
    },
  });
}
