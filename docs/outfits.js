/* Capsule outfits: complete looks for each occasion, put together from what you own and the best pieces in your size.
   Pure functions, no DOM (the page and the tests use it). A look is scored on the pieces (what you own counts for a lot:
   it's free and it's yours), on how the colours sit together (classic menswear pairings, one accent at most, no brown
   with black, tonal looks welcome), on texture and pattern (one pattern, two textures at most, no double denim) and on
   what each occasion asks of a slot (dark denim for a date, waterproof for the hills). */

import {traitsOf, colourOf, outOfSummer} from "./engine.js";

/* ------------------------------------------------------------------ occasions */
// Used when the published data has no formulas of its own. Same shape as wardrobe.json "formulas".
export const DEFAULT_FORMULAS = [
  {id: "office", name: "Office", when: "Smart casual", slots: [
    {label: "Trousers", roles: ["chino", "trouser"]}, {label: "Knit or cardigan", roles: ["knit", "cardigan"]},
    {label: "Tee or shirt", roles: ["tee", "shirt"], under: true}, {label: "Shoes", roles: ["boot", "shoe", "wallabee"]},
    {label: "Coat", roles: ["jacket"], optional: true, season: "winter", needIn: "winter"}]},
  {id: "everyday", name: "Everyday", when: "Weekends and errands", slots: [
    {label: "Tee", roles: ["tee"]}, {label: "Overshirt or sweat", roles: ["overshirt", "sweat", "hoodie", "fleece"]},
    {label: "Jeans or chinos", roles: ["jeans", "chino"]}, {label: "Trainers", roles: ["trainer", "wallabee"]},
    {label: "Jacket", roles: ["jacket"], optional: true, season: "winter", needIn: "winter"}]},
  {id: "date", name: "Date night", when: "Dinner and drinks", slots: [
    {label: "Dark jeans or trousers", roles: ["jeans", "chino", "trouser"], prefer: ["indigo", "navy", "charcoal", "black"]},
    {label: "Knit or cardigan", roles: ["knit", "cardigan"]}, {label: "Boots or shoes", roles: ["boot", "shoe", "wallabee"]},
    {label: "Jacket", roles: ["jacket", "overshirt"], optional: true, needIn: "winter"}]},
  {id: "outdoor", name: "Outdoors", when: "Walks, days out, camera in hand", slots: [
    {label: "Jacket", roles: ["jacket"], want: ["det:waterproof", "f:waxed", "st:outdoor"]}, {label: "Mid-layer", roles: ["fleece", "sweat", "knit"]},
    {label: "Jeans or chinos", roles: ["jeans", "chino"]}, {label: "Trainers or boots", roles: ["trainer", "boot", "wallabee"]},
    {label: "Beanie", roles: ["beanie"], optional: true, season: "winter"}]},
  {id: "hiking", name: "Hiking", when: "Hills and coast paths", slots: [
    {label: "Waterproof jacket", roles: ["jacket"], want: ["det:waterproof", "f:waxed", "st:outdoor"]}, {label: "Fleece", roles: ["fleece", "sweat"]},
    {label: "Trousers", roles: ["chino", "jogger"]}, {label: "Boots", roles: ["boot"]}]},
  {id: "travel", name: "Travel", when: "Packs small, layers well", slots: [
    {label: "Layer", roles: ["overshirt", "knit", "sweat"]}, {label: "Tee", roles: ["tee"]},
    {label: "Jeans or chinos", roles: ["jeans", "chino"]}, {label: "Trainers", roles: ["trainer"]}]},
  {id: "lounge", name: "Lounging", when: "At home", slots: [
    {label: "Hoodie, sweat or fleece", roles: ["hoodie", "sweat", "fleece"]}, {label: "Joggers or soft trousers", roles: ["jogger", "chino"]},
    {label: "Slippers or clogs", roles: ["clog"]}]},
  {id: "gym", name: "Gym", when: "Function first", slots: [
    {label: "Tee", roles: ["tee"]}, {label: "Shorts or joggers", roles: ["shorts", "jogger"]}, {label: "Trainers", roles: ["trainer"]}]},
  {id: "beach", name: "Summer", when: "Holidays and warm days", season: "summer", slots: [
    {label: "Tee or shirt", roles: ["tee", "shirt"]}, {label: "Shorts", roles: ["shorts"]}, {label: "Sandals or clogs", roles: ["clog"]},
    {label: "Cap", roles: ["cap"], optional: true}]}
];

/* Womenswear (and both): the same occasions plus going out. "alt" is a second way to dress for it (a dress instead of
   separates); the better of the two is shown. */
