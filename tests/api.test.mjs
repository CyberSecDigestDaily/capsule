// End-to-end API tests against `wrangler dev` (local D1). Run with tests/run-api.sh, or:
//   npx wrangler dev --var INVITE_HASHES:<h> --var OWNER_INVITE_HASH:<h> --var REVIEW_HASHES:<h2>  then  node tests/api.test.mjs
// Each "device" keeps its own cookie jar; passkeys are software authenticators making real signatures.
import {SoftAuthenticator} from "./softauthn.mjs";

const BASE = process.argv[2] || "http://localhost:8787";
const ORIGIN = BASE;
const INVITE = process.env.TEST_INVITE || "test-invite-0123456789abcdef";
const REVIEW = process.env.TEST_REVIEW || "test-review-key-0123456789abcdefghijklmnopqrstuv";
let passed = 0, failed = 0;
const ok = (cond, name, extra) => { if (cond) { passed++; console.log("  ✓ " + name); } else { failed++; console.log("  ✗ " + name + (extra ? " — " + JSON.stringify(extra).slice(0, 400) : "")); } };
const section = s => console.log("\n" + s);

class Device {
  constructor(name) { this.name = name; this.cookie = null; }
  async req(method, path, body, opts = {}) {
    const headers = Object.assign({}, opts.headers);
    if (body !== undefined && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (method !== "GET" && !("Origin" in headers)) headers.Origin = ORIGIN;
    if (headers.Origin === null) delete headers.Origin;
    if (this.cookie) headers.Cookie = this.cookie;
    headers["User-Agent"] = opts.ua || "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
    const res = await fetch(BASE + path, {method, headers, body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)), redirect: "manual"});
    const sc = res.headers.get("set-cookie");
    if (sc) { const m = /__Host-capsule=([^;]*)/.exec(sc); if (m) this.cookie = m[1] ? "__Host-capsule=" + m[1] : null; }
    let data = null;
    const text = await res.text();
    try { data = JSON.parse(text); } catch (e) { data = text; }
    return {status: res.status, data, headers: res.headers};
  }
  get = (p, o) => this.req("GET", p, undefined, o);
  post = (p, b, o) => this.req("POST", p, b === undefined ? {} : b, o);
  patch = (p, b, o) => this.req("PATCH", p, b, o);
  del = (p, o) => this.req("DELETE", p, {}, o);
}

async function signUp(dev, authr, handle, invite, brief, where, tweak) {
  const o = await dev.post("/api/auth/register/options", {handle, invite, where});
  if (o.status !== 200) return o;
  const cred = await authr.create(o.data.options, ORIGIN, tweak);
  return dev.post("/api/auth/register/verify", {flow: o.data.flow, credential: cred, name: "Test phone", brief});
}
const PROTON = "50726f74-6f6e-5061-7373-50726f746f6e", HELLO = "08987058-cadc-4b81-b6e1-30de50dcbe96";
async function signIn(dev, authr) {
  const o = await dev.post("/api/auth/login/options");
  const a = await authr.get(o.data.options, ORIGIN);
  return dev.post("/api/auth/login/verify", {flow: o.data.flow, credential: a});
}


