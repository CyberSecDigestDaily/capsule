/* Price-drop alerts on this device: the service worker (docs/sw.js), the browser's permission and its push subscription.
   The server keeps only the address and keys the browser's push service hands out; turning alerts off forgets them. */

import {api} from "./account.js";

const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const sameKey = (a, b) => !!a && !!b && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);
const ready = {reg: null, key: null};

/* What this browser can do: "ok", "ios-home" (iPhone and iPad: only from the Home Screen app), "blocked", or "none". */
export function support() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const home = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return ios && !home ? "ios-home" : "none";
  if (Notification.permission === "denied") return "blocked";
  return "ok";
}

/* Get the service worker and the server's key ready before any tap, so the tap itself can ask for permission straight
   away (Safari only allows that directly from a tap). Returns this device's subscription, or null. */
export async function prepare() {
  if (support() !== "ok") return null;
  ready.reg = ready.reg || await navigator.serviceWorker.register("/sw.js", {scope: "/"});
  if (!ready.key) ready.key = fromB64((await api("GET", "/api/push/key")).key);
  const sub = await ready.reg.pushManager.getSubscription();
  return sub && sameKey(sub.options && sub.options.applicationServerKey, ready.key) ? sub : null;
}

export async function turnOn() {
  if (!ready.reg || !ready.key) await prepare();
  let sub = await ready.reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options && sub.options.applicationServerKey, ready.key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  // subscribe() asks for permission itself when it hasn't been given.
  if (!sub) sub = await ready.reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: ready.key});
  return api("POST", "/api/push/sub", sub.toJSON());
}

async function current() {
  if (!("serviceWorker" in navigator)) return null;
  const reg = ready.reg || (await navigator.serviceWorker.getRegistration("/"));
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function turnOff() {
  const sub = await current();
  if (!sub) return api("GET", "/api/push/sub");
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  return api("DELETE", "/api/push/sub", {endpoint});
}

/* Signing out (or deleting the account): this browser stops taking alerts, so the next person here doesn't get yours. */
export async function forgetHere(tellServer) {
  try {
    const sub = await current();
    if (!sub) return;
    if (tellServer) await api("DELETE", "/api/push/sub", {endpoint: sub.endpoint}).catch(() => {});
    await sub.unsubscribe();
  } catch (e) { /* nothing to forget */ }
}

/* Tell the server again about this device's subscription (once a visit): it repairs one the server lost. */
export const resync = sub => api("POST", "/api/push/sub", sub.toJSON());

export const devices = () => api("GET", "/api/push/sub");
export const test = () => api("POST", "/api/push/test", {});
