// Unit tests for price-drop alerts (worker/push.js): the message encryption against RFC 8291's worked example, and which
// drops are worth a message. Run: node tests/push.test.mjs
import assert from "node:assert/strict";
import {encrypt, dropsFor, dropMessage} from "../worker/push.js";

let passed = 0, failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + "\n    " + (e && e.message)); }
}
const b64 = s => new Uint8Array(Buffer.from(s, "base64url"));
const enc = s => Buffer.from(s).toString("base64url");

console.log("\nEncryption");
await t("RFC 8291 Appendix A: the same inputs give the same message body", async () => {
  const asPub = b64("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const jwk = {kty: "EC", crv: "P-256", d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", x: enc(asPub.slice(1, 33)), y: enc(asPub.slice(33)), ext: true};
  const asKeys = {
    privateKey: await crypto.subtle.importKey("jwk", jwk, {name: "ECDH", namedCurve: "P-256"}, true, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("raw", asPub, {name: "ECDH", namedCurve: "P-256"}, true, [])
  };
  const body = await encrypt(new TextEncoder().encode("When I grow up, I want to be a watermelon"),
    b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"), b64("BTBZMqHH6r4Tts7J_aSIgg"),
    {asKeys, salt: b64("DGv6ra1nlYgDCS1FRnbzlw")});
  assert.equal(enc(body), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});
await t("a fresh message has a new key and salt every time", async () => {
  const ua = await crypto.subtle.generateKey({name: "ECDH", namedCurve: "P-256"}, true, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const a = await encrypt(new TextEncoder().encode("hi"), pub, auth), b = await encrypt(new TextEncoder().encode("hi"), pub, auth);
  assert.notEqual(enc(a.slice(0, 16)), enc(b.slice(0, 16)));
  assert.equal(a.length, 16 + 4 + 1 + 65 + 2 + 1 + 16, "salt, record size, key id, ciphertext with padding byte and tag");
});

console.log("\nWhich drops get a message");
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString();
const row = (item, e) => ({item, v: JSON.stringify(Object.assign({f: {b: "Universal Works", n: "Universal Works Field Jacket, Olive", r: "jacket", p: 120, tr: ["c:olive"]}}, e))});
const sizes = {top: "L", trw: 34, trl: 32, shoe: 10};
await t("a loved piece now cheaper than you last saw it, in your size", () => {
  const d = dropsFor([row("a", {s: "love", lp: 100})], [], {a: [80, "m", "S M L XL"]}, sizes);
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].was, d[0].now, d[0].off, d[0].name], [100, 80, 20, "Universal Works Field Jacket"]);
});
await t("small moves, pieces you passed on or bought, and sold-out sizes don't", () => {
  const p = {a: [98.5, "m", "L"], b: [60, "m", "L"], c: [60, "m", "L"], d: [60, "m", "S M"], e: [60, "m", "L"], f: [60, "m", "L"]};
  const d = dropsFor([row("a", {s: "love", lp: 100}), row("b", {s: "nope", lp: 100}), row("c", {s: "like", lp: 100, bought: 1}),
    row("d", {s: "love", lp: 100}), row("e", {lp: 100, shown: 3}), row("f", {save: 1, lp: 100})], [], p, sizes);
  assert.deepEqual(d.map(x => x.k), ["f"], "only the saved piece still in L");
});
await t("the price when you tapped it counts when you haven't seen it since", () => {
  assert.equal(dropsFor([row("a", {s: "like"})], [], {a: [99, "m", ""]}, sizes)[0].was, 120);
});
await t("the same drop isn't sent twice; a further drop is", () => {
  const sent = [{item: "a", price: 80, at: Math.floor(Date.now() / 1000) - 3600}];
  const r = [row("a", {s: "love", lp: 100, st: iso(2)})];
  assert.equal(dropsFor(r, sent, {a: [80, "m", "L"]}, sizes).length, 0, "told already");
  assert.equal(dropsFor(r, sent, {a: [70, "m", "L"]}, sizes)[0].was, 80, "a further drop, from the price we told you");
  // Seen since the alert at £90 (it went back up): a drop from there counts again.
  assert.equal(dropsFor([row("a", {s: "love", lp: 90, st: iso(0)})], sent, {a: [80, "m", "L"]}, sizes)[0].was, 90);
});
await t("older price files (no sizes) still work; loved pieces come first", () => {
  const d = dropsFor([row("a", {s: "like", lp: 100}), row("b", {s: "love", lp: 100})], [], {a: 50, b: 90}, sizes);
  assert.deepEqual(d.map(x => x.k), ["b", "a"]);
});
await t("the message: one piece links to it, several to the deals sorted by drop", () => {
  const one = dropMessage([{k: "shop.example/products/x", was: 100, now: 80, off: 20, name: "Universal Works Field Jacket"}]);
  assert.equal(one.title, "Cheaper: Universal Works Field Jacket");
  assert.equal(one.body, "Now £80, down from £100 (20% off).");
  assert.equal(one.url, "/#item=shop.example%2Fproducts%2Fx");
  const many = dropMessage([{k: "a", was: 100, now: 79.5, off: 20.5, name: "A"}, {k: "b", was: 10, now: 5, off: 5, name: "B"}]);
  assert.equal(many.title, "2 pieces you like are cheaper");
  assert.equal(many.body, "A is £79.50, down from £100, and 1 more.");
  assert.equal(many.url, "/#deals&sort=drop");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