// Price-drop alerts: a browser's push keys, and reading a message the way the browser would (RFC 8291 / RFC 8292).
const PUSH = process.env.PUSH_MOCK || "http://127.0.0.1:8797";
const te = new TextEncoder();
async function browserKeys() {
  const keys = await crypto.subtle.generateKey({name: "ECDH", namedCurve: "P-256"}, true, ["deriveBits"]);
  return {keys, pub: new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)), auth: crypto.getRandomValues(new Uint8Array(16))};
}
async function readPush(msg, ua) {
  const buf = Buffer.from(msg.body, "base64url");
  const salt = buf.subarray(0, 16), idlen = buf[20], asPub = buf.subarray(21, 21 + idlen), ct = buf.subarray(21 + idlen);
  const asKey = await crypto.subtle.importKey("raw", asPub, {name: "ECDH", namedCurve: "P-256"}, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name: "ECDH", public: asKey}, ua.keys.privateKey, 256));
  const hk = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({name: "HKDF", hash: "SHA-256", salt, info},
    await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const ikm = await hk(ua.auth, shared, Buffer.concat([te.encode("WebPush: info\0"), ua.pub, asPub]), 32);
  const cek = await hk(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16), nonce = await hk(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const pt = new Uint8Array(await crypto.subtle.decrypt({name: "AES-GCM", iv: nonce}, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), ct));
  let end = pt.length - 1;
  while (end > 0 && pt[end] === 0) end--;
  return JSON.parse(new TextDecoder().decode(pt.subarray(0, end)));
}
async function vapidOk(header, key) {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header || "");
  if (!m || m[4] !== key) return false;
  const claims = JSON.parse(Buffer.from(m[2], "base64url").toString("utf8"));
  const pub = await crypto.subtle.importKey("raw", Buffer.from(m[4], "base64url"), {name: "ECDSA", namedCurve: "P-256"}, false, ["verify"]);
  return claims.aud === new URL(PUSH).origin && claims.exp > Date.now() / 1000 && /^(https:|mailto:)/.test(claims.sub) &&
    crypto.subtle.verify({name: "ECDSA", hash: "SHA-256"}, pub, Buffer.from(m[3], "base64url"), te.encode(m[1] + "." + m[2]));
}
const pushLog = async () => (await fetch(PUSH + "/log")).json();
async function newMessages(before, wait = 4000) {
  for (const end = Date.now() + wait; Date.now() < end; await new Promise(r => setTimeout(r, 150))) {
    const log = await pushLog();
    if (log.length > before) return log.slice(before);
  }
  return [];
}
const setPrices = (p, ahead = 60) => fetch(PUSH + "/prices.json", {method: "PUT", body: JSON.stringify({g: new Date(Date.now() + ahead * 1000).toISOString(), p})});
// The every-15-minutes schedule, at midday UTC (alerts only go out in the day).
async function runSchedule() {
  const noon = new Date();
  noon.setUTCHours(12, 0, 0, 0);
  const r = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("*/15 * * * *")}&time=${noon.getTime()}&format=json`);
  return r.status;
}

const phone = new Device("phone"), desk = new Device("desk"), stranger = new Device("stranger");
const key = new SoftAuthenticator(-7);

section("Basics");
let r = await phone.get("/api/health");
ok(r.status === 200 && r.data.ok, "health");
r = await phone.get("/api/me");
ok(r.status === 200 && r.data.user === null, "signed out at first");
ok(/no-store/.test(r.headers.get("cache-control") || ""), "API responses aren't cached");
ok(/frame-ancestors 'none'/.test(r.headers.get("content-security-policy") || ""), "API sends a CSP");
r = await phone.get("/");
ok(r.status === 200 && /script-src 'self'/.test(r.headers.get("content-security-policy") || ""), "page gets the strict CSP");

section("Weather for outfits");
r = await phone.get("/api/weather?lat=54.66&lon=-5.68");
ok(r.status === 200 && r.data.lat === 54.7 && r.data.lon === -5.7, "a picked place is rounded to about 10 km", r.data && {lat: r.data.lat, lon: r.data.lon});
const wx0 = r.data && r.data.days && r.data.days[0];
ok(wx0 && wx0.tmax === 7.2 && wx0.pop === 85 && wx0.rainFrom === 14 && r.data.days.length === 2, "today and tomorrow, with when the rain starts", wx0);
ok(!/no-store/.test(r.headers.get("cache-control") || "") && /max-age/.test(r.headers.get("cache-control") || ""), "the forecast can be cached a little");
r = await phone.get("/api/weather");
ok(r.status === 200 && (r.data.none === true || (Array.isArray(r.data.days) && r.data.from === "connection")), "no place: the connection's rough location, or none", r.data);
r = await phone.get("/api/weather?lat=123&lon=0");
ok(r.status === 400, "off the map is refused");
r = await phone.get("/api/place?q=Bangor");
ok(r.status === 200 && r.data.places.length === 2 && r.data.places[0].area === "Northern Ireland" && r.data.places[0].lat === 54.7, "towns to pick from, rounded", r.data);
r = await phone.get("/api/place?q=" + encodeURIComponent("<script>"));
ok(r.status === 400, "a town search must be a name");

section("Invite-only sign-up");
r = await stranger.post("/api/auth/register/options", {handle: "someone", invite: "nope-nope-nope-nope-nope"});
ok(r.status === 403 && r.data.error === "invite_needed", "no valid invite, no account", r.data);
r = await stranger.post("/api/auth/register/options", {handle: "someone"});
ok(r.status === 403, "missing invite refused");
const brief = {colours: {olive: "love", white: "no"}, styles: ["workwear"], caps: {tee: 50}, junk: "dropped", categories: ["tees", "knitwear"]};
r = await stranger.post("/api/auth/register/options", {handle: "where-test", invite: INVITE});
const sel0 = r.data.options && r.data.options.authenticatorSelection;
ok(r.status === 200 && sel0 && !sel0.authenticatorAttachment && !r.data.options.hints && sel0.residentKey === "required", "default: no attachment or hints, so a password manager extension can answer", r.data.options);
r = await stranger.post("/api/auth/register/options", {handle: "where-test", invite: INVITE, where: "device"});
ok(r.data.options.authenticatorSelection.authenticatorAttachment === "platform" && r.data.options.hints[0] === "client-device", "this device: platform authenticator", r.data.options);
r = await stranger.post("/api/auth/register/options", {handle: "where-test", invite: INVITE, where: "phone"});
ok(r.data.options.authenticatorSelection.authenticatorAttachment === "cross-platform" && r.data.options.hints.includes("hybrid"), "phone or key: QR code first", r.data.options);
r = await stranger.post("/api/auth/register/options", {handle: "where-test", invite: INVITE, where: "<script>"});
ok(!r.data.options.authenticatorSelection.authenticatorAttachment, "unknown places fall back to the default");
r = await signUp(phone, key, "don", INVITE, brief, "manager", {aaguid: PROTON});
ok(r.status === 200 && r.data.user && r.data.user.owner === true, "owner invite makes the owner account", r.data);
ok(r.data.provider === "Proton Pass", "says which password manager holds the passkey", r.data.provider);
ok(Array.isArray(r.data.recoveryCodes) && r.data.recoveryCodes.length === 10, "ten recovery codes");
r = await signUp(stranger, new SoftAuthenticator(-7), "other", INVITE);
ok(r.status === 403, "an invite works once", r.data);
r = await phone.get("/api/me");
ok(r.data.user && r.data.user.handle === "don" && r.data.user.owner, "me after sign-up");

section("Sync");
r = await phone.get("/api/state?since=0");
ok(r.status === 200 && r.data.brief && r.data.brief.colours.olive === "love" && !("junk" in r.data.brief), "brief saved at sign-up, unknown keys dropped", r.data.brief);
const t1 = new Date(Date.now() - 60000).toISOString(), t2 = new Date().toISOString();
const snap = {b: "Universal Works", n: "Bakers Jacket, olive", r: "jacket", u: "https://universalworks.com/products/bakers-jacket", i: "https://cdn.shopify.com/x.jpg", p: 170, tr: ["r:jacket", "c:olive", "st:workwear"]};
r = await phone.post("/api/state", {since: 0, entries: {
  "universalworks.com/products/bakers-jacket": {t: t1, s: "love", why: ["colour", "bogus"], f: snap},
  "BAD KEY!": {t: t1, s: "love"},
  "example.com/products/x": {t: t1, s: "explode", save: 1}
}, cfg: {counts: {tees: 4, nonsense: 9}, caps: {tee: 50}, theme: "dark", reach: 88, t: t1}});
ok(r.status === 200, "post state");
const e1 = r.data.entries["universalworks.com/products/bakers-jacket"];
ok(e1 && e1.s === "love" && e1.why.join() === "colour" && e1.f.tr.length === 3, "entry stored and cleaned", e1);
ok(!r.data.entries["BAD KEY!"], "bad keys dropped");
ok(r.data.entries["example.com/products/x"] && !r.data.entries["example.com/products/x"].s && r.data.entries["example.com/products/x"].save === 1, "unknown states dropped, flags kept");
ok(r.data.cfg && r.data.cfg.counts.tees === 4 && !("nonsense" in r.data.cfg.counts) && r.data.cfg.reach === 88, "settings cleaned", r.data.cfg);
const rev1 = r.data.rev;
r = await phone.post("/api/state", {since: rev1, entries: {"universalworks.com/products/bakers-jacket": {t: new Date(Date.now() - 3600000).toISOString(), s: "nope"}}});
ok(!r.data.entries["universalworks.com/products/bakers-jacket"], "an older change doesn't win");
r = await phone.post("/api/state", {since: rev1, entries: {"universalworks.com/products/bakers-jacket": {t: t2, s: "nope", why: ["fit"]}}});
ok(r.data.entries["universalworks.com/products/bakers-jacket"] && r.data.entries["universalworks.com/products/bakers-jacket"].s === "nope", "a newer change wins");
r = await phone.post("/api/state", {since: 0, entries: {"example.com/products/y": {t: new Date(Date.now() + 9 * 864e5).toISOString(), s: "love"}}});
ok(Date.parse(r.data.entries["example.com/products/y"].t) <= Date.now() + 864e5, "far-future timestamps are pulled back");
// Another device that hadn't heard about a "not for me" sends a quieter, newer update for the same piece (shown, opened):
// the server merges it, so the deliberate tap survives and the counters still add up.
const tN = new Date(Date.now() - 5000).toISOString();
r = await phone.post("/api/state", {since: 0, entries: {"example.com/products/z": {t: tN, et: tN, s: "nope", why: ["colour"], f: snap}}});
ok(r.data.entries["example.com/products/z"].s === "nope", "a not-for-me is stored");
r = await phone.post("/api/state", {since: 0, entries: {"example.com/products/z": {t: new Date().toISOString(), shownTotal: 4, open: 1, sd: "2026-11-23"}}});
const zz = r.data.entries["example.com/products/z"];
ok(zz && zz.s === "nope" && zz.why && zz.why[0] === "colour" && zz.shownTotal === 4 && zz.open === 1, "a quiet update from another device can't undo it", zz);
r = await phone.post("/api/state", {since: 0, entries: {"example.com/products/z": {t: new Date(Date.now() + 1000).toISOString(), et: new Date(Date.now() + 1000).toISOString()}}});
ok(!r.data.entries["example.com/products/z"].s, "but a newer deliberate undo does", r.data.entries["example.com/products/z"]);
// The Dec 2026 sync loop: the server had a piece seen this morning at £99.95; the phone tapped "too pricey" at £69.97 the
// same day. The server kept its own price, the phone kept its own, and they passed it back and forth for ever.
{
  const K = "example.com/products/loop", seenAt = new Date(Date.now() - 7200000).toISOString(), tap = new Date(Date.now() - 60000).toISOString();
  await phone.post("/api/state", {since: 0, entries: {[K]: {t: seenAt, sd: "2026-12-13", st: seenAt, shownTotal: 2, shown: 2, lp: 99.95}}});
  const before = (await phone.get("/api/state?since=0")).data.rev;
  r = await phone.post("/api/state", {since: before, entries: {[K]: {t: tap, et: tap, pricey: 1, sd: "2026-12-13", st: tap, shownTotal: 2, shown: 2, lp: 69.97, cool: "2027-01-12"}}});
  const got = r.data.entries[K];
  ok(got && got.lp === 69.97 && got.cool === "2027-01-12" && got.pricey === 1 && got.st === tap, "a same-day 'too pricey' keeps its price and rest on the server", got);
  // The phone sends exactly what came back: nothing changes and no new revision (no ping-pong).
  const rev2 = r.data.rev;
  r = await phone.post("/api/state", {since: rev2, entries: {[K]: got}});
  ok(r.data.rev === rev2 && !r.data.entries[K], "sending the agreed copy back changes nothing", {rev: r.data.rev, rev2, e: r.data.entries[K]});
}
r = await phone.post("/api/state", {since: 0, cfgPatch: {"closet.cab12cd": "chino|navy|Navy chinos", "closet.cbad999": "rocket|navy|x", "closet.cxyz123": "tee|neon|<b>tee</b>", "closet.c11aa22": "boot|brown|Docs <script>"}});
ok(r.data.cfg.closet && r.data.cfg.closet.cab12cd === "chino|navy|Navy chinos" && !r.data.cfg.closet.cbad999 && !r.data.cfg.closet.cxyz123, "wardrobe items saved; unknown kinds and colours dropped", r.data.cfg.closet);
ok(r.data.cfg.closet.c11aa22 === "boot|brown|Docs script", "names can't carry markup", r.data.cfg.closet.c11aa22);

section("Origin and auth checks");
r = await phone.post("/api/state", {since: 0}, {headers: {Origin: "https://evil.example"}});
ok(r.status === 403 && r.data.error === "bad_origin", "foreign Origin refused");
r = await phone.post("/api/state", {since: 0}, {headers: {Origin: null}});
ok(r.status === 403, "missing Origin refused");
r = await phone.post("/api/state", {since: 0}, {headers: {Origin: null, Authorization: "Bearer anything-at-all-anything-at-all"}});
ok(r.status === 403 && r.data.error === "bad_origin", "a bearer header doesn't skip the Origin check outside the review", r.data);
r = await phone.req("POST", "/api/state", "since=0", {headers: {"Content-Type": "application/x-www-form-urlencoded"}});
ok(r.status === 415, "form posts refused");
r = await stranger.get("/api/state?since=0");
ok(r.status === 401, "state needs a session");

section("Link another device");
r = await phone.post("/api/me/link");
ok(r.status === 200 && /^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(r.data.code), "link code while fresh", r.data);
const code = r.data.code;
r = await desk.post("/api/auth/link", {code: code.toLowerCase().replace("-", " ")});
ok(r.status === 200 && r.data.user.handle === "don", "desk signs in with the code (any case, spaces)");
r = await stranger.post("/api/auth/link", {code});
ok(r.status === 400, "a link code works once");
r = await desk.get("/api/state?since=0");
ok(r.status === 200 && r.data.entries["universalworks.com/products/bakers-jacket"], "desk sees the phone's reactions");
r = await desk.post("/api/me/link");
ok(r.status === 200, "a just-linked device counts as fresh for 15 minutes, like a passkey sign-in");

section("About you (profile) travels as settings patches");
r = await phone.post("/api/state", {since: 0, cfgPatch: {"profile.height": 183, "profile.weight": 86.2, "profile.build": "middle|broad|nonsense", "profile.chest": 999, "profile.fit": "regular", "profile.evil": "x"}});
ok(r.status === 200 && r.data.cfg.profile && r.data.cfg.profile.height === 183 && r.data.cfg.profile.weight === 86.2 && r.data.cfg.profile.build === "middle|broad" && r.data.cfg.profile.fit === "regular", "profile saved and cleaned", r.data.cfg.profile);
ok(!("chest" in r.data.cfg.profile) && !("evil" in r.data.cfg.profile), "out-of-range and unknown fields dropped", r.data.cfg.profile);
r = await phone.post("/api/state", {since: 0, cfgPatch: {"profile.weight": null, "profile.avoid": "wool|synthetic"}});
ok(!("weight" in r.data.cfg.profile) && r.data.cfg.profile.height === 183 && r.data.cfg.profile.avoid === "wool|synthetic", "a profile patch removes and adds without touching the rest", r.data.cfg.profile);

section("Settings patches from two devices combine");
r = await phone.post("/api/state", {since: 0, cfgPatch: {"owned.s3": 1, "explore": 0.33, "rules": "hard", "evil": 1, "owned.<x>": 1}});
ok(r.status === 200 && r.data.cfg.owned.s3 === 1 && r.data.cfg.explore === 0.33 && r.data.cfg.rules === "hard" && !("evil" in r.data.cfg), "phone's patch applied, bad paths ignored", r.data.cfg);
ok(r.data.cfg.counts.tees === 4, "earlier settings kept");
r = await desk.post("/api/state", {since: 0, cfgPatch: {"pins.c:olive": 1.5, "owned.s5": 0}});
ok(r.data.cfg.owned.s3 === 1 && r.data.cfg.owned.s5 === 0 && r.data.cfg.pins["c:olive"] === 1.5, "desk's patch adds to the phone's instead of replacing it", r.data.cfg);
r = await phone.post("/api/state", {since: 0, cfgPatch: {"pins.c:olive": null, "explore": 9}});
ok(!("c:olive" in r.data.cfg.pins) && r.data.cfg.explore === 0.2, "null removes a key; out-of-range values fall back", r.data.cfg);

section("Passkey sign-in on a third device");
const tablet = new Device("tablet");
r = await tablet.post("/api/auth/login/options", {where: "phone"});
ok(r.status === 200 && r.data.options.hints && r.data.options.hints[0] === "hybrid", "sign in with a phone: QR code first", r.data.options);
r = await signIn(tablet, key);
ok(r.status === 200 && r.data.user.handle === "don" && r.data.user.owner, "discoverable passkey sign-in");

section("A second passkey in another place, then removing one");
r = await phone.post("/api/me/passkeys/options", {where: "device"});
ok(r.status === 200 && r.data.options.authenticatorSelection.authenticatorAttachment === "platform" && r.data.options.excludeCredentials.length === 1, "add-a-passkey options, existing one excluded", r.data);
const key2 = new SoftAuthenticator(-7);
const cred2 = await key2.create(r.data.options, ORIGIN, {aaguid: HELLO});
r = await phone.post("/api/me/passkeys/verify", {flow: r.data.flow, credential: cred2, name: "Firefox on Windows"});
ok(r.status === 200 && r.data.provider === "Windows Hello", "second passkey added in Windows Hello", r.data);
r = await phone.get("/api/me/passkeys");
ok(r.data.passkeys.length === 2 && r.data.passkeys.some(p => p.provider === "Proton Pass") && r.data.passkeys.some(p => p.provider === "Windows Hello"), "passkeys list where each one lives", r.data.passkeys);
const helloId = r.data.passkeys.find(p => p.provider === "Windows Hello").id;
r = await phone.del("/api/me/passkeys/" + encodeURIComponent(helloId));
ok(r.status === 200, "remove one passkey", r.data);
r = await phone.get("/api/me/passkeys");
ok(r.data.passkeys.length === 1 && r.data.passkeys[0].provider === "Proton Pass", "the other one stays");
r = await phone.del("/api/me/passkeys/" + encodeURIComponent(r.data.passkeys[0].id));
ok(r.status === 400 && r.data.error === "last_passkey", "can't remove the last passkey", r.data);

section("Invites made on the site");
r = await stranger.post("/api/invites");
ok(r.status === 401, "signed out: no invites");
r = await phone.post("/api/invites");
ok(r.status === 200 && /^[A-Za-z0-9_-]{24}$/.test(r.data.code) && r.data.expires > Date.now() / 1000 + 13 * 86400, "the owner makes an invite: shown once, 14 days", r.data);
const inv2 = r.data.code;
r = await phone.post("/api/invites");
const inv3 = r.data.code;
r = await phone.get("/api/invites");
ok(r.status === 200 && r.data.invites.length === 2 && r.data.invites.every(x => /^[0-9a-f]{16}$/.test(x.id) && !x.used && !("code" in x)), "listed by fingerprint, never the code", r.data);
const friend = new Device("friend"), fkey = new SoftAuthenticator(-7);
r = await signUp(friend, fkey, "pal", inv2, {v: 2, dept: ["w", "x", "m", "w"], colours: {navy: "love"}, cuts_no: ["boxy", "rocket", "bodycon"], contexts: ["office"],
  sizes: {dress: "10", wtop: "S", shoe: "UK 5", evil: "<b>"}, styles: ["alt", "party"], brands_love: ["Oh Polly"]});
ok(r.status === 200 && r.data.user && r.data.user.owner === false, "a friend joins with it, as a member, not an owner", r.data);
r = await friend.get("/api/state?since=0");
ok(r.data.brief && r.data.brief.cuts_no && r.data.brief.cuts_no.join() === "boxy,bodycon" && r.data.brief.contexts[0] === "office", "their own brief from the questions", r.data.brief);
ok(r.data.brief.v === 2 && r.data.brief.dept.join() === "w,m" && r.data.brief.sizes.dress === "10" && r.data.brief.sizes.wtop === "S" && !("evil" in r.data.brief.sizes),
  "a v2 brief keeps who they shop for and womenswear sizes (and nothing else)", r.data.brief);
r = await friend.post("/api/state", {since: 0, cfgPatch: {"profile.dress": 10, "profile.wtop": "S", "profile.height": 157, "profile.junk": 1}});
ok(r.data.cfg.profile.dress === 10 && r.data.cfg.profile.wtop === "S" && r.data.cfg.profile.height === 157 && !("junk" in r.data.cfg.profile), "dress size and letters in About you", r.data.cfg.profile);
r = await signUp(stranger, new SoftAuthenticator(-7), "again", inv2);
ok(r.status === 403, "each invite works once");
r = await friend.post("/api/invites");
ok(r.status === 403 && r.data.error === "not_owner", "members can't make invites", r.data);
r = await friend.get("/api/invites");
ok(r.status === 403, "or list them");
r = await phone.get("/api/invites");
const open3 = r.data.invites.find(x => !x.used);
ok(r.data.members === 1 && r.data.invites.some(x => x.used), "the used one shows as used", r.data);
r = await friend.del("/api/invites/" + open3.id);
ok(r.status === 403, "members can't cancel the owner's invites");
r = await phone.del("/api/invites/" + open3.id);
ok(r.status === 200, "the owner cancels one");
r = await stranger.post("/api/auth/register/options", {handle: "late", invite: inv3});
ok(r.status === 403, "a cancelled invite no longer works");
r = await friend.get("/api/review", {headers: {Authorization: "Bearer " + REVIEW}});
ok(r.status === 200 && r.data.owner === "don", "the review still reads only the owner's account");

section("Claude's review");
r = await stranger.get("/api/review");
ok(r.status === 401, "review needs the key");
r = await stranger.get("/api/review", {headers: {Authorization: "Bearer wrong-wrong-wrong-wrong-wrong-wrong-wrong"}});
ok(r.status === 401, "wrong key refused");
r = await stranger.get("/api/review", {headers: {Authorization: "Bearer " + REVIEW}});
ok(r.status === 200 && r.data.owner === "don" && Array.isArray(r.data.ranked), "review reads the owner's account", r.data && r.data.message);
ok(r.data.recent && r.data.recent.length >= 1, "recent reactions included");
ok(r.data.profile && Array.isArray(r.data.profile.likes), "profile summary included");
ok(r.data.ranked.length > 0 && typeof r.data.ranked[0].pct === "number", "ranked pieces with match %", r.data.ranked && r.data.ranked[0]);
r = await stranger.post("/api/review/note", {kind: "weekly", body: "You leaned into olive and waffle this week."}, {headers: {Authorization: "Bearer " + REVIEW, Origin: null}});
ok(r.status === 200, "review leaves a note");
r = await phone.get("/api/me/notes");
ok(r.data.notes && r.data.notes[0] && /olive/.test(r.data.notes[0].body), "note shows on the account");

section("Price-drop alerts");
r = await phone.get("/api/push/key");
const vapid = r.data && r.data.key;
ok(r.status === 200 && Buffer.from(vapid || "", "base64url").length === 65, "the server's public key for push, made on first use", r.data);
r = await phone.get("/api/push/key");
ok(r.data.key === vapid, "and kept");
const ua = await browserKeys(), subOf = (endpoint, u) => ({endpoint, keys: {p256dh: Buffer.from(u.pub).toString("base64url"), auth: Buffer.from(u.auth).toString("base64url")}});
r = await stranger.post("/api/push/sub", subOf(PUSH + "/push/x", ua));
ok(r.status === 401, "alerts need an account");
r = await phone.post("/api/push/sub", subOf("https://evil.example/push/1", ua));
ok(r.status === 400 && r.data.error === "bad_endpoint", "only the browsers' push services", r.data);
r = await phone.post("/api/push/sub", {endpoint: PUSH + "/push/phone", keys: {p256dh: "AAAA", auth: "BBBB"}});
ok(r.status === 400 && r.data.error === "bad_keys", "keys are checked", r.data);
r = await phone.post("/api/push/sub", subOf(PUSH + "/push/phone", ua), {headers: {Origin: "https://evil.example"}});
ok(r.status === 403, "same-origin only");
r = await phone.post("/api/push/sub", subOf(PUSH + "/push/phone", ua));
ok(r.status === 200 && r.data.devices.length === 1 && r.data.devices[0].device, "alerts on for the phone", r.data);
let before = (await pushLog()).length;
r = await phone.post("/api/push/test");
ok(r.status === 200 && r.data.sent === 1, "a test alert", r.data);
let msgs = await newMessages(before);
ok(msgs.length === 1 && msgs[0].path === "/push/phone" && msgs[0].headers.encoding === "aes128gcm" && msgs[0].headers.ttl, "sent encrypted, with a time to live", msgs[0] && msgs[0].headers);
ok(msgs[0] && await vapidOk(msgs[0].headers.authorization, vapid), "signed with the server's key, for that push service only");
let said = msgs[0] ? await readPush(msgs[0], ua) : {};
ok(said.title === "Alerts are on" && said.url === "/#deals", "the browser can read it", said);

// Three pieces: a loved one that drops £20, a liked one that drops 50p, one passed on that drops too.
const snapA = {b: "Universal Works", n: "Universal Works Bakers Jacket, Olive", r: "jacket", u: "https://shop.example/products/alert-a", p: 120, tr: ["c:olive", "r:jacket"]};
const tA = new Date().toISOString();
r = await phone.post("/api/state", {since: 0, entries: {
  "shop.example/products/alert-a": {t: tA, et: tA, s: "love", lp: 100, f: snapA},
  "shop.example/products/alert-b": {t: tA, et: tA, s: "like", lp: 50, f: Object.assign({}, snapA, {n: "Tee", r: "tee"})},
  "shop.example/products/alert-c": {t: tA, et: tA, s: "nope", lp: 100, f: snapA}}});
ok(r.status === 200, "reactions saved");
await setPrices({"shop.example/products/alert-a": [80, "m", "S M L XL XXL"], "shop.example/products/alert-b": [49.5, "m", "L"], "shop.example/products/alert-c": [50, "m", "L"]});
before = (await pushLog()).length;
ok(await runSchedule() === 200, "the schedule runs");
msgs = await newMessages(before);
said = msgs[0] ? await readPush(msgs[0], ua) : {};
ok(msgs.length === 1 && said.title === "Cheaper: Universal Works Bakers Jacket" && said.body === "Now £80, down from £100 (20% off)." &&
  said.url === "/#item=shop.example%2Fproducts%2Falert-a", "one alert, for the loved piece's real drop", said);
before = (await pushLog()).length;
await runSchedule();
msgs = await newMessages(before, 1200);
ok(msgs.length === 0, "checked once per price update");
await setPrices({"shop.example/products/alert-a": [80, "m", "S M L XL XXL"]}, 120);
await runSchedule();
msgs = await newMessages(before, 1200);
ok(msgs.length === 0, "the same drop isn't sent twice");
await setPrices({"shop.example/products/alert-a": [70, "m", "S M XXL"]}, 180);
await runSchedule();
msgs = await newMessages(before, 1200);
ok(msgs.length === 0, "nor once your size has sold out");
await setPrices({"shop.example/products/alert-a": [70, "m", "M L"]}, 240);
await runSchedule();
msgs = await newMessages(before);
said = msgs[0] ? await readPush(msgs[0], ua) : {};
ok(msgs.length === 1 && said.body === "Now £70, down from £80 (13% off).", "a further drop is, from the price we last told you", said);
r = await phone.post("/api/push/sub", subOf(PUSH + "/push/gone", await browserKeys()), {ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"});
ok(r.status === 200 && r.data.devices.length === 2, "a second device");
r = await phone.post("/api/push/test");
ok(r.data.sent === 1 && r.data.devices === 2, "a browser that dropped its subscription doesn't count", r.data);
r = await phone.get("/api/push/sub");
ok(r.data.devices.length === 1, "and is forgotten", r.data);
r = await phone.get("/api/me/export");
ok(r.data.alerts && r.data.alerts.devices.length === 1 && r.data.alerts.told.some(x => x.piece === "shop.example/products/alert-a" && x.price === 70), "alerts are in the export", r.data.alerts);
r = await phone.req("DELETE", "/api/push/sub", {endpoint: PUSH + "/push/phone"});
ok(r.status === 200 && r.data.devices.length === 0, "alerts off for the phone", r.data);

section("Export, sessions, sign out");
r = await phone.get("/api/me/export");
ok(r.status === 200 && r.data.reactions && r.data.brief && /attachment/.test(r.headers.get("content-disposition") || ""), "export has everything");
r = await phone.get("/api/me/sessions");
ok(r.data.sessions && r.data.sessions.length >= 3, "three signed-in devices listed");
r = await desk.post("/api/auth/logout");
ok(r.status === 200, "desk signs out");
r = await desk.get("/api/me");
ok(r.data.user === null, "desk is signed out");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
