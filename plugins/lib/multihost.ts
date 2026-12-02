import {
  type AccountInfo,
  accountError,
  type HostContext,
  type HttpResponse,
  hostUnavailableError,
} from "../sdk/index.ts";

export function parseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

export interface ErrorCodes<K> {
  readonly invalid: readonly K[];
  readonly hostDown: readonly K[];
  readonly quota: readonly K[];
}

export function apiError<K>(codes: ErrorCodes<K>, code: K | undefined, message: string): Error {
  if (code !== undefined && codes.invalid.includes(code)) {
    return accountError("invalid", message);
  }
  if (code !== undefined && codes.hostDown.includes(code)) {
    return hostUnavailableError(message);
  }
  if (code !== undefined && codes.quota.includes(code)) {
    return accountError("quota", message);
  }
  return new Error(message);
}

export function form(fields: Readonly<Record<string, string>>): string {
  return Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

export function apiFetch(
  ctx: HostContext,
  url: string,
  token?: string,
  body?: string,
): Promise<HttpResponse> {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  }
  return ctx.http.fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
  });
}

export async function loginOrInvalid(run: () => Promise<AccountInfo>): Promise<AccountInfo> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("[fetchdeck-account:invalid]")) {
      return { valid: false };
    }
    throw e;
  }
}
