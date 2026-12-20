import { getApps, initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  setPersistence,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyA9Y40VJnA28o_2fJPIdDppYYyz6bsx7kY',
  authDomain: 'edutrack-13bae.firebaseapp.com',
  projectId: 'edutrack-13bae',
  messagingSenderId: '690948655803',
  appId: '1:690948655803:web:d57e2bd2fbb02662d1b79e',
};

const DEFAULT_APP_NAME = '[DEFAULT]';
const ACCOUNTS_KEY = 'edutrack:saved-accounts:v1';
const ACTIVE_APP_KEY = 'edutrack:active-auth-app:v1';

// Always create Firebase's default app before activating a named account.
// Some Firebase SDK services and integrations resolve getApp() implicitly;
// without [DEFAULT], they throw app/no-app even though the named account app
// exists. Keeping this app alive preserves compatibility while account
// sessions continue to use their own isolated Firebase app names.
const defaultApp = getApps().find(item => item.name === DEFAULT_APP_NAME)
  || initializeApp(firebaseConfig);

export type SavedAccount = {
  appName: string;
  uid: string;
  email: string;
  displayName: string;
  lastUsedAt: number;
};

function readActiveAppName(): string {
  try { return localStorage.getItem(ACTIVE_APP_KEY) || DEFAULT_APP_NAME; }
  catch { return DEFAULT_APP_NAME; }
}

function appForName(name: string): FirebaseApp {
  if (name === DEFAULT_APP_NAME) return defaultApp;
  return getApps().find(item => item.name === name)
    || initializeApp(firebaseConfig, name);
}

function createOfflineCapableFirestore(app: FirebaseApp) {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch (error) {
    // Existing instances and WebViews without durable IndexedDB use the SDK fallback.
    console.warn('[EduTrack] Persistent Firestore cache unavailable; using the SDK fallback:', error);
    return getFirestore(app);
  }
}

let activeAppName = readActiveAppName();
const initialApp = appForName(activeAppName);
export let auth = getAuth(initialApp);
export let db = createOfflineCapableFirestore(initialApp);
let authReady: Promise<void> = setPersistence(auth, browserLocalPersistence).catch(() => undefined);
const activeAuthListeners = new Set<() => void>();

export function waitForAuthReady(): Promise<void> {
  return authReady;
}

export function onActiveAuthChanged(callback: () => void): () => void {
  activeAuthListeners.add(callback);
  return () => activeAuthListeners.delete(callback);
}

function notifyActiveAuthChanged() {
  activeAuthListeners.forEach(callback => callback());
}

function readAccounts(): SavedAccount[] {
  try {
    const value = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]');
    if (!Array.isArray(value)) return [];

    // Firebase sessions can leave multiple local app records for the same
    // email after older account-switching flows. Show one canonical entry:
    // prefer the record with a real display name, then the most recently used.
    const valid = value.filter(item =>
      item && typeof item.appName === 'string'
      && typeof item.uid === 'string'
      && typeof item.email === 'string'
    ) as SavedAccount[];
    const byIdentity = new Map<string, SavedAccount>();
    for (const account of valid) {
      const email = account.email.trim().toLowerCase();
      const identity = email || account.uid;
      const previous = byIdentity.get(identity);
      const score = (account.displayName?.trim() ? 1_000_000_000_000 : 0) + (account.lastUsedAt || 0);
      const previousScore = previous
        ? (previous.displayName?.trim() ? 1_000_000_000_000 : 0) + (previous.lastUsedAt || 0)
        : -1;
      if (!previous || score > previousScore) byIdentity.set(identity, account);
    }
    const deduplicated = [...byIdentity.values()];
    // Persist the cleanup so the stale duplicate is removed from this device,
    // not merely hidden while rendering the saved-account list.
    if (deduplicated.length !== valid.length) writeAccounts(deduplicated);
    return deduplicated;
  } catch { return []; }
}

