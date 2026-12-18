// Tiny Firebase setup for the public customer page (no login, no offline cache).
import { initializeApp } from "./firebase-sdk.js";
import { getFirestore, collection, addDoc, doc, getDoc, serverTimestamp } from "./firebase-sdk.js";
import { firebaseConfig } from "./fbconfig.js";

const app = initializeApp(firebaseConfig, "public");
export const db = getFirestore(app);
export { collection, addDoc, doc, getDoc, serverTimestamp };