const SHOES_SMART = ["shoe", "boot", "heel"];
export const W_FORMULAS = [
  {id: "office", name: "Office", when: "Smart and polished", slots: [
    {label: "Top or shirt", roles: ["top", "shirt", "knit", "tee"]}, {label: "Trousers or skirt", roles: ["chino", "trouser", "skirt"]},
    {label: "Shoes or boots", roles: SHOES_SMART}, {label: "Jacket or coat", roles: ["jacket", "cardigan"], optional: true}],
    alt: [[{label: "Dress", roles: ["dress"], want: ["det:midi", "det:maxi", "st:classic"]}, {label: "Shoes or boots", roles: SHOES_SMART},
      {label: "Jacket or cardigan", roles: ["jacket", "cardigan"], optional: true}]]},
  {id: "everyday", name: "Everyday", when: "Weekends and errands", slots: [
    {label: "Top", roles: ["tee", "top", "knit", "sweat", "hoodie", "shirt"]}, {label: "Jeans, trousers or skirt", roles: ["jeans", "chino", "trouser", "skirt"]},
    {label: "Trainers or boots", roles: ["trainer", "boot", "shoe"]}, {label: "Jacket or cardigan", roles: ["jacket", "cardigan", "overshirt"], optional: true, season: "winter"}],
    alt: [[{label: "Dress or dungarees", roles: ["dress", "jumpsuit"]}, {label: "Trainers or boots", roles: ["trainer", "boot", "shoe"]},
      {label: "Jacket or cardigan", roles: ["jacket", "cardigan"], optional: true}]]},
  {id: "date", name: "Date night", when: "Dinner and drinks", slots: [
    {label: "Top", roles: ["top", "shirt", "knit"]}, {label: "Jeans, trousers or skirt", roles: ["jeans", "skirt", "chino", "trouser"], prefer: ["indigo", "black", "navy", "charcoal"]},
    {label: "Heels or boots", roles: ["heel", "boot", "shoe"]}, {label: "Jacket", roles: ["jacket"], optional: true}],
    alt: [[{label: "Dress", roles: ["dress", "jumpsuit"]}, {label: "Heels or boots", roles: ["heel", "boot", "shoe"]},
      {label: "Jacket", roles: ["jacket", "cardigan"], optional: true}]]},
  {id: "party", name: "Going out", when: "Nights out and parties", slots: [
    {label: "Dress", roles: ["dress", "jumpsuit"], want: ["st:party", "det:mini", "x:sequin", "f:satin", "f:velvet"]}, {label: "Heels or boots", roles: ["heel", "boot"]},
    {label: "Jacket", roles: ["jacket"], optional: true}],
    alt: [[{label: "Top", roles: ["top"], want: ["st:party", "det:corset", "det:cutout", "x:sequin"]}, {label: "Skirt, jeans or trousers", roles: ["skirt", "jeans", "chino", "trouser"]},
      {label: "Heels or boots", roles: ["heel", "boot"]}]]},
  {id: "outdoor", name: "Outdoors", when: "Walks and days out", slots: [
    {label: "Jacket", roles: ["jacket"]}, {label: "Mid-layer", roles: ["fleece", "sweat", "knit", "hoodie"]},
    {label: "Jeans or trousers", roles: ["jeans", "chino", "jogger"]}, {label: "Trainers or boots", roles: ["trainer", "boot"]}]},
  {id: "hiking", name: "Hiking", when: "Hills and coast paths", slots: [
    {label: "Waterproof jacket", roles: ["jacket"], want: ["det:waterproof", "f:waxed", "st:outdoor"]}, {label: "Fleece", roles: ["fleece", "sweat"]},
    {label: "Trousers or leggings", roles: ["chino", "jogger"]}, {label: "Boots", roles: ["boot"]}]},
  {id: "travel", name: "Travel", when: "Packs small, layers well", slots: [
    {label: "Layer", roles: ["knit", "sweat", "cardigan", "hoodie", "overshirt"]}, {label: "Tee or top", roles: ["tee", "top"]},
    {label: "Jeans or trousers", roles: ["jeans", "chino", "jogger"]}, {label: "Trainers", roles: ["trainer"]}]},
  {id: "lounge", name: "Lounging", when: "At home", slots: [
    {label: "Hoodie, sweat or knit", roles: ["hoodie", "sweat", "knit", "cardigan"]}, {label: "Joggers or leggings", roles: ["jogger"]},
    {label: "Slippers or sliders", roles: ["clog", "sandal"]}]},
  {id: "gym", name: "Gym", when: "Function first", slots: [
    {label: "Top", roles: ["top", "tee"], want: ["st:athleisure"]}, {label: "Leggings or shorts", roles: ["jogger", "shorts"], want: ["st:athleisure"]},
    {label: "Trainers", roles: ["trainer"]}]},
  {id: "beach", name: "Summer", when: "Holidays and warm days", season: "summer", slots: [
    {label: "Top", roles: ["top", "tee", "shirt"]}, {label: "Shorts or skirt", roles: ["shorts", "skirt"]}, {label: "Sandals", roles: ["sandal", "clog"]},
    {label: "Cap", roles: ["cap"], optional: true}],
    alt: [[{label: "Dress", roles: ["dress", "jumpsuit"]}, {label: "Sandals or trainers", roles: ["sandal", "clog", "trainer"]}]]}
];
/* The occasions for a brief: womenswear's when it includes womenswear, menswear's otherwise. */
export function formulasFor(brief) {
  const dept = (brief && Array.isArray(brief.dept)) ? brief.dept : [];
  return occasionsFor(brief, dept.includes("w") ? W_FORMULAS : DEFAULT_FORMULAS);
}

/* ------------------------------------------------------------------ what each occasion asks for */
/* formal: how dressed up every piece should sit (see formality below). want: traits that suit it (a small lift per piece).
   avoid: traits that don't (a real cost per piece). The same for menswear and womenswear; a formula can override with
   its own "occasion" object. */