function writeAccounts(accounts: SavedAccount[]) {
  try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts.slice(0, 12))); }
  catch { /* Account persistence remains managed by Firebase Auth. */ }
}

export function getSavedAccounts(): SavedAccount[] {
  return readAccounts().sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

export function rememberActiveAccount(user: User): void {
  const accounts = readAccounts();
  const email = (user.email || '').trim().toLowerCase();
  const existingAccount = email
    ? accounts.find(item => item.email.trim().toLowerCase() === email)
    : accounts.find(item => item.uid === user.uid);
  const entry: SavedAccount = {
    appName: activeAppName,
    uid: user.uid,
    email: user.email || '',
    // A blank Firebase displayName must not erase a real name previously
    // saved for the same email on this device.
    displayName: user.displayName?.trim() || existingAccount?.displayName || '',
    lastUsedAt: Date.now(),
  };
  writeAccounts([entry, ...accounts.filter(item => {
    const sameEmail = email.length > 0 && item.email.trim().toLowerCase() === email;
    return !sameEmail && item.uid !== user.uid && item.appName !== activeAppName;
  })]);
}

function appNameForEmail(email: string): string {
  return 'EduTrack-account-' + encodeURIComponent(email.trim().toLowerCase());
}

async function activateApp(name: string, refreshSession = false, expectedUid?: string): Promise<User | null> {
  const nextApp = appForName(name);
  const nextAuth = getAuth(nextApp);
  await setPersistence(nextAuth, browserLocalPersistence).catch(() => undefined);

  // Validate the saved session against Firebase before switching the live app
  // references. A failed refresh leaves the current account untouched.
  if (refreshSession && typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('ACCOUNT_SESSION_REFRESH_UNAVAILABLE');
  }
  const nextUser = nextAuth.currentUser;
  if (refreshSession && nextUser) await nextUser.getIdToken(true);

  // Never switch the application's active Firebase references to a session
  // that does not belong to the saved account selected by the user.
  if (expectedUid && nextUser && nextUser.uid !== expectedUid) {
    throw new Error('SAVED_ACCOUNT_IDENTITY_MISMATCH');
  }

  activeAppName = name;
  auth = nextAuth;
  db = createOfflineCapableFirestore(nextApp);
  authReady = Promise.resolve();
  try { localStorage.setItem(ACTIVE_APP_KEY, name); } catch { /* Firebase still persists its session. */ }
  notifyActiveAuthChanged();
  return nextUser;
}

export async function activateSavedAccount(account: SavedAccount): Promise<User | null> {
  if (
    !account
    || !account.uid
    || !account.appName
    || (account.appName !== DEFAULT_APP_NAME && account.appName !== appNameForEmail(account.email))
  ) {
    throw new Error('SAVED_ACCOUNT_RECORD_INVALID');
  }

  const user = await activateApp(account.appName, true, account.uid);
  if (user) rememberActiveAccount(user);
  return user;
}

export async function signInAccount(email: string, password: string): Promise<User> {
  const name = appNameForEmail(email);
  const targetApp = appForName(name);
  const targetAuth = getAuth(targetApp);
  await setPersistence(targetAuth, browserLocalPersistence);
  const credential = await signInWithEmailAndPassword(targetAuth, email.trim(), password);
  await activateApp(name);
  rememberActiveAccount(credential.user);
  return credential.user;
}

export async function createAccountSession(email: string, password: string): Promise<User> {
  const name = appNameForEmail(email);
  const targetApp = appForName(name);
  const targetAuth = getAuth(targetApp);
  await setPersistence(targetAuth, browserLocalPersistence);
  const credential = await createUserWithEmailAndPassword(targetAuth, email.trim(), password);
  await activateApp(name);
  rememberActiveAccount(credential.user);
  return credential.user;
}

export async function prepareNewAccount(): Promise<void> {
  const name = 'EduTrack-new-account-' + Date.now().toString(36);
  await activateApp(name);
}
