// All Firebase access lives in this one file. The SDK itself is the local file firebase-sdk.js
// (so BR One works without any CDN and starts offline).
import { initializeApp, getApps, getFunctions, httpsCallable } from "./firebase-sdk.js";
import {
  getAuth, onAuthStateChanged as _onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  createUserWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider,
  setPersistence, inMemoryPersistence, browserSessionPersistence,
} from "./firebase-sdk.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot,
  query, where, orderBy, limit, serverTimestamp, writeBatch, runTransaction,
} from "./firebase-sdk.js";

import { firebaseConfig } from "./fbconfig.js";
export { firebaseConfig };

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Windows program: the login only lasts until the program is closed, so closing BR One signs the person out.
// Two layers: (1) the login is kept in the window's session storage, which disappears when the program closes, and
// (2) every fresh start of the program signs out any login left over from before. A reload ("Update now") is not a
// fresh start, so it keeps the person logged in. The Android app and the web version keep the login, as before.
const IS_DESKTOP = typeof window !== "undefined" && !!window.BR_DESKTOP;
let _cleanup = Promise.resolve();
if (IS_DESKTOP) {
  let keep = inMemoryPersistence, fresh = true;
  try {
    sessionStorage.setItem("__br", "1"); sessionStorage.removeItem("__br"); keep = browserSessionPersistence;
    fresh = !sessionStorage.getItem("br_started"); sessionStorage.setItem("br_started", "1");
  } catch (e) { /* use memory */ }
  setPersistence(auth, keep).catch(e => console.warn("Could not set login persistence", e));
  if (fresh) _cleanup = auth.authStateReady().then(() => (auth.currentUser ? signOut(auth) : null)).catch(() => {});
}
// Same as the SDK's onAuthStateChanged, but on the Windows program it waits for the start-up sign-out above.
export const onAuthStateChanged = (a, cb, err) => {
  let off = () => {}, dead = false;
  _cleanup.then(() => { if (!dead) off = _onAuthStateChanged(a, cb, err); });
  return () => { dead = true; off(); };
};

// Offline cache: records are saved on the device and sync when the signal returns.
let _db;
try {
  _db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch (e) {
  console.warn("Offline cache unavailable, continuing online-only.", e);
  _db = getFirestore(app);
}
export const db = _db;

// Server helper (Cloud Function) that lets an Admin set someone's password with no email.
const functions = getFunctions(app);
export const resetUserPassword = async (uid, password) => (await httpsCallable(functions, "resetUserPassword")({ uid, password })).data;

// Usernames (free plan, no server helper needed).
// Each username points to the e-mail of its current login in logins/{username}. Removing a person deletes their profile and that
// pointer, so the username is free at once; the old login stays behind in Firebase Authentication but is useless without a profile.
// A new person who gets the same username simply gets a fresh login behind the scenes.
export async function resolveLogin(username) {
  try { const s = await getDoc(doc(db, "logins", username)); return s.exists() && s.data().email ? String(s.data().email) : ""; }
  catch (e) { return ""; }
}
export async function removeUser(uid) {
  const ref = doc(db, "users", uid), snap = await getDoc(ref), u = snap.exists() ? snap.data() : null;
  const b = writeBatch(db);
  b.delete(ref);
  if (u?.username) {
    const lr = doc(db, "logins", u.username), ls = await getDoc(lr).catch(() => null);
    if (ls && ls.exists() && ls.data().uid === uid) b.delete(lr);
  }
  await b.commit();
  return { ok: true };
}
export const freeUsername = async () => ({ ok: true });

// Lets an Admin create a login for an employee without being logged out themselves.
export async function createAccountWithoutSwitching(email, password) {
  const secondary = getApps().find(a => a.name === "secondary") || initializeApp(firebaseConfig, "secondary");
  const sAuth = getAuth(secondary);
  try {
    const cred = await createUserWithEmailAndPassword(sAuth, email, password);
    return cred.user.uid;
  } finally {
    await signOut(sAuth).catch(() => {});
  }
}

export {
  signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  updatePassword, reauthenticateWithCredential, EmailAuthProvider,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot,
  query, where, orderBy, limit, serverTimestamp, writeBatch, runTransaction,
};