export const OCCASION = {
  office: {formal: [0.5, 2.6], want: ["st:smart", "st:classic", "f:merino", "f:lambswool", "f:cashmere", "f:wool", "f:cord", "f:moleskin", "x:cable", "x:rib", "det:shawl", "det:crew"],
    avoid: ["det:hood", "f:fleece", "x:graphic", "det:logo", "st:skate", "st:athleisure", "st:streetwear", "x:camo", "det:chunky", "fit:oversized"]},
  date: {formal: [0.3, 2.6], want: ["f:merino", "f:lambswool", "f:cashmere", "f:wool", "x:rib", "x:cable", "f:suede", "st:smart", "st:classic", "c:indigo"],
    avoid: ["det:hood", "f:fleece", "st:outdoor", "x:graphic", "det:logo", "st:athleisure", "det:chunky", "x:camo", "det:waterproof"]},
  party: {formal: [0, 3], want: ["st:party"], avoid: ["st:outdoor", "det:hood", "f:fleece", "st:athleisure", "det:waterproof"]},
  everyday: {formal: [-0.8, 1.6], want: [], avoid: ["st:athleisure", "x:graphic"]},
  outdoor: {formal: [-1, 1.4], want: ["det:waterproof", "f:waxed", "st:outdoor", "f:fleece", "det:lined", "f:nylon"], avoid: ["st:smart", "f:satin", "f:velvet", "f:linen"], wet: true},
  hiking: {formal: [-1.4, 1.1], want: ["det:waterproof", "st:outdoor", "f:fleece", "f:nylon", "det:performance"], avoid: ["st:smart", "f:suede", "f:denim", "f:leather", "f:linen"], wet: true},
  travel: {formal: [-0.8, 1.4], want: ["f:merino", "f:jersey", "det:pockets"], avoid: ["f:satin", "x:sequin"]},
  lounge: {indoor: true, formal: [-2.5, 0.5], want: ["f:fleece", "f:jersey", "f:brushed", "det:hood", "f:cashmere"], avoid: ["f:denim", "st:smart", "r:boot", "r:shoe", "f:waxed", "det:waterproof"]},
  // strict: a look from the shops has to have at least one piece made for it (no gym looks from cotton and skate shoes).
  gym: {indoor: true, formal: [-2.5, 0.3], strict: true, want: ["st:athleisure", "f:nylon", "det:performance", "det:silver"],
    avoid: ["f:denim", "f:wool", "f:lambswool", "f:cord", "f:waxed", "x:cable", "f:suede", "f:leather", "det:classic", "st:heritage"]},
  beach: {formal: [-2.5, 0.9], want: ["f:linen", "sea:summer", "f:canvas"], avoid: ["sea:winter", "f:wool", "f:fleece", "f:waxed", "det:lined"]}
};
// How dressed up a piece reads: a derby 2, chinos 1, a tee 0, joggers -1. Traits move it (merino up, a hood or a graphic down).
const FORMAL_ROLE = {shoe: 2, heel: 1.7, boot: 1.2, wallabee: 1, trainer: 0, clog: -1.2, sandal: -1.3,
  trouser: 1.5, chino: 1, jeans: 0.5, skirt: 1, jogger: -1.1, shorts: -1.1,
  shirt: 1.2, overshirt: 0.6, tee: 0, top: 0.6, knit: 1, cardigan: 1, sweat: 0, hoodie: -0.6, fleece: -0.4,
  jacket: 0.9, dress: 1.2, jumpsuit: 0.8, cap: -0.6, beanie: -0.2, scarf: 0.4};
const FORMAL_TRAIT = {"st:smart": 0.6, "st:classic": 0.4, "f:merino": 0.3, "f:lambswool": 0.3, "f:cashmere": 0.4, "f:wool": 0.3, "f:cord": 0.15,
  "f:moleskin": 0.2, "f:suede": 0.2, "f:fleece": -0.4, "st:skate": -0.4, "det:hood": -0.4, "x:graphic": -0.5, "det:logo": -0.3,
  "st:athleisure": -0.8, "det:chunky": -0.4, "st:streetwear": -0.4, "w:washed": -0.15, "c:indigo": 0.2, "st:party": 0.5, "f:satin": 0.4,
  "f:velvet": 0.4, "det:performance": -0.6};
export function formality(c) {
  let v = FORMAL_ROLE[c.role] ?? 0;
  for (const t of c.traits || []) v += FORMAL_TRAIT[t] || 0;
  return Math.round(v * 100) / 100;
}
const occasionOf = f => Object.assign({}, OCCASION[f && f.id] || {}, (f && f.occasion) || {});

/* ------------------------------------------------------------------ weather */
/* What a day's forecast means for an outfit. day: {tmax, tmin, feel, mm, pop, wind, rainFrom} (the site's /api/weather). */
export function weatherFlags(day) {
  if (!day || typeof day.tmax !== "number") return null;
  const t = day.tmax, feel = typeof day.feel === "number" ? day.feel : typeof day.tmin === "number" ? day.tmin : t;
  return {t: Math.round(t), lo: typeof day.tmin === "number" ? Math.round(day.tmin) : null, cold: t <= 9 || feel <= 2, chilly: t <= 15,
    warm: t >= 20, wet: (day.pop || 0) >= 50 || (day.mm || 0) >= 1, windy: (day.wind || 0) >= 40, rainFrom: typeof day.rainFrom === "number" ? day.rainFrom : null};
}
const hourName = h => (h === 12 ? "noon" : h < 12 ? `${h}am` : `${h - 12}pm`);
/* "7°, rain from 2pm", "18°, windy". */
export function weatherLine(w) {
  if (!w) return "";
  const rain = w.wet ? (w.rainFrom != null && w.rainFrom >= 10 ? `, rain from ${hourName(w.rainFrom)}` : ", rain") : "";
  return `${w.t}°${rain}${w.windy ? ", windy" : ""}`;
}

/* ------------------------------------------------------------------ colour */
// How light each colour reads (0 black .. 5 white), for contrast.
const LIGHT = {black: 0, navy: 1, charcoal: 1, indigo: 1, "bottle-green": 1, burgundy: 1, brown: 1, olive: 2, rust: 2, teal: 2, purple: 1,
  khaki: 3, tan: 3, "washed-blue": 3, grey: 3, taupe: 3, mustard: 3, red: 2, orange: 3, "bright-blue": 2, pink: 4, "light-blue": 4,
  stone: 4, oatmeal: 4, cream: 5, white: 5, multi: 3};
