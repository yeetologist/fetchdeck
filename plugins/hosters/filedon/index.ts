import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?filedon\\.co/(?:view|embed)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://filedon.co";

interface FileRecord {
  readonly name?: string;
  readonly size?: number;
  readonly status?: string;
}

interface SharingMeta {
  readonly is_expired?: boolean;
  readonly limit_reached?: boolean;
  readonly allow_download?: boolean;
}

interface Props {
  readonly files?: FileRecord;
  readonly sharing?: { readonly files?: FileRecord };
  readonly sharing_meta?: SharingMeta;
  readonly flash?: { readonly download_url?: string; readonly error?: string };
  readonly errors?: Readonly<Record<string, string>>;
}

interface InertiaPage {
  readonly component?: string;
  readonly props?: Props;
}

interface Description {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function readPage(html: string, fid: string): Description {
  const raw = /data-page="([^"]+)"/i.exec(html)?.[1];
  if (!raw) {
    throw new Error("filedon.co page data missing");
  }
  const page = parseJsonObject<InertiaPage>(decodeHtmlEntities(raw), "filedon.co page");
  const component = (page.component ?? "").toLowerCase();
  if (component === "public/maintenance") {
    throw new Error("filedon.co is in maintenance");
  }
  if (component !== "public/view") {
    throw new Error(`filedon.co file unavailable (${component || "unknown page"})`);
  }
  const props = page.props ?? {};
  const meta = props.sharing_meta ?? {};
  if (meta.is_expired === true || meta.limit_reached === true) {
    throw new Error("filedon.co link expired or download limit reached");
  }
  const file = props.sharing?.files ?? props.files;
  if (!file) {
    throw new Error("filedon.co file metadata missing");
  }
  if (file.status !== undefined && file.status.toLowerCase() !== "active") {
    throw new Error("filedon.co file is not active");
  }
  return {
    filename: file.name?.trim() || fid,
    sizeBytes: typeof file.size === "number" && file.size > 0 ? file.size : undefined,
  };
}

function readFlash(html: string): { downloadUrl?: string; error?: string } {
  const raw = /data-page="([^"]+)"/i.exec(html)?.[1];
  if (!raw) {
    return {};
  }
  const page = parseJsonObject<InertiaPage>(decodeHtmlEntities(raw), "filedon.co page");
  const props = page.props ?? {};
  const message = props.flash?.error ?? Object.values(props.errors ?? {})[0];
  return { downloadUrl: props.flash?.download_url, error: message };
}

function csrfToken(html: string): string {
  const token =
    /<meta name="csrf-token" content="([^"]+)"/i.exec(html)?.[1] ??
    /name="csrf-token"[^>]*content="([^"]+)"/i.exec(html)?.[1];
  if (!token) {
    throw new Error("filedon.co CSRF token missing");
  }
  return decodeHtmlEntities(token);
}

function isFileState(resp: { status: number; text: string }): boolean {
  return resp.status === 404 || resp.status === 410;
}

export default defineHosterPlugin({
  manifest: {
    id: "filedon",
    name: "Filedon",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fid = match[1];
    const viewUrl = `${BASE}/view/${fid}`;
    const resp = await ctx.http.fetch(viewUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isFileState(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filedon.co returned HTTP ${resp.status}`);
    }
    const meta = readPage(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid filedon.co url");
    }
    const fid = match[1];
    const viewUrl = `${BASE}/view/${fid}`;
    const resp = await ctx.http.fetch(viewUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isFileState(resp)) {
      throw new Error("file not found on filedon.co");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filedon.co returned HTTP ${resp.status}`);
    }
    if (/public\/view-password/i.test(resp.text)) {
      throw new Error("filedon.co links with passwords are not supported");
    }
    const meta = readPage(resp.text, fid);
    if (/&quot;allow_download&quot;:false/i.test(resp.text)) {
      throw new Error("filedon.co uploader has disabled downloads");
    }

    const posted = await ctx.http.fetch(`${BASE}/download/${fid}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/html, application/xhtml+xml",
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRF-TOKEN": csrfToken(resp.text),
        Origin: BASE,
        Referer: viewUrl,
      },
      body: "{}",
    });
    if (isChallenge(posted)) {
      throw blockedError();
    }
    if (posted.status === 429) {
      throw new Error("filedon.co is rate limiting downloads");
    }
    if (posted.status === 419) {
      throw new Error("filedon.co CSRF token mismatch");
    }

    const after = readFlash(posted.text).downloadUrl ? posted : await ctx.http.fetch(viewUrl);
    if (isChallenge(after)) {
      throw blockedError();
    }
    const flash = readFlash(after.text);
    if (!flash.downloadUrl) {
      throw new Error(flash.error ?? "filedon.co download link not found");
    }
    return {
      url: flash.downloadUrl,
      filename: meta.filename,
      headers: { Referer: viewUrl },
    };
  },
});
