import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export interface AdminServices {
  db: Firestore;
  auth: Auth;
}

interface AppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedServices: AdminServices | null = null;
let initAttempted = false;

function readAppletConfig(): AppletConfig {
  const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    return {};
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw) as AppletConfig;
}

/**
 * Returns a lazy singleton `{ db, auth }` backed by firebase-admin, or `null`
 * if project configuration or Admin SDK initialization fails.
 */
export function getAdminServices(): AdminServices | null {
  if (cachedServices) return cachedServices;
  if (initAttempted) return null;
  initAttempted = true;

  try {
    const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
    const envDatabaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
    const fileConfig = !envProjectId || !envDatabaseId ? readAppletConfig() : {};

    const projectId = envProjectId || fileConfig.projectId?.trim();
    const databaseId = envDatabaseId || fileConfig.firestoreDatabaseId?.trim();

    if (!projectId) {
      throw new Error('FIREBASE_PROJECT_ID or firebase-applet-config.json projectId is required');
    }

    const app: App = getApps().length === 0 ? initializeApp({ projectId }) : getApp();
    const db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
    const auth = getAuth(app);

    cachedServices = { db, auth };
    return cachedServices;
  } catch (err) {
    console.warn('Firebase Admin initialization skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}
