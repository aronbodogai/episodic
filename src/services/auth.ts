import { createClient, type SupabaseClient, type User, type UserIdentity } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as ExpoCrypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { authErrorMessage, passkeyCancelled, readAuthRedirect, type AuthErrorLike } from '@/core/auth';
import { decodePendingConsent, encodePendingConsent } from '@/core/consent';
import { API_URL } from './config';
import { authStorage, kv } from './kv';

/**
 * A free account is one Supabase auth row and nothing else: the library stays on the device.
 * Supabase counts a monthly active user on every sign-in or session refresh,
 * so the session is never refreshed in the background.
 */

/** How the person signed in on this device. */
export type AuthProvider = 'apple' | 'google' | 'email';

export interface Account {
  userId: string;
  email: string | null;
  createdAt: string;
  provider: AuthProvider;
  /** Signed in on this device with a passkey, which belongs to the account rather than a provider. */
  passkey?: boolean;
}

/** Sign-in methods the Supabase project has turned on. */
export interface SignInMethods {
  apple: boolean;
  google: boolean;
  email: boolean;
  passkey: boolean;
}

/** A passkey on the signed-in account. */
export interface Passkey {
  id: string;
  name: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/** An auth error with a message that can be shown as is. `code` is Supabase's error code. */
export class AuthFailure extends Error {
  code: string | undefined;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'AuthFailure';
    this.code = code;
  }
}

const ACCOUNT_KEY = 'account';
const METHODS_KEY = 'auth.methods';
const CALLBACK_PATH = 'auth/callback';
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

let client: SupabaseClient | null = null;

// supabase-js makes its PKCE secrets with Web Crypto. React Native has no global `crypto`,
// so it would fall back to Math.random; expo-crypto supplies secure random numbers instead.
if (Platform.OS !== 'web') {
  const g = globalThis as { crypto?: Partial<Crypto> };
  g.crypto ??= {};
  g.crypto.getRandomValues ??= ExpoCrypto.getRandomValues as Crypto['getRandomValues'];
}

export function accountsConfigured(): boolean {
  return Boolean(url && publishableKey);
}

function supabase(): SupabaseClient {
  if (!url || !publishableKey) throw new AuthFailure('Accounts are not set up in this build.');
  client ??= createClient(url, publishableKey, {
    auth: {
      storage: authStorage,
      autoRefreshToken: false,
      persistSession: true,
      detectSessionInUrl: false,
      // Google sign-in returns a one-time code that only this device can exchange.
      flowType: 'pkce',
    },
  });
  return client;
}

/**
 * The Supabase client for cloud sync. Requests through it refresh an expired session first,
 * so only Plus accounts, which sync, use it after sign-in.
 */
export function cloudClient(): SupabaseClient {
  return supabase();
}

function failure(error: AuthErrorLike): AuthFailure {
  return new AuthFailure(authErrorMessage(error), error.code);
}

/** Where Google and email links send people back to: episodic://auth/callback, or /auth/callback on the web. */
function callbackUrl(): string {
  return Linking.createURL(CALLBACK_PATH);
}

/**
 * Where Google sends people back to. In Expo Go the callback is exp://<dev machine IP>:8081/--/…,
 * and Supabase rejects redirect URLs with an IP address. The browser sheet only looks at the
 * scheme to hand the URL back to the app, so an exp://localhost address works the same.
 */
function oauthRedirectUrl(): string {
  return callbackUrl().replace(/^exp:\/\/[^/:]+/, 'exp://localhost');
}

/** The provider of the identity used most recently, which is the one this sign-in went through. */
function providerOf(user: User): AuthProvider {
  const latest = [...(user.identities ?? [])].sort((a, b) =>
    (b.last_sign_in_at ?? '').localeCompare(a.last_sign_in_at ?? ''),
  )[0];
  const provider = latest?.provider ?? user.app_metadata?.provider;
  return provider === 'apple' || provider === 'google' ? provider : 'email';
}

function remember(user: User, provider: AuthProvider, fallbackEmail?: string | null, passkey = false): Account {
  const account: Account = {
    userId: user.id,
    email: user.email || fallbackEmail || null,
    createdAt: user.created_at,
    provider,
    ...(passkey ? { passkey } : {}),
  };
  kv.set(ACCOUNT_KEY, JSON.stringify(account));
  return account;
}

