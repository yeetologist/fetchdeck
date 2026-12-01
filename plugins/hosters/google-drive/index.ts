import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const DOC_TYPE_RE =
  /^https?:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]+)/i;
const FILE_ID_RES: readonly RegExp[] = [
  /\/d\/([A-Za-z0-9_-]+)/,
  /[?&]id=([A-Za-z0-9_-]+)/,
  /\/get_player\?docid=([A-Za-z0-9_-]+)/,
];

const EXPORT_EXTENSIONS: Readonly<Record<string, string>> = {
  document: "docx",
  spreadsheets: "xlsx",
  presentation: "pptx",
};

interface QuickCheck {
  readonly fileName?: string;
  readonly sizeBytes?: number;
  readonly downloadUrl?: string;
  readonly scanResult?: string;
  readonly disposition?: string;
}

type FileInfo =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly fileName?: string;
      readonly sizeBytes?: number;
      readonly downloadUrl?: string;
      readonly disposition?: string;
    };

interface Target {
  readonly id: string;
  readonly docType?: string;
}

function parseTarget(url: string): Target | null {
  const docs = DOC_TYPE_RE.exec(url);
  if (docs) {
    return { id: docs[2], docType: docs[1].toLowerCase() };
  }
  if (!/^https?:\/\/(?:drive\.google\.com|drive\.usercontent\.google\.com)\//i.test(url)) {
    return null;
  }
  for (const pattern of FILE_ID_RES) {
    const id = pattern.exec(url)?.[1];
    if (id) {
      return { id };
    }
  }
  return null;
}

function lastJsonObject(text: string): QuickCheck | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed !== null && typeof parsed === "object" ? (parsed as QuickCheck) : null;
  } catch {
    return null;
  }
}

async function quickCheck(ctx: HostContext, id: string): Promise<FileInfo> {
  // POST with an empty body: the same endpoint the drive web viewer uses.
  const resp = await ctx.http.fetch(
    `https://drive.google.com/uc?id=${id}&authuser=0&export=download`,
    { method: "POST", headers: { "X-Drive-First-Party": "DriveViewer" }, body: "" },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status === 403) {
    throw new Error("google drive file is private or requires a google account");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`google drive returned HTTP ${resp.status}`);
  }
  const data = lastJsonObject(resp.text);
  if (!data) {
    throw new Error("google drive returned an unexpected response");
  }
  return {
    found: true,
    fileName:
      typeof data.fileName === "string" && data.fileName.length > 0 ? data.fileName : undefined,
    sizeBytes:
      typeof data.sizeBytes === "number" && Number.isFinite(data.sizeBytes) && data.sizeBytes > 0
        ? data.sizeBytes
        : undefined,
    downloadUrl:
      typeof data.downloadUrl === "string" && data.downloadUrl.length > 0
        ? data.downloadUrl
        : undefined,
    disposition: typeof data.disposition === "string" ? data.disposition : undefined,
  };
}

function exportUrl(target: Target): { url: string; filename: string } | null {
  if (!target.docType) {
    return null;
  }
  const ext = EXPORT_EXTENSIONS[target.docType];
  return {
    url: `https://docs.google.com/${target.docType}/d/${target.id}/export?format=${ext}`,
    filename: `${target.id}.${ext}`,
  };
}

function fileNameFor(target: Target, info: { fileName?: string }): string {
  if (target.docType) {
    const ext = EXPORT_EXTENSIONS[target.docType];
    const base = info.fileName ?? target.id;
    return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
  }
  return info.fileName ?? target.id;
}

export default defineHosterPlugin({
  manifest: {
    id: "google-drive",
    name: "Google Drive",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:drive|docs)\\.google\\.com/(?:file|document|spreadsheets|presentation)/d/[A-Za-z0-9_-]+",
      "^https?://drive\\.google\\.com/(?:leaf|open)\\?.*id=[A-Za-z0-9_-]+",
      "^https?://drive\\.google\\.com/(?:u/\\d+/)?uc\\?.*id=[A-Za-z0-9_-]+",
      "^https?://drive\\.usercontent\\.google\\.com/download\\?.*id=[A-Za-z0-9_-]+",
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return parseTarget(url) !== null;
  },

  async checkOnline(ctx, url) {
    const target = parseTarget(url);
    if (!target) {
      throw new Error("invalid google drive url");
    }
    const info = await quickCheck(ctx, target.id);
    if (!info.found) {
      return { state: "offline" };
    }
    // Google documents report a size of 0: the download size depends on the export format.
    return {
      state: "online",
      filename: fileNameFor(target, info),
      sizeBytes: target.docType ? undefined : info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const target = parseTarget(url);
    if (!target) {
      throw new Error("invalid google drive url");
    }
    const exported = exportUrl(target);
    if (exported) {
      return exported;
    }
    const info = await quickCheck(ctx, target.id);
    if (!info.found) {
      throw new Error("file not found");
    }
    if (info.disposition === "FILE_INFECTED_NOT_OWNER") {
      throw new Error("google blocked this file: infected and not owned by you");
    }
    if (info.disposition === "DOWNLOAD_RESTRICTED") {
      throw new Error("google restricted the download of this file");
    }
    // shortcut: no account support, so quota-limited files fail here where a signed-in account would work.
    return {
      url:
        info.downloadUrl ??
        `https://drive.usercontent.google.com/download?id=${target.id}&export=download&confirm=t`,
      filename: fileNameFor(target, info),
    };
  },
});
