import { parseJsonObject } from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://((?:\\w+\\.)?(?:pcloud\\.com|pcloud\\.link|pc\\.cd))/publink/show\\?code=([A-Za-z0-9]+)&fileid=(\\d+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const API_RESULT_OK = 0;
const API_RESULT_LOGIN_FAILED = 2000;
const API_RESULT_TOTP_INVALID = 2012;
const API_RESULT_WRONG_LOCATION = 2321;

interface PCloudDownloadResponse {
  readonly result?: number;
  readonly error?: string;
  readonly hosts?: readonly string[];
  readonly path?: string;
}

interface PCloudLoginResponse {
  readonly result?: number;
  readonly error?: string;
  readonly auth?: string;
  readonly email?: string;
  readonly premium?: boolean;
  readonly premiumlifetime?: boolean;
  readonly emailverified?: boolean;
}

function apiDomainForHost(host: string): string {
  return /(?:^|\.)e\d*\.pcloud\.(?:com|link)$/i.test(host) ? "eapi.pcloud.com" : "api.pcloud.com";
}

async function fetchLogin(
  ctx: HostContext,
  apiDomain: string,
  username: string,
  password: string,
): Promise<PCloudLoginResponse> {
  const query = `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&getauth=1`;
  const resp = await ctx.http.fetch(`https://${apiDomain}/login?${query}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pcloud login returned HTTP ${resp.status}`);
  }
  return parseJsonObject<PCloudLoginResponse>(resp.text, "pcloud login");
}

async function resolvePCloudFile(
  ctx: HostContext,
  url: string,
  auth: string | undefined,
): Promise<{ found: false } | { found: true; downloadUrl: string; filename?: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid pcloud file url");
  }
  const host = match[1];
  const code = match[2];
  const fileId = match[3];
  const apiHost = apiDomainForHost(host);

  const authQuery = auth === undefined ? "" : `&auth=${encodeURIComponent(auth)}`;
  const resp = await ctx.http.fetch(
    `https://${apiHost}/getpublinkdownload?code=${encodeURIComponent(code)}&forcedownload=1&fileid=${encodeURIComponent(fileId)}${authQuery}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pcloud api returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<PCloudDownloadResponse>(resp.text, "pcloud getpublinkdownload");
  if (auth !== undefined && data.result === API_RESULT_LOGIN_FAILED) {
    // The stored auth token is gone; the core drops it and logs in once more (ADR-033).
    throw accountError("invalid", "pcloud session rejected");
  }
  if (data.result === 2258 || data.result === 1125) {
    throw new Error("pcloud file is password protected");
  }
  if (data.result === 7001 || data.result === 7002 || data.result === 7003) {
    return { found: false };
  }
  if (data.result !== 0 || !data.path || !Array.isArray(data.hosts) || data.hosts.length === 0) {
    if (data.error) {
      throw new Error(data.error);
    }
    return { found: false };
  }

  const downloadUrl = `https://${data.hosts[0]}${data.path}`;
  const rawName = data.path.split("/").pop();
  const filename = rawName ? decodeURIComponent(rawName) : undefined;
  return { found: true, downloadUrl, filename };
}

async function loginPCloud(
  ctx: HostContext,
  username: string,
  password: string,
): Promise<PCloudLoginResponse> {
  let data = await fetchLogin(ctx, "api.pcloud.com", username, password);
  if (data.result === API_RESULT_WRONG_LOCATION) {
    // Accounts registered in the EU authenticate against the EU API host.
    data = await fetchLogin(ctx, "eapi.pcloud.com", username, password);
  }
  if (data.result === API_RESULT_LOGIN_FAILED) {
    throw accountError("invalid", data.error || "pcloud rejected the login");
  }
  if (data.result === API_RESULT_TOTP_INVALID) {
    // shortcut: 2FA / e-mail TOTP logins are out of scope; ask for a code-less login.
    throw new Error("pcloud account needs a 2FA code (not supported)");
  }
  if (data.result !== API_RESULT_OK || !data.auth) {
    throw new Error(data.error ?? `pcloud login failed (${data.result ?? "unknown"})`);
  }
  return data;
}

export default defineHosterPlugin({
  manifest: {
    id: "pcloud",
    name: "pCloud",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Username + password trade for an auth token, kept as the session only while the plan is paid.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const data = await loginPCloud(ctx, account.username, account.password);
      const premium = data.premium === true || data.premiumlifetime === true;
      return {
        valid: true,
        premium,
        session: premium && data.auth ? data.auth : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const res = await resolvePCloudFile(ctx, url, undefined);
    if (!res.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: res.filename,
    };
  },

  async resolveDownload(ctx, url, account) {
    const res = await resolvePCloudFile(ctx, url, account?.session);
    if (!res.found) {
      throw new Error("file not found on pcloud");
    }
    return {
      url: res.downloadUrl,
      filename: res.filename,
    };
  },
});