export function loadAccount(): Account | null {
  try {
    const raw = kv.get(ACCOUNT_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Omit<Account, 'provider'> & { provider?: AuthProvider };
    // Accounts saved before email and Google sign-in existed are Apple accounts.
    return { ...saved, provider: saved.provider ?? 'apple' };
  } catch {
    return null;
  }
}

/**
 * The last known methods, so buttons show right away. Everything counts as on until the project
 * says otherwise, except passkeys, which a project has to turn on.
 */
export function cachedSignInMethods(): SignInMethods {
  const all = { apple: true, google: true, email: true, passkey: false };
  if (!accountsConfigured()) return { apple: false, google: false, email: false, passkey: false };
  try {
    const raw = kv.get(METHODS_KEY);
    return raw ? { ...all, ...(JSON.parse(raw) as Partial<SignInMethods>) } : all;
  } catch {
    return all;
  }
}

/** Asks the project which providers are on. A public endpoint, so it doesn't count as an active user. */
export async function fetchSignInMethods(): Promise<SignInMethods> {
  if (!url || !publishableKey) return cachedSignInMethods();
  const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: publishableKey } });
  if (!res.ok) throw new Error(`Auth settings returned ${res.status}`);
  const { external = {}, passkeys_enabled } = (await res.json()) as {
    external?: Record<string, boolean>;
    passkeys_enabled?: boolean;
  };
  const methods: SignInMethods = {
    apple: Boolean(external.apple),
    google: Boolean(external.google),
    email: Boolean(external.email),
    passkey: Boolean(passkeys_enabled),
  };
  kv.set(METHODS_KEY, JSON.stringify(methods));
  return methods;
}

/**
 * Sign in with Apple is only offered when the app has its Worker (EXPO_PUBLIC_API_URL), because
 * deleting an account made with it needs the Worker to revoke the person's Apple tokens.
 */
export async function appleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios' || !accountsConfigured() || !API_URL) return false;
  return AppleAuthentication.isAvailableAsync();
}

/** Native Sign in with Apple. Returns null when the person cancels. */
export async function signInWithApple(): Promise<Account | null> {
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
    throw e;
  }
  if (!credential.identityToken) throw new AuthFailure('Apple did not return a sign-in token. Try again.');
  const { data, error } = await supabase().auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken });
  if (error) throw failure(error);
  return remember(data.user, 'apple', credential.email);
}

/**
 * Google sign-in through Supabase. On iPhone it opens a system browser sheet and returns
 * null if the person closes it. On the web this page leaves for Google, and /auth/callback
 * finishes the sign-in when Google sends the person back, so it also returns null there.
 */
export async function signInWithGoogle(): Promise<Account | null> {
  const redirectTo = oauthRedirectUrl();
  const web = Platform.OS === 'web';
  const { data, error } = await supabase().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: !web, queryParams: { prompt: 'select_account' } },
  });
  if (error) throw failure(error);
  if (web) return null;
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return null;
  return (await finishRedirect(result.url, data.flowId)).account;
}

/**
 * Passkeys work in browsers for now: the iPhone and Android apps would need a native passkey
 * module, and the app's identity linked to the website (Associated Domains, Digital Asset Links).
 */
export function passkeysSupported(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function';
}

/**
 * Signs in with a passkey from the browser or a password manager. The person picks the account
 * in the browser's prompt, so no email address is needed. Returns null when they cancel.
 */
export async function signInWithPasskey(): Promise<Account | null> {
  const { data, error } = await supabase().auth.signInWithPasskey();
  if (error) {
    if (passkeyCancelled(error)) return null;
    throw failure(error);
  }
  if (!data.user) throw new AuthFailure("Sign-in didn't finish. Try again.");
  return remember(data.user, providerOf(data.user), null, true);
}

export async function listPasskeys(): Promise<Passkey[]> {
  const { data, error } = await supabase().auth.passkey.list();
  if (error) throw failure(error);
  return data.map((p) => ({
    id: p.id,
    name: p.friendly_name || null,
    createdAt: p.created_at,
    lastUsedAt: p.last_used_at ?? null,
  }));
}

/** Saves a new passkey for the signed-in account. Returns false when the person cancels. */
export async function addPasskey(): Promise<boolean> {
  const { error } = await supabase().auth.registerPasskey();
  if (error) {
    if (passkeyCancelled(error)) return false;
    throw failure(error);
  }
  return true;
}

/** Stops a passkey from signing in. The browser or password manager keeps its copy until the person deletes it there. */
export async function removePasskey(id: string): Promise<void> {
  const { error } = await supabase().auth.passkey.delete({ passkeyId: id });
  if (error) throw failure(error);
}

