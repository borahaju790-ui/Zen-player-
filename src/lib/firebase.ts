import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

interface AppletFirebaseConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  oAuthClientId?: string;
}

const rawConfig = firebaseAppletConfig as AppletFirebaseConfig;

// Primary Firebase project provisioned with Firestore Database
const firestoreProjectConfig: AppletFirebaseConfig = rawConfig.firestoreDatabaseId
  ? rawConfig
  : {
      projectId: 'protean-abacus-0g33w',
      appId: '1:17500912082:web:bc46ba663da8e994fcf00b',
      apiKey: 'AIzaSyAxsYaSTeRV-sVsjtrvw22wd2e7mxjmRas',
      authDomain: 'protean-abacus-0g33w.firebaseapp.com',
      firestoreDatabaseId: 'ai-studio-57a5cae1-9e43-49b7-b426-c4bbf0a864f4',
      storageBucket: 'protean-abacus-0g33w.firebasestorage.app',
      messagingSenderId: '17500912082',
    };

const app: FirebaseApp =
  getApps().find((a) => a.name === '[DEFAULT]') || initializeApp(firestoreProjectConfig);

export const db = getFirestore(
  app,
  firestoreProjectConfig.firestoreDatabaseId || 'ai-studio-57a5cae1-9e43-49b7-b426-c4bbf0a864f4'
);
export const auth = getAuth(app);

// Secondary app bound to the configured Google Drive OAuth client project
const driveApp: FirebaseApp =
  rawConfig.projectId === firestoreProjectConfig.projectId
    ? app
    : getApps().find((a) => a.name === 'driveOAuth') || initializeApp(rawConfig, 'driveOAuth');

export const driveAuth = getAuth(driveApp);

const primaryProvider = new GoogleAuthProvider();
const driveProvider = new GoogleAuthProvider();
export const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
];
for (const scope of DRIVE_SCOPES) {
  driveProvider.addScope(scope);
}

// In-memory Drive access token cache ONLY (never persisted to localStorage/sessionStorage)
let cachedDriveToken: string | null = null;
let driveTokenExpiresAt = 0;

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function subscribeAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedDriveToken = null;
      driveTokenExpiresAt = 0;
    }
    callback(user);
  });
}

export async function signInWithGoogleAccount(): Promise<User> {
  const result = await signInWithPopup(auth, primaryProvider);
  return result.user;
}

export async function signOutAccount(): Promise<void> {
  cachedDriveToken = null;
  driveTokenExpiresAt = 0;
  await Promise.allSettled([signOut(auth), driveAuth !== auth ? signOut(driveAuth) : Promise.resolve()]);
}

export async function connectGoogleDrive(): Promise<{ accessToken: string; email?: string | null }> {
  const result = await signInWithPopup(driveAuth, driveProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Could not obtain Google Drive access token.');
  }
  cachedDriveToken = credential.accessToken;
  driveTokenExpiresAt = Date.now() + 50 * 60 * 1000;
  return {
    accessToken: cachedDriveToken,
    email: result.user.email,
  };
}

export function getCachedDriveToken(): string | null {
  if (!cachedDriveToken) return null;
  if (Date.now() >= driveTokenExpiresAt) {
    cachedDriveToken = null;
    return null;
  }
  return cachedDriveToken;
}

export async function disconnectGoogleDrive(): Promise<void> {
  cachedDriveToken = null;
  driveTokenExpiresAt = 0;
  if (driveAuth !== auth && driveAuth.currentUser) {
    await signOut(driveAuth);
  }
}
