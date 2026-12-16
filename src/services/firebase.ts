import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  initializeAuth,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type Auth,
  type UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  type Firestore,
} from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';
import { isNativePlatform } from './platform';

const env = import.meta.env;

const firebaseConfig = {
  projectId: env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId,
  appId: env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId,
  apiKey: env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain,
  firestoreDatabaseId:
    env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || defaultFirebaseConfig.firestoreDatabaseId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || defaultFirebaseConfig.storageBucket,
  messagingSenderId:
    env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultFirebaseConfig.messagingSenderId,
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || defaultFirebaseConfig.measurementId,
};

const app = initializeApp(firebaseConfig);
const nativeRuntime = isNativePlatform();

let dbInstance: Firestore;
try {
  // En Web mantenemos caché multi-pestaña (IndexedDB compartida entre tabs).
  // En WebView nativo (Android/iOS) existe una única instancia WebView y el gestor
  // multi-pestaña puede generar bloqueos/conflictos de lease al reanudar la app,
  // por lo que usamos persistentSingleTabManager con forceOwnership.
  dbInstance = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: nativeRuntime
          ? persistentSingleTabManager({ forceOwnership: true })
          : persistentMultipleTabManager(),
      }),
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  try {
    dbInstance = initializeFirestore(
      app,
      { localCache: memoryLocalCache() },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

let authInstance: Auth;
if (nativeRuntime) {
  // En iOS WKWebView la persistencia por defecto en IndexedDB de Firebase Auth
  // puede bloquearse al arrancar; browserLocalPersistence (localStorage) es fiable
  // en Android WebView e iOS WKWebView sin afectar al flujo Web.
  try {
    authInstance = initializeAuth(app, {
      persistence: browserLocalPersistence,
    });
  } catch {
    authInstance = getAuth(app);
  }
} else {
  authInstance = getAuth(app);
}

export const db = dbInstance;
export const auth = authInstance;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

/**
 * Inicia sesión con Google de forma unificada:
 * - En Android/iOS nativo (Capacitor): usa `@capacitor-firebase/authentication` para evitar
 *   popups bloqueados en WebView e inyecta la credencial resultante en el SDK Web de Firebase
 *   (compartido con Firestore).
 * - En Web: mantiene el flujo estándar `signInWithPopup`.
 */
export async function signInWithGoogleCrossPlatform(): Promise<UserCredential> {
  if (isNativePlatform()) {
    const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
    const result = await FirebaseAuthentication.signInWithGoogle();
    const idToken = result.credential?.idToken ?? null;
    const accessToken = result.credential?.accessToken ?? null;

    if (!idToken && !accessToken) {
      throw new Error(
        'No se recibieron credenciales de Google desde el dispositivo. Revisa la configuración nativa de Firebase Auth.'
      );
    }

    const credential = GoogleAuthProvider.credential(idToken, accessToken);
    return signInWithCredential(auth, credential);
  }

  return signInWithPopup(auth, googleProvider);
}

/**
 * Cierra la sesión en el SDK Web de Firebase y, si se ejecuta en Capacitor nativo,
 * limpia también la sesión nativa de Google para permitir elegir otra cuenta.
 */
export async function signOutCrossPlatform(): Promise<void> {
  if (isNativePlatform()) {
    try {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
      await FirebaseAuthentication.signOut();
    } catch {
      // Continuamos cerrando la sesión del SDK Web aunque el plugin nativo no tuviera sesión activa.
    }
  }
  await signOut(auth);
}

import {
  buildSafeFirestoreErrorInfo,
  classifyCheckoutFirestoreError,
  FirestoreAppError,
  formatFirestoreFailureForUser,
  getFriendlyFirestoreMessage,
  OperationType,
  sanitizeFirestorePath,
  toUserFriendlyErrorMessage,
  type CheckoutErrorCategory,
  type CheckoutErrorClassification,
  type FirestoreErrorInfo,
} from './firestoreError';

export {
  classifyCheckoutFirestoreError,
  FirestoreAppError,
  formatFirestoreFailureForUser,
  OperationType,
  sanitizeFirestorePath,
  toUserFriendlyErrorMessage,
  type CheckoutErrorCategory,
  type CheckoutErrorClassification,
  type FirestoreErrorInfo,
};

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  customUserMessage?: string
): never {
  const errInfo = buildSafeFirestoreErrorInfo(error, operationType, path, {
    isSignedIn: Boolean(auth.currentUser),
    emailVerified: Boolean(auth.currentUser?.emailVerified),
  });
  console.error('Firestore Error:', JSON.stringify(errInfo));
  const friendlyMessage = getFriendlyFirestoreMessage(error, operationType, path, customUserMessage);
  throw new FirestoreAppError(friendlyMessage, errInfo);
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore está sin conexión. Se usará la caché local si está disponible.');
    }
  }
}

void testConnection();