/** An app asking to connect to the account, such as an AI agent using Episodic's MCP server. */
export type ConsentRequest =
  | { kind: 'ask'; clientName: string; clientUri: string | null; redirectUri: string; scope: string; email: string }
  /** The person approved this app before, so Supabase sends them straight back to it. */
  | { kind: 'redirect'; url: string };

const PENDING_CONSENT_KEY = 'oauth.pending';

/** Supabase Auth's OAuth 2.1 server holds the request; `id` is its authorization_id. */
export async function getConsentRequest(id: string): Promise<ConsentRequest> {
  const { data, error } = await supabase().auth.oauth.getAuthorizationDetails(id);
  if (error) throw failure(error);
  if (!('authorization_id' in data)) return { kind: 'redirect', url: data.redirect_url };
  return {
    kind: 'ask',
    clientName: data.client.name || 'An app',
    clientUri: data.client.uri || null,
    redirectUri: data.redirect_uri,
    scope: data.scope,
    email: data.user.email,
  };
}

/** Approves or denies the request. Returns where to send the person: back to the app that asked. */
export async function decideConsent(id: string, approve: boolean): Promise<string> {
  const oauth = supabase().auth.oauth;
  const options = { skipBrowserRedirect: true };
  const { data, error } = approve ? await oauth.approveAuthorization(id, options) : await oauth.denyAuthorization(id, options);
  if (error) throw failure(error);
  return data.redirect_url;
}

/** An app the person allowed to connect to the account. */
export interface ConnectedApp {
  clientId: string;
  name: string;
  website: string | null;
  connectedAt: string;
}

/** Apps the person approved on the consent screen. Asking refreshes the session, like passkeys. */
export async function listConnectedApps(): Promise<ConnectedApp[]> {
  const { data, error } = await supabase().auth.oauth.listGrants();
  if (error) throw failure(error);
  return data.map((g) => ({ clientId: g.client.id, name: g.client.name || 'An app', website: g.client.uri || null, connectedAt: g.granted_at }));
}

/** Withdraws the approval: Supabase signs the app out and it has to ask again. */
export async function disconnectApp(clientId: string): Promise<void> {
  const { error } = await supabase().auth.oauth.revokeGrant({ clientId });
  if (error) throw failure(error);
}

/** Keeps the request while the person signs in, which may leave the page (Google sign-in). */
export function rememberPendingConsent(id: string): void {
  kv.set(PENDING_CONSENT_KEY, encodePendingConsent(id));
}

/** The request to go back to after signing in, if one is waiting. Reading it clears it. */
export function takePendingConsent(): string | null {
  const id = decodePendingConsent(kv.get(PENDING_CONSENT_KEY));
  kv.remove(PENDING_CONSENT_KEY);
  return id;
}

/** A finished redirect. `recovery` is true for a password reset link, which still needs a new password. */
export interface RedirectResult {
  account: Account;
  recovery: boolean;
}

const exchanges = new Map<string, Promise<RedirectResult>>();

/**
 * Finishes a sign-in from the URL that Google or an email link redirected to. Calling it twice
 * with the same URL reuses the first attempt, because each code works only once.
 */
export function finishRedirect(redirectUrl: string, flowId?: string | null): Promise<RedirectResult> {
  const redirect = readAuthRedirect(redirectUrl);
  if (!redirect) return Promise.reject(new AuthFailure("Sign-in didn't finish. Try again."));
  if ('error' in redirect) return Promise.reject(new AuthFailure(redirect.error));
  const { code } = redirect;
  let attempt = exchanges.get(code);
  if (!attempt) {
    attempt = (async () => {
      const { data, error } = await supabase().auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
      if (error) throw failure(error);
      // supabase-js marks codes from password reset links; the type doesn't declare it.
      const recovery = (data as { redirectType?: string | null }).redirectType === 'recovery';
      return { account: remember(data.user, providerOf(data.user)), recovery };
    })();
    exchanges.set(code, attempt);
  }
  return attempt;
}

export async function signInWithEmail(email: string, password: string): Promise<Account> {
  const { data, error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw failure(error);
  return remember(data.user, 'email');
}

/**
 * Creates an account with an email and password. Returns null when Supabase emailed a code
 * to confirm the address first (the default for new projects). Supabase's default email
 * has a link instead of the code; the link comes back to /auth/callback and signs in there.
 */
export async function registerWithEmail(email: string, password: string): Promise<Account | null> {
  const { data, error } = await supabase().auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: callbackUrl() },
  });
  if (error) throw failure(error);
  if (data.session && data.user) return remember(data.user, 'email');
  // With confirmations on, a sign-up for a taken address gets a placeholder user and no email.
  if (data.user?.identities?.length === 0) throw failure({ code: 'user_already_exists' });
  return null;
}