// Deep colours that behave almost like neutrals, and the brighter ones: one of either per outfit.
const DEEP = new Set(["burgundy", "bottle-green"]);
const BRIGHT = new Set(["rust", "mustard", "red", "orange", "pink", "purple", "teal", "bright-blue", "multi"]);
// Tonal families: shades that read as one colour story.
const TONE = {olive: "green", khaki: "green", "bottle-green": "green", navy: "blue", indigo: "blue", "washed-blue": "blue",
  "light-blue": "blue", stone: "sand", taupe: "sand", oatmeal: "sand", cream: "sand", tan: "brown", brown: "brown",
  charcoal: "grey", grey: "grey", black: "grey", burgundy: "red", rust: "red"};
// Classic pairings (either way round).
const GOOD = new Map();
const pair = (list, v) => { for (const p of list.split(" ")) { const [a, b] = p.split("+"); GOOD.set(a + "|" + b, v); GOOD.set(b + "|" + a, v); } };
pair("navy+stone navy+grey navy+white navy+cream navy+oatmeal navy+olive navy+tan navy+brown navy+light-blue navy+washed-blue navy+khaki " +
  "navy+burgundy navy+bottle-green navy+rust navy+mustard navy+taupe olive+stone olive+cream olive+oatmeal olive+white olive+indigo " +
  "olive+brown olive+tan olive+grey olive+charcoal olive+washed-blue olive+taupe olive+navy charcoal+white charcoal+grey charcoal+oatmeal " +
  "charcoal+cream charcoal+light-blue charcoal+burgundy charcoal+stone charcoal+indigo charcoal+mustard charcoal+taupe indigo+white " +
  "indigo+grey indigo+stone indigo+cream indigo+oatmeal indigo+tan indigo+brown indigo+burgundy indigo+bottle-green indigo+rust indigo+khaki " +
  "indigo+light-blue stone+brown stone+tan stone+white stone+washed-blue stone+bottle-green stone+burgundy stone+light-blue stone+grey " +
  "taupe+white taupe+brown taupe+cream taupe+indigo cream+brown cream+bottle-green cream+burgundy cream+washed-blue cream+tan cream+rust " +
  "grey+burgundy grey+white grey+bottle-green grey+washed-blue grey+light-blue washed-blue+white washed-blue+brown washed-blue+tan " +
  "washed-blue+oatmeal khaki+white khaki+brown khaki+cream khaki+grey khaki+indigo brown+light-blue tan+light-blue tan+white tan+grey " +
  "oatmeal+brown oatmeal+bottle-green oatmeal+burgundy black+white black+grey black+charcoal black+burgundy black+stone black+olive", 0.5);
pair("brown+black tan+black", -1.0);
pair("navy+black", -0.4);
pair("cream+white stone+khaki", -0.2);
pair("burgundy+rust burgundy+red rust+red red+pink orange+pink purple+red teal+red mustard+pink orange+red", -0.9);
const pairScore = (a, b) => {
  if (!a || !b) return 0;
  if (a === b) return 0.25; // the same colour twice: tonal, which the brief likes (contrast is checked separately)
  const v = GOOD.get(a + "|" + b);
  if (v != null) return v;
  if (BRIGHT.has(a) && BRIGHT.has(b)) return -1;
  return 0.05;
};
const NICE_COLOUR = {"washed-blue": "washed blue", "light-blue": "light blue", "bottle-green": "bottle green", "bright-blue": "bright blue"};
const cname = c => NICE_COLOUR[c] || c;
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);

/* ------------------------------------------------------------------ pieces */
const FOOT = new Set(["trainer", "boot", "wallabee", "clog", "shoe", "heel", "sandal"]);
const ACC = new Set(["cap", "beanie", "scarf", "gloves", "belt", "bag", "watch", "socks", "underwear"]);
const PATTERNS = new Set(["x:stripe", "x:check", "x:camo", "x:fairisle", "x:graphic", "x:pinstripe", "x:floral", "x:animal", "x:polka", "x:paisley"]);
const TEXTURES = new Set(["x:waffle", "x:rib", "x:cable", "x:honeycomb", "x:herringbone", "x:donegal", "x:slub", "x:textured",
  "f:cord", "f:waxed", "f:fleece", "f:moleskin", "f:suede", "x:lace", "x:mesh", "x:sequin", "f:velvet", "f:faux-fur", "f:pvc"]);
const TEXTURE_NAME = {"x:waffle": "waffle knit", "x:rib": "rib", "x:cable": "cable knit", "x:honeycomb": "honeycomb knit",
  "x:herringbone": "herringbone", "x:donegal": "donegal fleck", "x:slub": "slub jersey", "x:textured": "textured knit", "f:cord": "cord",
  "f:waxed": "waxed cotton", "f:fleece": "fleece", "f:moleskin": "moleskin", "f:suede": "suede", "x:lace": "lace", "x:mesh": "mesh",
  "x:sequin": "sequins", "f:velvet": "velvet", "f:faux-fur": "faux fur", "f:pvc": "PVC"};
const ROLE_WORD = {tee: "tee", shirt: "shirt", overshirt: "overshirt", jacket: "jacket", fleece: "fleece", knit: "knit", cardigan: "cardigan",
  sweat: "sweat", hoodie: "hoodie", jeans: "jeans", chino: "chinos", trouser: "trousers", jogger: "joggers", shorts: "shorts",
  trainer: "trainers", boot: "boots", wallabee: "Wallabees", clog: "clogs", shoe: "shoes", cap: "cap", beanie: "beanie", top: "top",
  dress: "dress", jumpsuit: "jumpsuit", skirt: "skirt", heel: "heels", sandal: "sandals"};

