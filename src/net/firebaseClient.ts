import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import { Database, getDatabase } from 'firebase/database';

export interface FirebaseBundle {
  app: FirebaseApp;
  auth: Auth;
  db: Database;
  projectId: string;
  databaseURL: string;
}

export const ADMIN_EMAIL = 'admin@quizsurvivor.app';

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyA-I4pvKCkMV1BMRkhNqqOz9CfMu5o4BoA',
  authDomain: 'quiz-survivor-class.firebaseapp.com',
  databaseURL: 'https://quiz-survivor-class-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'quiz-survivor-class',
  storageBucket: 'quiz-survivor-class.firebasestorage.app',
  messagingSenderId: '418664082579',
  appId: '1:418664082579:web:eda0e4ad5cefc6508a3166',
};

function resolveConfig() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const dbUrl = import.meta.env.VITE_FIREBASE_DATABASE_URL;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  if (apiKey && dbUrl && projectId && !String(apiKey).startsWith('ISI_')) {
    return {
      apiKey: apiKey as string,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string,
      databaseURL: dbUrl as string,
      projectId: projectId as string,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string,
      appId: import.meta.env.VITE_FIREBASE_APP_ID as string,
    };
  }
  return DEFAULT_FIREBASE_CONFIG;
}

export function isFirebaseConfigured(): boolean {
  const cfg = resolveConfig();
  return Boolean(cfg.apiKey && cfg.databaseURL && cfg.projectId);
}

let cachedBundle: FirebaseBundle | null = null;

export function getFirebaseBundle(): FirebaseBundle | null {
  if (!isFirebaseConfigured()) return null;
  if (cachedBundle) return cachedBundle;

  try {
    const config = resolveConfig();
    const app = getApps().length > 0 ? getApps()[0] : initializeApp(config);
    const auth = getAuth(app);
    const db = getDatabase(app);
    cachedBundle = {
      app,
      auth,
      db,
      projectId: config.projectId,
      databaseURL: config.databaseURL,
    };
    return cachedBundle;
  } catch (err) {
    console.error('Gagal inisialisasi Firebase:', err);
    return null;
  }
}
