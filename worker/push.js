/* Price-drop alerts by web push. No email address and no third party beyond each browser's own push service: when you
   turn alerts on, your browser hands us an address and keys for itself, and after each price check we send it a short,
   encrypted message if a piece you love, like or saved now costs less than when you last saw it (and is still in your
   size). The keys that sign our messages (VAPID) are made on first use and kept in D1, so there's nothing to configure.
   RFC 8291 (message encryption, aes128gcm) and RFC 8292 (VAPID), on the Workers runtime's Web Crypto. */

import {HttpError, b64url, unb64url, concat, te, now, randomBytes, deviceLabel} from "./util.js";
import {json, readJSON, requireSession} from "./http.js";
import {rateLimit} from "./db.js";
import * as E from "../docs/engine.js";

// The browsers' push services. Anything else is refused, so nobody can point the Worker at other addresses.
const PUSH_HOST = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
const MAX_SUBS = 6;
// A drop worth a message: at least £2 and at least 5% under the price you last saw (or that the last alert named).
const MIN_DROP = 2, MIN_PCT = 0.05;
// Per run (every 15 minutes in the day), to stay well inside the free plan's limits.
const RUN_USERS = 4, RUN_SENDS = 5;

/* ------------------------------------------------------------------ keys */
let keysCache = null;
async function vapidKeys(env) {
  if (keysCache) return keysCache;
  let row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'vapid'").first();
  if (!row) {
    const kp = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const pub = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
    // Two isolates making keys at once: the first one written wins and both use it.
    await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('vapid', ?)").bind(JSON.stringify({pub, jwk})).run();
    row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'vapid'").first();
  }
  const v = JSON.parse(row.v);
  const key = await crypto.subtle.importKey("jwk", v.jwk, {name: "ECDSA", namedCurve: "P-256"}, false, ["sign"]);
  keysCache = {pub: v.pub, key, tokens: new Map()};
  return keysCache;
}

/* The signed token for one push service, reused for a few hours. */
async function vapidAuth(env, endpoint, keys) {
  const aud = new URL(endpoint).origin, t = now(), hit = keys.tokens.get(aud);
  if (hit && hit.exp - t > 3600) return hit.header;
  const exp = t + 12 * 3600;
  const head = b64url(te.encode(JSON.stringify({typ: "JWT", alg: "ES256"})));
  const claims = b64url(te.encode(JSON.stringify({aud, exp, sub: env.PUSH_CONTACT || "https://github.com/CyberSecDigestDaily/capsule"})));
  const sig = new Uint8Array(await crypto.subtle.sign({name: "ECDSA", hash: "SHA-256"}, keys.key, te.encode(`${head}.${claims}`)));
  const header = `vapid t=${head}.${claims}.${b64url(sig)}, k=${keys.pub}`;
  keys.tokens.set(aud, {header, exp});
  return header;
}

/* ------------------------------------------------------------------ encryption (RFC 8291) */
async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name: "HKDF", hash: "SHA-256", salt, info}, key, bytes * 8));
}
/* The message body for one subscription. opts.salt and opts.asKeys are for the RFC's test vector only. */
export async function encrypt(plain, uaPublic, authSecret, opts = {}) {
  const asKeys = opts.asKeys || await crypto.subtle.generateKey({name: "ECDH", namedCurve: "P-256"}, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, {name: "ECDH", namedCurve: "P-256"}, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name: "ECDH", public: uaKey}, asKeys.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = opts.salt || randomBytes(16);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv: nonce}, key, concat(plain, new Uint8Array([2]))));
  // Header: salt, record size (4096), key id length, key id (our one-off public key).
  return concat(salt, new Uint8Array([0, 0, 16, 0, asPublic.length]), asPublic, ct);
}

