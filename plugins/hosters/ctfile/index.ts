import { parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS =
  "(?:ctfile\\.com|ctdisk\\.com|400gb\\.com|pipipan\\.com|t00y\\.com|bego\\.cc|72k\\.us|tc5\\.us|545c\\.com|sn9\\.us|089u\\.com|u062\\.com|474b\\.com|590m\\.com|n802\\.com)";
const URL_PATTERN = `^https?://(?:[A-Za-z0-9]+\\.)?${HOSTS}/(?:f/(\\d+)-(\\d+)(?:-([a-f0-9]+))?|fs/(\\d+)-(\\d+)|file/(\\d+)-(\\d+)|f/tempdir-([A-Za-z0-9_-]+))(?:/?(?:[?#].*)?)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const WEBAPI_BASE = "https://webapi.ctfile.com";
const MAX_WAIT_SECS = 600;

interface CtFileInfo {
  readonly code?: number;
  readonly message?: string;
  readonly file_name?: string;
  readonly file_size?: string;
  readonly userid?: number | string;
  readonly file_id?: number | string;
  readonly file_chk?: string;
  readonly wait_seconds?: number;
  readonly start_time?: number;
  readonly verifycode?: string;
}

interface CtGetFileResponse {
  readonly code?: number;
  readonly message?: string;
  readonly file?: CtFileInfo;
}

interface CtDownloadResponse {
  readonly code?: number;
  readonly message?: string;
  readonly downurl?: string;
  readonly file_name?: string;
}

interface ParsedUrl {
  readonly host: string;
  readonly userId?: string;
  readonly fileId?: string;
  readonly fileHash?: string;
  readonly tempDirId?: string;
  readonly passcode: string;
}

function parseCtUrl(url: string): ParsedUrl | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const hostMatch = /^https?:\/\/([^/?#]+)/i.exec(url);
  const host = hostMatch ? hostMatch[1] : "ctfile.com";
  const passMatch = /[?&]p=([^&#]+)/i.exec(url);
  let passcode = "";
  if (passMatch) {
    try {
      passcode = decodeURIComponent(passMatch[1]);
    } catch {
      passcode = passMatch[1];
    }
  }
  return {
    host,
    userId: match[1] ?? match[4] ?? match[6],
    fileId: match[2] ?? match[5] ?? match[7],
    fileHash: match[3],
    tempDirId: match[8],
    passcode,
  };
}

async function fetchFileMeta(
  ctx: HostContext,
  url: string,
  parsed: ParsedUrl,
): Promise<{ found: false } | { found: true; file: CtFileInfo }> {
  const params: string[] = [];
  if (parsed.tempDirId) {
    params.push("path=f");
    params.push(`f=${encodeURIComponent(parsed.tempDirId)}`);
    params.push("token=false");
  } else if (parsed.userId && parsed.fileId) {
    if (parsed.fileHash) {
      params.push("path=f");
      params.push(
        `f=${encodeURIComponent(`${parsed.userId}-${parsed.fileId}-${parsed.fileHash}`)}`,
      );
    } else {
      params.push(`f=${encodeURIComponent(`${parsed.userId}-${parsed.fileId}`)}`);
    }
    params.push("ref=");
  } else {
    return { found: false };
  }
  params.push(`passcode=${encodeURIComponent(parsed.passcode)}`);

  const resp = await ctx.http.fetch(`${WEBAPI_BASE}/getfile.php?${params.join("&")}`, {
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      Origin: `https://${parsed.host}`,
      Referer: url,
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ctfile api returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<CtGetFileResponse>(resp.text, "ctfile getfile");
  const code = data.code ?? 0;
  if (code === 401 || code === 423) {
    throw new Error("ctfile file is password protected");
  }
  if (code === 403 || code === 404 || code === 503 || code === 504) {
    return { found: false };
  }
  if (code !== 200 || !data.file) {
    throw new Error(data.message ? `ctfile: ${data.message}` : `ctfile error ${code}`);
  }
  return { found: true, file: data.file };
}

export default defineHosterPlugin({
  manifest: {
    id: "ctfile",
    name: "CTFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const parsed = parseCtUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const result = await fetchFileMeta(ctx, url, parsed);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.file.file_name?.trim() || parsed.fileId || parsed.tempDirId,
      sizeBytes: parseHumanSize(result.file.file_size),
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseCtUrl(url);
    if (!parsed) {
      throw new Error("invalid ctfile url");
    }
    const result = await fetchFileMeta(ctx, url, parsed);
    if (!result.found) {
      throw new Error("file not found on ctfile");
    }

    const file = result.file;
    const uid = file.userid !== undefined ? String(file.userid) : parsed.userId;
    const fid = file.file_id !== undefined ? String(file.file_id) : parsed.fileId;
    const fileChk = file.file_chk;
    if (!uid || !fid || !fileChk) {
      throw new Error("ctfile metadata missing download parameters");
    }

    const waitSecs = typeof file.wait_seconds === "number" ? file.wait_seconds : 0;
    if (waitSecs > MAX_WAIT_SECS) {
      throw new Error("download limit: retry later");
    }
    if (waitSecs > 0) {
      await ctx.wait(waitSecs);
    }

    const startTime = typeof file.start_time === "number" ? String(file.start_time) : "0";
    const verifyCode = typeof file.verifycode === "string" ? file.verifycode : "";
    const query =
      `uid=${encodeURIComponent(uid)}` +
      `&fid=${encodeURIComponent(fid)}` +
      "&folder_id=0&share_id=" +
      `&file_chk=${encodeURIComponent(fileChk)}` +
      `&start_time=${encodeURIComponent(startTime)}` +
      `&wait_seconds=${encodeURIComponent(String(waitSecs))}` +
      `&mb=0&app=0&acheck=1&verifycode=${encodeURIComponent(verifyCode)}`;

    const dlResp = await ctx.http.fetch(`${WEBAPI_BASE}/get_file_url.php?${query}`, {
      headers: {
        Accept: "application/json, text/javascript, */*; q=0.01",
        Origin: `https://${parsed.host}`,
        Referer: url,
      },
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`ctfile get_file_url returned HTTP ${dlResp.status}`);
    }

    const data = parseJsonObject<CtDownloadResponse>(dlResp.text, "ctfile get_file_url");
    if (data.message) {
      if (data.message.toLowerCase() === "require for verifycode") {
        throw new Error("ctfile rate limited: retry later");
      }
      throw new Error(`ctfile: ${data.message}`);
    }
    if (typeof data.downurl !== "string" || !/^https?:\/\//i.test(data.downurl)) {
      throw new Error("ctfile download requires an account");
    }
    return {
      url: data.downurl,
      filename: data.file_name?.trim() || file.file_name?.trim() || fid,
      headers: { Referer: url },
    };
  },
});