/* Something you own, as a candidate. o: {id, role, name, colour?, image?, traits?, key?, brand?, similar?} */
export function ownedPiece(o) {
  const traits = o.traits && o.traits.length ? o.traits : traitsOf({name: o.name || "", role: o.role, brand: o.brand || "", store: "", text: "", colourHint: o.colour || ""});
  const col = o.colour || ((traits.find(t => t.startsWith("c:")) || "").slice(2)) || colourOf({name: o.name || "", colourHint: "", text: ""}) || null;
  return {id: "own:" + o.id, owned: true, role: o.role, name: o.name || ROLE_WORD[o.role] || "", brand: o.brand || "", image: o.image || null,
    colour: col, traits, key: o.key || null, similar: !!o.similar, value: 1.25};
}
/* A piece from the shops, as a candidate. x: a ranked row {it, sc}. */
export function shopPiece(x) {
  const it = x.it;
  const col = (it.traits.find(t => t.startsWith("c:")) || "").slice(2) || null;
  // The engine's score runs roughly -2..3; a great match is worth about as much as something you already own.
  const value = Math.max(-1, Math.min(1.6, x.sc.s * 0.55));
  return {id: it.key, owned: false, role: it.role, name: it.name, brand: it.brand, image: it.image, colour: col, traits: it.traits,
    key: it.key, price: it.price, was: it.was, disc: it.disc, pct: x.sc.pct, value, it};
}

