import { getApp, getApps, initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  setPersistence,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import type { User } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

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
  return getApps().find(item => item.name === name)
    || (name === DEFAULT_APP_NAME ? getApp() : initializeApp(firebaseConfig, name));
}

const defaultApp = getApps().find(item => item.name === DEFAULT_APP_NAME)
  || initializeApp(firebaseConfig);
let activeAppName = readActiveAppName();
let activeApp = appForName(activeAppName);
export let auth = getAuth(activeApp);
export let db = getFirestore(activeApp);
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
    return Array.isArray(value) ? value.filter(item =>
      item && typeof item.appName === 'string'
      && typeof item.uid === 'string'
      && typeof item.email === 'string'
    ) : [];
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
  const entry: SavedAccount = {
    appName: activeAppName,
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || '',
    lastUsedAt: Date.now(),
  };
  writeAccounts([entry, ...accounts.filter(item => item.appName !== activeAppName && item.uid !== user.uid)]);
}

function appNameForEmail(email: string): string {
  return 'EduTrack-account-' + encodeURIComponent(email.trim().toLowerCase());
}

async function activateApp(name: string): Promise<User | null> {
  const nextApp = appForName(name);
  const nextAuth = getAuth(nextApp);
  await setPersistence(nextAuth, browserLocalPersistence).catch(() => undefined);
  activeAppName = name;
  activeApp = nextApp;
  auth = nextAuth;
  db = getFirestore(nextApp);
  authReady = Promise.resolve();
  try { localStorage.setItem(ACTIVE_APP_KEY, name); } catch { /* Firebase still persists its session. */ }
  notifyActiveAuthChanged();
  return nextAuth.currentUser;
}

export async function activateSavedAccount(account: SavedAccount): Promise<User | null> {
  return activateApp(account.appName);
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