/** Checks the code from the sign-up email, which also signs the person in. */
export async function confirmEmail(email: string, code: string): Promise<Account> {
  const { data, error } = await supabase().auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
  if (error) throw failure(error);
  if (!data.user) throw new AuthFailure("That code didn't work. Try again.");
  return remember(data.user, 'email');
}

export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await supabase().auth.resend({
    type: 'signup',
    email: email.trim(),
    options: { emailRedirectTo: callbackUrl() },
  });
  if (error) throw failure(error);
}

/** Emails a code for setting a new password. Supabase answers the same whether or not the address has an account. */
export async function sendPasswordCode(email: string): Promise<void> {
  const { error } = await supabase().auth.resetPasswordForEmail(email.trim(), { redirectTo: callbackUrl() });
  if (error) throw failure(error);
}

/** Checks the password code, which also signs the person in, so `setPassword` can follow. */
export async function verifyPasswordCode(email: string, code: string): Promise<Account> {
  const { data, error } = await supabase().auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'recovery' });
  if (error) throw failure(error);
  if (!data.user) throw new AuthFailure("That code didn't work. Try again.");
  return remember(data.user, 'email');
}

export async function setPassword(password: string): Promise<void> {
  const { error } = await supabase().auth.updateUser({ password });
  if (error) throw failure(error);
}

export async function signOut(): Promise<void> {
  try {
    await supabase().auth.signOut({ scope: 'local' });
  } finally {
    kv.remove(ACCOUNT_KEY);
  }
}

/**
 * Has the person sign in with Apple once more, and the Worker revoke that authorization, which
 * takes Episodic off their Apple ID. Supabase never gets Apple's tokens, so a fresh authorization
 * code is the only thing there is to revoke. Returns false when the person cancels.
 */
async function revokeAppleSignIn(identity: UserIdentity): Promise<boolean> {
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync();
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return false;
    throw e;
  }
  // The identity's `id` is the provider's user ID, the credential's `user`; `sub` in its data is the same.
  if (credential.user !== identity.id && credential.user !== identity.identity_data?.sub) {
    throw new AuthFailure('This account uses a different Apple ID from the one on this device. Delete it on a device signed in to that Apple ID.');
  }
  if (!credential.authorizationCode) throw new AuthFailure('Apple did not return a sign-in code. Try again.');
  let res: Response;
  try {
    res = await fetch(`${API_URL}/apple/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: credential.authorizationCode }),
    });
  } catch {
    throw new AuthFailure("Couldn't reach Episodic's server. Check your connection and try again.");
  }
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: unknown };
    throw new AuthFailure(typeof error === 'string' ? error : "Couldn't remove Episodic from your Apple ID. Try again.");
  }
  return true;
}

/** What `deleteAccount` did. */
export interface DeletedAccount {
  /**
   * The account used Sign in with Apple, but this device couldn't revoke it (only the iPhone and
   * iPad app can), so Episodic is still listed in the person's Apple ID settings.
   */
  appleStillLinked: boolean;
}

/**
 * Deletes the auth row (App Store guideline 5.1.1(v)). The library on this device is kept.
 * Refreshing the session here is the one time a free account touches Supabase after sign-in.
 *
 * Apple requires revoking Sign in with Apple when an account that uses it is deleted, so on iPhone
 * and iPad that happens first. Returns null when the person cancels Apple's sign-in sheet.
 */
export async function deleteAccount(): Promise<DeletedAccount | null> {
  const auth = supabase().auth;
  const { data, error: refreshError } = await auth.refreshSession();
  if (refreshError || !data.user) throw new AuthFailure('Sign in again to delete your account.');
  const apple = data.user.identities?.find((identity) => identity.provider === 'apple');
  const canRevoke = apple ? await appleSignInAvailable() : false;
  if (apple && canRevoke && !(await revokeAppleSignIn(apple))) return null;
  const { error } = await supabase().rpc('delete_my_account');
  if (error) throw new AuthFailure(`Couldn't delete the account: ${error.message}`);
  await signOut();
  return { appleStillLinked: Boolean(apple) && !canRevoke };
}