/* ------------------------------------------------------------------ judging a look */
export function judge(pieces, formula, o = {}) {
  let s = 0;
  const notes = [];
  for (const p of pieces) s += p.c.value + (p.slot.prefer && p.c.colour && p.slot.prefer.includes(p.c.colour) ? 0.4 : 0)
    + (p.slot.want && p.slot.want.some(t => p.c.traits.includes(t)) ? 0.4 : 0);
  const clothes = pieces.filter(p => !FOOT.has(p.c.role) && !ACC.has(p.c.role));
  const shoes = pieces.filter(p => FOOT.has(p.c.role));
  // Colours: every pair, shoes counting a little less.
  let best = null;
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
    const a = pieces[i].c, b = pieces[j].c;
    const w = FOOT.has(a.role) || FOOT.has(b.role) ? 0.7 : 1;
    const v = pairScore(a.colour, b.colour) * w;
    s += v;
    if (v > 0.3 && a.colour !== b.colour && !FOOT.has(a.role) && !FOOT.has(b.role) && (!best || v > best.v)) best = {v, a: a.colour, b: b.colour};
  }
  const cols = clothes.map(p => p.c.colour).filter(Boolean);
  const accents = cols.filter(c => DEEP.has(c)).length + cols.filter(c => BRIGHT.has(c)).length * 1.5;
  if (accents > 1.5) s -= (accents - 1) * 1.1;
  const accent = cols.find(c => DEEP.has(c) || BRIGHT.has(c));
  // Tonal: two or more garments in one colour story, with something else to break it up.
  const tones = {};
  for (const c of cols) if (TONE[c]) tones[TONE[c]] = (tones[TONE[c]] || 0) + 1;
  const tonal = Object.entries(tones).find(([, n]) => n >= 2);
  if (tonal) s += 0.35;
  // Contrast: all dark or all light falls flat.
  const ls = cols.map(c => LIGHT[c] ?? 3);
  const every = pieces.map(p => p.c.colour).filter(Boolean);
  const allBlack = every.length >= 2 && every.length === pieces.length && every.every(c => c === "black");
  if (allBlack) s += 0.2;
  else if (ls.length >= 2 && Math.max(...ls) <= 1) s -= 0.35;
  if (ls.length >= 2 && Math.min(...ls) >= 4) s -= 0.35;
  // Pattern and texture: one pattern, two textures at most, never two denims.
  const pats = new Set(), texs = new Set();
  let denim = 0;
  for (const p of pieces) {
    for (const t of p.c.traits) { if (PATTERNS.has(t)) pats.add(t); if (TEXTURES.has(t) && !FOOT.has(p.c.role)) texs.add(t); }
    if (!FOOT.has(p.c.role) && (p.c.role === "jeans" || p.c.traits.includes("f:denim"))) denim++;
  }
  if (pats.size > 1) s -= 1.5 * (pats.size - 1);
  if (texs.size > 2) s -= 0.6 * (texs.size - 2);
  if (denim > 1) s -= 0.9;
  // Sporty with smart doesn't sit well.
  const st = new Set(pieces.flatMap(p => p.c.traits.filter(t => t.startsWith("st:"))));
  if (st.has("st:smart") && (st.has("st:skate") || st.has("st:90s"))) s -= 0.3;
  // What the occasion asks for: pieces that suit it, none that don't, and everything about as dressed up as it should be.
  const occ = occasionOf(formula), want = new Set(occ.want || []), avoid = new Set(occ.avoid || []);
  const fs = [];
  let offs = 0;
  for (const p of pieces) {
    const tr = p.c.traits || [];
    if (want.size && tr.some(t => want.has(t))) s += 0.3;
    if (avoid.size && tr.some(t => avoid.has(t))) { s -= 0.8; offs++; }
    if (ACC.has(p.c.role)) continue;
    const v = formality(p.c);
    if (!p.slot.under) fs.push(v);
    if (occ.formal && !p.slot.under) {
      const [lo, hi] = occ.formal;
      const miss = v < lo ? lo - v : v > hi ? v - hi : 0;
      if (miss) { s -= Math.min(1.2, miss * 0.7); offs++; }
    }
  }
  if (fs.length >= 3) { const spread = Math.max(...fs) - Math.min(...fs); if (spread > 2.4) s -= (spread - 2.4) * 0.5; }
  // Winter: summer pieces don't belong in a look, and a coat earns its place.
  if (o.winter) for (const p of pieces) {
    if ((p.c.traits || []).includes("sea:summer")) s -= 0.8;
    if (p.slot.needIn === "winter") s += 0.6;
  }
  // Today's weather: a coat that copes with rain, shoes that don't mind it, warmth on a cold day, nothing heavy on a warm one.
  const w = o.wx && !occ.indoor ? o.wx : null;
  if (w) for (const p of pieces) {
    const tr = p.c.traits || [], r = p.c.role, proof = tr.includes("det:waterproof") || tr.includes("f:waxed");
    if (w.wet) {
      if (r === "jacket") s += proof ? 0.6 : -0.4;
      // Suede and canvas soak through (and suede stains): not on a wet day unless they're waterproofed.
      if (FOOT.has(r) && !proof && (tr.includes("f:suede") || tr.includes("f:canvas"))) s -= 1.0;
      if (FOOT.has(r) && ["white", "cream"].includes(p.c.colour)) s -= 0.2;
    }
    if (w.cold) {
      if (tr.some(t => ["det:lined", "f:wool", "f:lambswool", "f:merino", "f:cashmere", "f:fleece", "f:cord"].includes(t))) s += 0.2;
      if (r === "shorts" || r === "sandal") s -= 1.5;
    }
    if (w.warm) {
      if (r === "jacket" && p.slot.needIn) s -= 1.2;
      if (tr.some(t => ["det:lined", "f:fleece", "f:wool", "f:lambswool"].includes(t))) s -= 0.4;
    }
  }
  // Notes: what makes it work, in a few words. First, why it suits today's weather and the occasion (only when it does).
  const wn = w ? weatherNote(w, pieces) : "";
  if (wn) notes.push(wn);
  const why = !offs ? occasionNote(formula, pieces) : "";
  if (why) notes.push(why);
  if (allBlack) notes.push("All black");
  else if (tonal) {
    const fam = tonal[0], shades = [...new Set(cols.filter(c => TONE[c] === fam))];
    notes.push(shades.length > 1 ? `Tonal ${shades.slice(0, 2).map(cname).join(" and ")}` : `Tonal ${cname(shades[0])}`);
  } else if (best) notes.push(`${cap1(cname(best.a))} with ${cname(best.b)}`);
  if (accent && accents <= 1.5) notes.push(`${cap1(cname(accent))} as the one accent`);
  const shoe = shoes[0] && shoes[0].c;
  if (shoe && shoe.colour) {
    if (["brown", "tan"].includes(shoe.colour)) notes.push(`${cap1(cname(shoe.colour))} ${ROLE_WORD[shoe.role] || "shoes"} ground it`);
    else if (["white", "cream"].includes(shoe.colour)) notes.push(`${cap1(cname(shoe.colour))} ${ROLE_WORD[shoe.role] || "trainers"} keep it light`);
  }
  if (texs.size && texs.size <= 2) notes.push(cap1([...texs].map(t => TEXTURE_NAME[t]).join(" and ")) + " for texture");
  return {s, notes: notes.slice(0, 3)};
}
/* One line on why a look suits today's weather. */
function weatherNote(w, pieces) {
  const coat = pieces.find(p => p.c.role === "jacket"), tr = p => (p && p.c.traits) || [];
  const proof = coat && tr(coat).some(t => t === "det:waterproof" || t === "f:waxed");
  if (w.wet && proof) return `Rain-ready for ${w.t}°: ${tr(coat).includes("f:waxed") ? "waxed" : "waterproof"} jacket`;
  if (w.cold && coat && pieces.some(p => ["knit", "fleece", "sweat", "cardigan", "hoodie"].includes(p.c.role))) return `Warm layers for ${w.t}°`;
  if (w.warm && !coat) return `Light layers for ${w.t}°`;
  return "";
}
/* One line on why a look suits its occasion, from the pieces actually in it. */
function occasionNote(f, pieces) {
  const has = r => pieces.find(p => p.c.role === r || (Array.isArray(r) && r.includes(p.c.role)));
  const tr = p => (p && p.c.traits) || [];
  const word = p => (p ? (ROLE_WORD[p.c.role] || p.c.role) : "");
  const id = f && f.id;
  const knit = has(["knit", "cardigan"]), shoes = pieces.find(p => FOOT.has(p.c.role)), coat = has("jacket");
  const bottom = pieces.find(p => ["jeans", "chino", "trouser", "skirt"].includes(p.c.role));
  if (id === "office" && knit && shoes && ["boot", "shoe", "wallabee"].includes(shoes.c.role))
    return `${cap1(word(knit) === "cardigan" ? "a cardigan" : "a knit")} and ${word(shoes)}: office-smart without a suit`.replace(/^A/, "A");
  if (id === "date" && knit && bottom && ["indigo", "navy", "charcoal", "black"].includes(bottom.c.colour))
    return `Dark ${word(bottom)} and ${word(knit) === "cardigan" ? "a cardigan" : "a fine knit"}: dinner-ready`;
  if ((id === "outdoor" || id === "hiking") && coat && tr(coat).some(t => t === "det:waterproof" || t === "f:waxed"))
    return `${tr(coat).includes("f:waxed") ? "Waxed" : "Waterproof"} outer for the weather${has("fleece") ? ", fleece underneath" : ""}`;
  if (id === "lounge") return "Soft, warm and easy";
  if (id === "gym" && pieces.some(p => tr(p).some(t => t === "st:athleisure" || t === "det:performance" || t === "f:nylon"))) return "Light and built to move";
  if (id === "travel" && pieces.length >= 4) return "Layers that pack small";
  if (id === "everyday" && coat && pieces.length >= 5) return "Layered for the weather";
  return "";
}