/* Send one message. Returns the push service's status: 201 is accepted; 404 and 410 mean the subscription is gone. */
async function send(env, sub, payload, keys) {
  try {
    const body = await encrypt(te.encode(JSON.stringify(payload)), unb64url(sub.p256dh), unb64url(sub.auth));
    const res = await fetch(sub.endpoint, {method: "POST", body, headers: {
      Authorization: await vapidAuth(env, sub.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      TTL: "43200", Urgency: "normal", Topic: payload.tag}});
    return res.status;
  } catch (e) {
    return 0;
  }
}
/* What to write down after a send: delivered, gone, or one more failure. */
function settle(env, sub, status) {
  if (status === 404 || status === 410) return env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(sub.endpoint);
  if (status >= 200 && status < 300) return env.DB.prepare("UPDATE push_subs SET sent_at = ?, fails = 0 WHERE endpoint = ?").bind(now(), sub.endpoint);
  return env.DB.prepare("UPDATE push_subs SET fails = fails + 1 WHERE endpoint = ?").bind(sub.endpoint);
}

/* ------------------------------------------------------------------ the API */
function checkEndpoint(env, endpoint) {
  let u;
  try { u = new URL(String(endpoint || "")); } catch (e) { throw new HttpError(400, "bad_endpoint", "That isn't a push address."); }
  const test = !!env.PUSH_TEST_ORIGIN && u.origin === env.PUSH_TEST_ORIGIN; // local test runs only; never set in wrangler.jsonc
  if (!test && (u.protocol !== "https:" || u.port || u.username || u.password || !PUSH_HOST.test(u.hostname))) {
    throw new HttpError(400, "bad_endpoint", "That push service isn't one we know.");
  }
  if (u.href.length > 800) throw new HttpError(400, "bad_endpoint", "That push address is too long.");
  return u.href;
}
function checkKey(v, bytes, what) {
  let raw = null;
  try { raw = unb64url(String(v || "")); } catch (e) { raw = null; }
  if (!raw || raw.length !== bytes || (bytes === 65 && raw[0] !== 4)) throw new HttpError(400, "bad_keys", `The subscription's ${what} key isn't right.`);
  return b64url(raw);
}
const devicesOf = async (env, userId) => (await env.DB.prepare(
  "SELECT device, created_at, sent_at FROM push_subs WHERE user_id = ? ORDER BY created_at").bind(userId).all()).results
  .map(r => ({device: r.device, created: r.created_at, last: r.sent_at || null}));

export async function getKey(env) {
  return json({key: (await vapidKeys(env)).pub});
}

export async function listSubs(env, request, ctx) {
  const s = await requireSession(env, request, ctx);
  return json({devices: await devicesOf(env, s.user_id)});
}

export async function addSub(env, request, ctx) {
  const s = await requireSession(env, request, ctx);
  await rateLimit(env, "push-sub:" + s.user_id, 30, 3600);
  const body = await readJSON(request, 4096);
  const endpoint = checkEndpoint(env, body.endpoint);
  const keys = body.keys && typeof body.keys === "object" ? body.keys : {};
  const p256dh = checkKey(keys.p256dh, 65, "encryption"), auth = checkKey(keys.auth, 16, "auth");
  const device = deviceLabel(request.headers.get("User-Agent") || "");
  // A new subscription starts as checked now: its first alert is for a drop after this, not one you've already seen.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created_at, checked_at, device) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, fails = 0, device = excluded.device`)
      .bind(endpoint, s.user_id, p256dh, auth, now(), device),
    // A handful of devices each: the oldest goes.
    env.DB.prepare(`DELETE FROM push_subs WHERE user_id = ?1 AND endpoint NOT IN
       (SELECT endpoint FROM push_subs WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ${MAX_SUBS})`).bind(s.user_id)
  ]);
  return json({ok: true, devices: await devicesOf(env, s.user_id)});
}

export async function removeSub(env, request, ctx) {
  const s = await requireSession(env, request, ctx);
  const body = await readJSON(request, 4096);
  if (body.all === true) await env.DB.prepare("DELETE FROM push_subs WHERE user_id = ?").bind(s.user_id).run();
  else await env.DB.prepare("DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?").bind(s.user_id, String(body.endpoint || "").slice(0, 800)).run();
  return json({ok: true, devices: await devicesOf(env, s.user_id)});
}

export async function testPush(env, request, ctx) {
  const s = await requireSession(env, request, ctx);
  await rateLimit(env, "push-test:" + s.user_id, 6, 3600);
  const subs = (await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?").bind(s.user_id).all()).results;
  if (!subs.length) throw new HttpError(404, "no_alerts", "Alerts aren't on for any of your devices.");
  const keys = await vapidKeys(env), marks = [];
  let sent = 0;
  for (const sub of subs) {
    const st = await send(env, sub, {title: "Alerts are on", body: "You'll hear when something you like gets cheaper.", url: "/#deals", tag: "test"}, keys);
    marks.push(settle(env, sub, st));
    if (st >= 200 && st < 300) sent++;
  }
  await env.DB.batch(marks);
  return json({sent, devices: subs.length});
}

/* ------------------------------------------------------------------ after each price check (cron) */
/* docs/prices.json, written by the price check: {g: when, p: {key: [price, dept, "sizes in stock"]}}. Read in two steps,
   so a run with nobody to check never parses the whole file. */
let pricesCache = null;
async function priceFile(env) {
  const res = env.PRICES_API ? await fetch(env.PRICES_API) : await env.ASSETS.fetch(new Request("https://assets.local/prices.json"));
  if (!res.ok) return null;
  const text = await res.text();
  const m = /^\{"g":"([^"]{10,40})"/.exec(text);
  const at = m ? Math.floor(Date.parse(m[1]) / 1000) : 0;
  return at ? {g: m[1], at, text} : null;
}
function pricesOf(file) {
  if (!pricesCache || pricesCache.g !== file.g) pricesCache = {g: file.g, p: (JSON.parse(file.text) || {}).p || {}};
  return pricesCache.p;
}
async function ownerSizes(env) {
  try {
    const res = await env.ASSETS.fetch(new Request("https://assets.local/data.json"));
    return res.ok ? ((await res.json()) || {}).sizes || null : null;
  } catch (e) { return null; }
}
const gbp = n => "£" + (Number.isInteger(n) ? String(n) : n.toFixed(2));
function shortName(f) {
  const brand = String(f.b || "").trim(), name = String(f.n || "").split(",")[0].trim();
  const core = brand && name.toLowerCase().startsWith(brand.toLowerCase()) ? name.slice(brand.length).trim() : name;
  return `${brand} ${core}`.trim().slice(0, 60) || "A piece you like";
}
const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; } };

