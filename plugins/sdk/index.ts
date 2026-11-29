export type PluginKind = "hoster" | "decrypter";

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: PluginKind;
  readonly urlPatterns: readonly string[];
}

export interface HttpRequestOptions {
  readonly method?: "GET" | "POST" | "HEAD";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly finalUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

export type CaptchaChallenge =
  | {
      readonly kind: "image";
      readonly mime: string;
      readonly dataBase64: string;
      readonly hint?: string;
    }
  | {
      readonly kind: "token";
      readonly provider: string;
      readonly siteKey: string;
      readonly pageUrl: string;
    };

export interface HostContext {
  readonly http: {
    fetch(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
  };
  readonly log: {
    debug(message: string): void;
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
  };
  readonly captcha: {
    solve(challenge: CaptchaChallenge): Promise<string>;
  };
}

export type OnlineState = "online" | "offline" | "unknown";

export interface OnlineCheckResult {
  readonly state: OnlineState;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

export interface ResolvedDownload {
  readonly url: string;
  readonly filename?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface AccountCredentials {
  readonly username: string;
  readonly password: string;
}

export interface AccountInfo {
  readonly valid: boolean;
  readonly premium?: boolean;
  readonly expiresAt?: number;
  readonly trafficLeftBytes?: number;
}

export type AccountErrorKind = "invalid" | "quota";

export function accountError(kind: AccountErrorKind, message: string): Error {
  return new Error(`[fetchdeck-account:${kind}] ${message}`);
}

export interface HosterPlugin {
  readonly manifest: PluginManifest & { readonly kind: "hoster" };
  canHandle(url: string): boolean;
  login?(ctx: HostContext, account: AccountCredentials): Promise<AccountInfo>;
  checkOnline(
    ctx: HostContext,
    url: string,
    account?: AccountCredentials,
  ): Promise<OnlineCheckResult>;
  resolveDownload(
    ctx: HostContext,
    url: string,
    account?: AccountCredentials,
  ): Promise<ResolvedDownload>;
}

export interface DecrypterPlugin {
  readonly manifest: PluginManifest & { readonly kind: "decrypter" };
  canHandle(url: string): boolean;
  decryptLinks(ctx: HostContext, url: string): Promise<readonly string[]>;
}

export function defineHosterPlugin(plugin: HosterPlugin): HosterPlugin {
  return plugin;
}

export function defineDecrypterPlugin(plugin: DecrypterPlugin): DecrypterPlugin {
  return plugin;
}