/* ------------------------------------------------------------------ building looks */
function rngFrom(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1e6) / 1e6; };
}
/* The slots that count now: summer-only slots wait for summer, winter layers for winter. */
function slotsNow(f, now, winter = outOfSummer({now})) {
  return (f.slots || []).filter(sl => !sl.season || (sl.season === "winter" ? winter : !winter));
}
/* Best look for one occasion. mode: "own" (only what you own), "few" (the fewest new pieces it takes, at least one),
   "fresh" (mostly new). A slot nothing in stock can fill is left out and named in "missing". */
function search(f, cands, mode, o) {
  // Today's weather decides it when we know it (and the occasion is outdoors); otherwise the time of year.
  const wx = o.wx && !occasionOf(f).indoor ? o.wx : null;
  const winter = wx ? wx.chilly : outOfSummer({now: o.now});
  const slots = slotsNow(f, o.now, winter);
  const rnd = o.rnd, jitter = o.jitter || 0;
  // From October to March (or on a cold day) a coat is part of the look: built in when you own one, and worth adding when
  // you don't; on a cold or wet day it's needed either way.
  const ownsFor = sl => cands.some(c => c.owned && (sl.roles || []).includes(c.role));
  const needed = sl => !sl.optional || (sl.needIn === "winter" && winter && (ownsFor(sl) || !!(wx && (wx.cold || wx.wet))));
  const J = pieces => judge(pieces, f, {winter, wx});
  const per = sl => {
    let list = cands.filter(c => (sl.roles || []).includes(c.role));
    if (mode === "own") list = list.filter(c => c.owned);
    return list;
  };
  const missing = slots.filter(sl => needed(sl) && !cands.some(c => (sl.roles || []).includes(c.role))).map(sl => sl.label);
  const req = slots.filter(sl => needed(sl) && !missing.includes(sl.label)), opt = slots.filter(sl => !needed(sl));
  if (!req.length || req.length < 2) return null;
  const need = req.filter(sl => !cands.some(c => c.owned && (sl.roles || []).includes(c.role))).length;
  if (mode === "few" && need === req.length) return null; // nothing of yours fits: that's a fresh look
  // Each candidate's worth for this search, worked out once (with the shuffle's jitter, if any).
  const vals = new Map();
  const val = c => {
    if (vals.has(c.id)) return vals.get(c.id);
    let v = c.value;
    if (mode === "fresh" && c.owned) v = 0.15;
    if (!c.owned && o.used && o.used.get(c.id)) v -= 0.35 * o.used.get(c.id); // the same buy in look after look gets dull
    if (o.avoid && o.avoid.has(c.id)) v -= 2;
    v += jitter ? (rnd() - 0.5) * jitter : 0;
    vals.set(c.id, v);
    return v;
  };
  const piece = (sl, c) => ({slot: sl, c: Object.assign({}, c, {value: val(c)})});
  // Beam search, keeping the best partial looks for each number of new pieces, so "exactly one new piece" isn't
  // crowded out by all-owned looks.
  const fewest = Math.max(1, need);
  const BEAM = 24, maxBuys = mode === "own" ? 0 : mode === "few" ? fewest : 9;
  let beam = [{pieces: [], buys: 0, s: 0}];
  for (const sl of req) {
    const list = per(sl);
    if (!list.length) return null;
    const groups = new Map();
    for (const b of beam) {
      for (const c of list) {
        if (b.pieces.some(p => p.c.id === c.id)) continue;
        const buys = b.buys + (c.owned ? 0 : 1);
        if (buys > maxBuys) continue;
        const pieces = b.pieces.concat([piece(sl, c)]);
        const g = mode === "fresh" ? 0 : buys;
        (groups.get(g) || groups.set(g, []).get(g)).push({pieces, buys, s: J(pieces).s});
      }
    }
    beam = [];
    for (const list2 of groups.values()) beam.push(...list2.sort((a, b) => b.s - a.s).slice(0, BEAM));
    if (!beam.length) return null;
  }
  if (mode === "few") beam = beam.filter(b => b.buys === fewest);
  if (!beam.length) return null;
  beam.sort((a, b) => b.s - a.s);
  let top = beam[0];
  // Optional layers join only when they make the look better.
  for (const sl of opt) {
    let best = null;
    for (const c of per(sl)) {
      if (top.pieces.some(p => p.c.id === c.id)) continue;
      if (!c.owned && top.buys + 1 > maxBuys) continue;
      const pieces = top.pieces.concat([piece(sl, c)]);
      const s = J(pieces).s;
      if (s > top.s + 0.3 && (!best || s > best.s)) best = {pieces, buys: top.buys + (c.owned ? 0 : 1), s};
    }
    if (best) top = best;
  }
  const j = J(top.pieces);
  const buy = top.pieces.filter(p => !p.c.owned);
  return {formula: f.id, mode, pieces: top.pieces.map(p => ({label: p.slot.label, c: p.c})), s: j.s, notes: j.notes,
    toBuy: Math.round(buy.reduce((n, p) => n + (p.c.price || 0), 0) * 100) / 100, buys: buy.length, missing};
}

/* Looks for every occasion.
   ranked: [{it, sc}] in your size (the engine's rank().all), owned: [ownedPiece], formulas: the occasions to dress for.
   o: {now, seed, perRole (shop pieces per kind, default 10), shuffle: {formulaId: n}, avoid: {formulaId: [piece ids]},
   weather: weatherFlags(today's forecast) or null} */