/* The drops worth telling one person about, biggest first. */
export function dropsFor(rows, sent, p, sizes) {
  const told = new Map(sent.map(r => [r.item, r]));
  const out = [];
  for (const r of rows) {
    const cur = p[r.item];
    const price = Array.isArray(cur) ? cur[0] : cur;
    if (typeof price !== "number" || !(price > 0)) continue;
    const e = parse(r.v, null);
    if (!e || !e.f || e.bought || e.own || e.s === "nope" || e.s === "no") continue;
    if (!(e.s === "love" || e.s === "like" || e.save || e.more)) continue;
    // Still in your size? (Pieces the price check has no size list for count as yes, as they do on the site.)
    if (Array.isArray(cur) && cur[2] && sizes) {
      const it = {role: e.f.r, dept: cur[1] === "w" || cur[1] === "u" ? cur[1] : "m", sizes: String(cur[2]).split(" ").filter(Boolean)};
      if (it.role && !E.sizeOk(it, sizes)) continue;
    }
    // Against the price you last saw it at; or, if you haven't looked since the last alert, the price that alert named.
    let base = typeof e.lp === "number" && e.lp > 0 ? e.lp : (typeof e.f.p === "number" && e.f.p > 0 ? e.f.p : null);
    const prev = told.get(r.item);
    if (prev && (base == null || prev.at >= (Date.parse(e.st || "") / 1000 || 0))) base = base == null ? prev.price : Math.min(base, prev.price);
    if (base == null) continue;
    const off = Math.round((base - price) * 100) / 100;
    if (off >= Math.max(MIN_DROP, base * MIN_PCT)) out.push({k: r.item, was: base, now: price, off, name: shortName(e.f), loved: e.s === "love"});
  }
  return out.sort((a, b) => (b.loved - a.loved) || (b.off / b.was - a.off / a.was) || a.k.localeCompare(b.k));
}

export function dropMessage(drops) {
  const top = drops[0], more = drops.length - 1;
  const pct = Math.round(top.off / top.was * 100);
  return {title: more ? `${drops.length} pieces you like are cheaper` : `Cheaper: ${top.name}`,
    body: more ? `${top.name} is ${gbp(top.now)}, down from ${gbp(top.was)}, and ${more} more.` : `Now ${gbp(top.now)}, down from ${gbp(top.was)} (${pct}% off).`,
    url: more ? "/#deals&sort=drop" : "/#item=" + encodeURIComponent(top.k), tag: "pricedrop"};
}

/* Each run takes the few people with alerts on who haven't been checked against today's prices yet. */
export async function checkDrops(env) {
  const file = await priceFile(env);
  if (!file) return {users: 0, sent: 0};
  const users = (await env.DB.prepare(`SELECT s.user_id AS id, MIN(s.checked_at) AS c, u.role, u.cfg, u.brief FROM push_subs s JOIN users u ON u.id = s.user_id
     WHERE s.fails < 5 GROUP BY s.user_id HAVING c < ? ORDER BY c LIMIT ?`).bind(file.at, RUN_USERS).all()).results;
  if (!users.length) return {users: 0, sent: 0};
  const p = {at: file.at, p: pricesOf(file)};
  const keys = await vapidKeys(env);
  let sent = 0, fallback;
  for (const u of users) {
    if (sent >= RUN_SENDS) break;
    const [rows, told, subs] = await env.DB.batch([
      env.DB.prepare(`SELECT item, v FROM entries WHERE user_id = ? AND (s IN ('love', 'like') OR json_extract(v, '$.save') = 1 OR json_extract(v, '$.more') = 1)`).bind(u.id),
      env.DB.prepare("SELECT item, price, at FROM push_sent WHERE user_id = ?").bind(u.id),
      env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ? AND fails < 5").bind(u.id)
    ]);
    if (u.role === "owner" && fallback === undefined) fallback = await ownerSizes(env);
    const sizes = E.sizesFrom(parse(u.cfg, {}).profile, parse(u.brief, null), u.role === "owner" ? fallback : null);
    const drops = dropsFor(rows.results, told.results, p.p, sizes);
    const marks = [env.DB.prepare("UPDATE push_subs SET checked_at = ? WHERE user_id = ?").bind(p.at, u.id)];
    if (drops.length && subs.results.length) {
      const msg = dropMessage(drops);
      let ok = 0;
      for (const sub of subs.results) {
        const st = await send(env, sub, msg, keys);
        marks.push(settle(env, sub, st));
        sent++;
        if (st >= 200 && st < 300) ok++;
      }
      // What each piece cost when we told you, so the same drop isn't sent twice: only a further one.
      if (ok) for (const d of drops.slice(0, 40)) marks.push(env.DB.prepare(`INSERT INTO push_sent (user_id, item, price, at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, item) DO UPDATE SET price = excluded.price, at = excluded.at`).bind(u.id, d.k, d.now, now()));
    }
    await env.DB.batch(marks);
  }
  return {users: users.length, sent};
}