export function buildLooks(ranked, owned, formulas, o = {}) {
  const now = o.now || Date.now();
  const perRole = o.perRole || 10;
  // The best few in-stock pieces of each kind, plus everything you own.
  const byRole = new Map();
  for (const x of ranked) {
    if (!x || !x.it || x.it.inStock === false || !x.it.image || x.sc.pct < 35) continue;
    const l = byRole.get(x.it.role) || [];
    if (l.length < perRole) l.push(shopPiece(x));
    byRole.set(x.it.role, l);
  }
  const cands = [...owned, ...[...byRole.values()].flat()];
  const used = new Map(), out = [];
  for (const f of formulas || []) {
    if (f.season === "summer" && (o.weather ? !o.weather.warm : outOfSummer({now}))) continue;
    const n = (o.shuffle && o.shuffle[f.id]) || 0;
    const rnd = rngFrom((o.seed || "") + f.id + n);
    // A shuffle steps away from the new pieces it showed last time.
    const looks = [], avoid = new Set((o.avoid && o.avoid[f.id]) || []);
    const ways = [f, ...(f.alt || []).map(slots => Object.assign({}, f, {slots}))];
    for (const mode of ["own", "few", "fresh"]) {
      let look = null;
      for (const way of ways) {
        const l = search(way, cands, mode, {now, rnd, jitter: n ? 0.9 : 0, used, avoid, wx: o.weather || null});
        if (l && (!look || l.s > look.s)) look = l;
      }
      if (!look) continue;
      const occ = occasionOf(f);
      if (mode !== "own" && occ.strict && !look.pieces.some(p => (p.c.traits || []).some(t => (occ.want || []).includes(t)))) continue;
      // Not the same outfit twice; a fresh look has to change at least two pieces.
      const ids = new Set(look.pieces.map(p => p.c.id));
      const shared = l => l.pieces.filter(p => ids.has(p.c.id)).length;
      if (looks.some(l => shared(l) === look.pieces.length && l.pieces.length === look.pieces.length)) continue;
      if (mode === "fresh" && looks.some(l => shared(l) >= look.pieces.length - 1)) continue;
      looks.push(look);
      for (const p of look.pieces) if (!p.c.owned) { avoid.add(p.c.id); used.set(p.c.id, (used.get(p.c.id) || 0) + 1); }
    }
    out.push({formula: f, looks});
  }
  return out;
}

/* Which occasions to dress for: from the brief's answers, or all of them. */
const CONTEXT_ID = [[/office|work/, "office"], [/everyday|weekend|casual/, "everyday"], [/date|dinner|evening/, "date"], [/party|going out|night out|club/, "party"],
  [/outdoor|photo|walk/, "outdoor"],
  [/hik|hill|trail/, "hiking"], [/travel|trip/, "travel"], [/loung|home/, "lounge"], [/gym|train|sport/, "gym"], [/beach|summer|holiday/, "beach"]];
export function occasionsFor(brief, formulas) {
  const all = formulas || DEFAULT_FORMULAS;
  const want = new Set();
  for (const c of (brief && brief.contexts) || []) for (const [rx, id] of CONTEXT_ID) if (rx.test(String(c).toLowerCase())) want.add(id);
  if (!want.size) return all;
  if (want.has("everyday")) want.add("date"); // a date night goes with an everyday wardrobe
  return all.filter(f => want.has(f.id));
}

/* The single new pieces that would do most for your outfits: in the most looks, in the best ones, going with the most of
   what you own. */
export function nextBuys(result, owned, n = 3) {
  const score = new Map();
  for (const occ of result) for (const l of occ.looks) {
    const buys = l.pieces.filter(p => !p.c.owned);
    for (const p of buys) {
      const e = score.get(p.c.id) || {c: p.c, looks: 0, occasions: new Set(), s: 0};
      e.looks++;
      // A piece that completes a look with what you already own counts for most; inspiration looks count a little.
      if (l.mode === "few") { e.occasions.add(occ.formula.name); e.s += 3 / l.buys + l.s * 0.2; }
      else e.s += 0.5 + l.s * 0.05;
      score.set(p.c.id, e);
    }
  }
  const ownCols = owned.map(p => p.colour).filter(Boolean);
  const rows = [...score.values()].map(e => {
    const fit = ownCols.length ? ownCols.reduce((t, c) => t + pairScore(e.c.colour, c), 0) / ownCols.length : 0;
    return Object.assign(e, {total: e.s + e.occasions.size * 1.5 + fit * 2 + e.c.value});
  }).sort((a, b) => b.total - a.total);
  const out = [], roles = new Set();
  for (const r of rows) { if (roles.has(r.c.role)) continue; roles.add(r.c.role); out.push(r); if (out.length >= n) break; }
  return out.map(r => ({c: r.c, occasions: [...r.occasions], looks: r.looks}));
}

/* Today's look: the best one you can wear right now (weekday: office if you dress for it, else everyday). */
export function todayLook(result, now) {
  const d = new Date(now || Date.now()).getDay(), weekend = d === 0 || d === 6;
  const order = weekend ? ["everyday", "outdoor", "travel", "date"] : ["office", "everyday", "outdoor", "travel"];
  for (const want of ["own", "few"]) {
    for (const id of order) {
      const occ = result.find(r => r.formula.id === id);
      const l = occ && occ.looks.find(x => x.mode === want);
      if (l) return {occasion: occ.formula, look: l};
    }
  }
  const any = result.find(r => r.looks.length);
  return any ? {occasion: any.formula, look: any.looks[0]} : null;
}
