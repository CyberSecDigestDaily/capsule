/* Capsule taste engine. Pure functions, no DOM: the page (app.js) and the Worker (worker/review.js) both use it.

   Every piece is described as a bag of traits ("c:olive", "x:waffle", "b:universal-works", "r:knit" ...). Your
   reactions teach an affinity per trait, on top of a prior from your style brief. A piece scores by the traits it
   carries, plus outfit gaps, deals and freshness, minus fatigue. One slot in five is a labelled wildcard so the
   model keeps testing things it knows little about. Old signals fade (half-life ~3 months by default). */

export const ENGINE_VERSION = 1;

/* ------------------------------------------------------------------ vocabulary */
// Colour families. The first colour named in a product's title (or variant) wins, longest phrase on a tie.
export const COLOURS = {
  charcoal: ["charcoal", "graphite", "anthracite", "dark grey", "dark gray", "slate", "gunmetal"],
  navy: ["navy", "dark navy", "midnight", "ink", "marine", "dark blue", "deep blue", "nautical"],
  olive: ["olive", "olive green", "army green", "military green", "moss", "fatigue", "loden", "sage", "green olive", "dusty olive"],
  khaki: ["khaki", "army", "military", "dark khaki"],
  stone: ["stone", "putty", "sand", "beige", "fawn", "bone", "dune", "pebble", "sesame", "biscuit"],
  taupe: ["taupe", "mushroom", "mole", "greige", "dove"],
  "washed-blue": ["washed blue", "faded blue", "chambray", "mid blue", "denim blue", "blue", "bleach blue", "stone blue"],
  "light-blue": ["light blue", "pale blue", "sky blue", "sky", "powder blue", "ice blue", "baby blue", "cornflower"],
  oatmeal: ["oatmeal", "ecru", "natural", "undyed", "oat", "flax", "wheat"],
  cream: ["cream", "off white", "off-white", "ivory", "vanilla", "chalk", "egret", "bone white", "milk", "sail", "cloud white"],
  white: ["white", "optic white", "bright white", "pure white"],
  grey: ["grey marl", "heather grey", "grey melange", "grey heather", "light grey", "marl", "grey", "gray", "ash", "silver grey", "smoke"],
  "bottle-green": ["bottle green", "forest green", "forest", "dark green", "racing green", "pine", "hunter green", "spruce", "evergreen", "green"],
  indigo: ["indigo", "raw", "rinse", "rinsed", "dark wash", "raw denim", "one wash", "dark indigo", "rigid"],
  black: ["black", "jet black", "jet", "onyx"],
  brown: ["brown", "chocolate", "dark brown", "coffee", "espresso", "walnut", "cocoa", "chestnut", "bark", "earth", "umber", "mocha", "beaver"],
  tan: ["tan", "camel", "tobacco", "cognac", "caramel", "toffee", "maple", "honey", "whisky", "whiskey", "cinnamon brown"],
  burgundy: ["burgundy", "oxblood", "maroon", "wine", "claret", "bordeaux", "plum", "merlot", "aubergine", "port"],
  rust: ["rust", "terracotta", "burnt orange", "brick", "copper", "paprika", "redwood"],
  mustard: ["mustard", "ochre", "yellow", "gold", "saffron", "turmeric", "amber"],
  red: ["red", "scarlet", "crimson", "cherry", "tomato", "pillar box"],
  orange: ["orange", "tangerine"],
  pink: ["pink", "rose", "blush", "salmon", "coral", "peach", "fuchsia", "magenta"],
  purple: ["purple", "lilac", "lavender", "violet", "mauve"],
  teal: ["teal", "turquoise", "aqua", "petrol", "mint", "jade"],
  "bright-blue": ["royal blue", "cobalt", "electric blue", "bright blue", "azure"],
  multi: ["multi", "multicolour", "multicolor", "colour block", "colourblock", "colorblock", "tie dye", "tie-dye", "rainbow"]
};
export const VIBRANT = new Set(["rust", "mustard", "red", "orange", "pink", "purple", "teal", "bright-blue"]);
const WASHED = ["washed", "faded", "garment dyed", "garment-dyed", "pigment dyed", "pigment-dyed", "vintage", "sun faded", "sun-faded",
  "overdyed", "over-dyed", "stonewash", "stone wash", "stonewashed", "enzyme", "worn in", "worn-in", "mineral wash", "dyed"];

export const FABRICS = {
  merino: ["merino", "extrafine merino", "extra fine merino"],
  lambswool: ["lambswool", "lambs wool", "lamb's wool", "shetland", "geelong"],
  cashmere: ["cashmere"],
  wool: ["wool", "melton", "boiled wool", "tweed", "alpaca", "mohair"],
  jersey: ["jersey", "loopback", "french terry", "terry", "supima", "pima", "slub jersey", "cotton jersey"],
  brushed: ["brushed", "brushed cotton", "flannel", "peached"],
  cord: ["corduroy", "cord", "cords", "needlecord", "jumbo cord", "babycord"],
  moleskin: ["moleskin"],
  waxed: ["waxed", "wax", "waxed cotton", "oilskin"],
  canvas: ["canvas", "twill", "duck", "drill", "ripstop", "sateen", "gabardine", "poplin", "oxford"],
  denim: ["denim", "selvedge", "selvage", "jeans", "jean"],
  linen: ["linen"],
  fleece: ["fleece", "polar fleece", "pile", "sherpa", "teddy", "polartec"],
  nylon: ["nylon", "polyamide", "technical", "gore-tex", "goretex", "softshell", "pertex", "polyester"],
  acrylic: ["acrylic"],
  suede: ["suede", "nubuck"],
  leather: ["leather", "crazy horse", "oiled leather", "pull-up", "pull up"],
  hemp: ["hemp"],
  satin: ["satin", "silk", "silky", "charmeuse"], velvet: ["velvet", "velour", "crushed velvet"],
  pvc: ["pvc", "vinyl", "latex", "patent"], "faux-fur": ["faux fur", "faux-fur", "shearling-look"], viscose: ["viscose", "rayon", "modal", "ecovero"]
};
export const TEXTURES = {
  waffle: ["waffle"], rib: ["rib", "ribbed"], cable: ["cable", "aran"], honeycomb: ["honeycomb"],
  herringbone: ["herringbone"], donegal: ["donegal", "fleck", "flecked", "nep", "neps", "nepp"], slub: ["slub"],
  textured: ["textured", "boucle", "bouclé", "seed stitch", "moss stitch", "pique", "piqué"],
  stripe: ["breton", "stripe", "striped", "stripes", "stripy"], pinstripe: ["pinstripe", "pin stripe"],
  check: ["check", "checked", "plaid", "tartan", "gingham", "houndstooth", "buffalo"], camo: ["camo", "camouflage"],
  fairisle: ["fair isle", "fairisle", "nordic", "jacquard", "intarsia"],
  graphic: ["graphic", "print", "printed", "slogan", "screen print", "all-over print", "artwork", "motif", "motifs", "illustrated", "illustration",
    "applique", "appliqué", "souvenir", "back print", "chest print", "front print", "photo print", "placement print"],
  floral: ["floral", "florals", "flower", "flowers", "ditsy", "rose print", "botanical", "rosebud"], animal: ["leopard", "zebra", "snake print", "snakeskin", "cow print", "animal print", "tiger print"],
  polka: ["polka dot", "polka-dot", "polka"], paisley: ["paisley"], lace: ["lace", "broderie", "pointelle", "crochet"],
  mesh: ["mesh", "sheer", "fishnet", "organza", "tulle", "chiffon"], sequin: ["sequin", "sequins", "sequinned", "sequined", "beaded", "embellished", "rhinestone", "diamante", "glitter", "metallic", "shimmer"]
};
export const FITS = {
  regular: ["regular fit", "classic fit", "regular"], relaxed: ["relaxed", "loose", "easy fit", "roomy", "generous fit"],
  slim: ["slim", "slim fit", "fitted", "muscle fit"], skinny: ["skinny", "super slim", "extra slim"],
  tapered: ["tapered", "taper", "slim taper", "regular taper"], straight: ["straight", "straight leg", "straight fit"],
  wide: ["wide", "wide leg", "baggy", "barrel", "balloon", "loose leg"], boxy: ["boxy"], oversized: ["oversized", "oversize"],
  cropped: ["cropped", "crop"], longline: ["longline", "long fit", "long length", "longer length", "tall"],
  raglan: ["raglan"], drop: ["drop shoulder", "drop-shoulder", "dropped shoulder", "dropped shoulders"],
  petite: ["petite"], tall: ["tall"], bodycon: ["bodycon", "body con", "figure hugging", "second skin", "sculpt", "sculpting"],
  flared: ["flare", "flared", "flares", "bootcut", "boot cut", "kick flare"], highrise: ["high rise", "high-rise", "high waist", "high-waisted", "high waisted"],
  lowrise: ["low rise", "low-rise", "extra low rise"]
};
export const DETAILS = {
  hood: ["hoodie", "hooded", "hood"], zip: ["quarter zip", "quarter-zip", "half zip", "half-zip", "1/4 zip", "full zip", "full-zip", "zip neck", "zip-up", "zip up"],
  crew: ["crew neck", "crewneck", "crew-neck", "crew"], vneck: ["v neck", "v-neck"], shawl: ["shawl"], mock: ["mock neck", "mock-neck", "roll neck", "rollneck", "funnel", "turtle neck", "turtleneck"],
  button: ["button", "buttoned", "henley"], lined: ["lined", "pile lined", "fleece lined", "quilted", "padded", "insulated", "thermal", "shearling"],
  waterproof: ["waterproof", "gore-tex", "goretex", "water repellent", "water-repellent", "dwr", "water resistant", "water-resistant"],
  pfcfree: ["pfc free", "pfc-free", "pfas free", "pfas-free", "fluorocarbon free", "fluorocarbon-free", "pfc0", "c0 dwr"],
  silver: ["silver ion", "polygiene", "anti-odour", "anti odour", "antimicrobial", "anti-microbial", "silver thread"],
  organic: ["organic", "gots", "oeko-tex", "oeko tex", "oekotex", "bluesign"], recycled: ["recycled"],
  // A plain "patch" is often a patch pocket or the leather patch on jeans: only patches that are a badge count.
  logo: ["logo", "badge", "logo patch", "patch logo", "woven patch", "embroidered patch", "embroidered", "embroidery", "branded", "monogram",
    "script", "crest", "emblem", "wordmark", "insignia"],
  // A small or tonal mark the shop's description mentions (the price checker writes it as "subtle-branding").
  smalllogo: ["subtle-branding", "subtle branding"],
  madeuk: ["made in england", "made in britain", "made in the uk", "made in scotland", "made in wales", "made in portugal", "made in italy", "made in japan"],
  pockets: ["cargo", "patch pocket", "chest pocket", "utility"],
  mini: ["mini"], midi: ["midi"], maxi: ["maxi"], cutout: ["cut out", "cut-out", "cutout", "keyhole"], backless: ["backless", "open back", "open-back", "low back", "low-back", "cowl back"],
  corset: ["corset", "corseted", "corsetry", "bustier", "boned"], ruffle: ["ruffle", "ruffled", "frill", "frilled", "frills", "tiered"],
  puff: ["puff sleeve", "puff-sleeve", "balloon sleeve", "puffed sleeve"], strappy: ["strappy", "spaghetti strap", "halter", "halterneck", "tie strap", "cami"],
  studs: ["studded", "studs", "spiked", "spikes", "grommet", "eyelet", "buckle", "buckles", "chain", "chains", "o-ring", "hardware"],
  platform: ["platform", "flatform", "chunky sole"], heel: ["heel", "heels", "heeled", "stiletto"],
  // Kit made for training (the gym occasion wants it).
  performance: ["running", "trail running", "training", "gym", "workout", "performance", "dri-fit", "dri fit", "quick dry", "quick-dry",
    "moisture wicking", "sweat wicking", "wicking", "technical tee", "run tee", "running tee", "running shorts", "training shorts"]
};
// Footwear silhouettes: the classics the brief names, and the chunky or trend shapes it rules out (trainers only).
const CLASSIC_SHOES = ["samba", "gazelle", "spezial", "campus", "janoski", "era", "authentic", "blazer", "air max 90", "air max 1", "990", "991",
  "992", "993", "574", "576", "1500", "wallabee", "chelsea", "chukka", "desert boot", "boston", "killshot"];
const CHUNKY_SHOES = ["chunky", "platform", "air max plus", "air max tn", "tn plus", "nyjah", "shox", "p-6000", "p6000", "vomero", "monarch",
  "9060", "1906", "2002r", "530", "gel-1130", "tl 2", "ozweego", "superstar adv"];
export const ROLES = [
  ["wallabee", ["wallabee"]], ["boot", ["chelsea", "boot", "boots", "chukka", "desert boot"]],
  // Heels, sandals and smart shoes only count as such on footwear (a "Derby jacket" is a jacket).
  ["heel", ["heel", "heels", "heeled", "stiletto", "stilettos", "court shoe", "court shoes", "pumps", "slingback", "slingbacks", "kitten heel"]],
  ["sandal", ["sandal", "sandals", "slider", "sliders", "slide", "slides", "flip flop", "flip flops", "flip-flops", "espadrille", "espadrilles"]],
  ["clog", ["clog", "clogs", "mule", "mules", "slipper", "slippers", "birkenstock", "boston"]],
  ["shoe", ["derby", "derbies", "brogue", "brogues", "oxfords", "oxford shoe", "oxford shoes", "loafer", "loafers", "monk strap", "double monk", "gibson", "apron derby",
    "mary jane", "mary janes", "ballet flat", "ballet flats", "ballet pump", "ballet pumps", "ballerina", "ballerinas", "flats"]],
  ["trainer", ["trainer", "trainers", "sneaker", "sneakers", "samba", "gazelle", "spezial", "janoski", "air max", "990", "991", "992", "993", "996", "574", "576", "1500", "shoe", "shoes", "plimsoll", "vulc"]],
  ["socks", ["socks", "sock"]], ["underwear", ["boxer", "boxers", "briefs", "trunks", "boxer shorts"]],
  ["beanie", ["beanie", "watch cap", "toque", "beret"]], ["cap", ["cap", "5 panel", "five panel", "6 panel", "baseball", "snapback", "bucket hat", "hat"]],
  ["scarf", ["scarf", "snood"]], ["gloves", ["gloves", "mittens", "glove"]], ["belt", ["belt", "harness"]],
  ["bag", ["bag", "tote", "backpack", "rucksack", "holdall", "sling", "pouch", "duffle bag", "camera", "handbag", "handbags", "crossbody", "clutch"]], ["watch", ["watch"]],
  // One-pieces and skirts before shirts and tees: a "shirt dress" is a dress.
  ["dress", ["dress", "dresses", "gown", "pinafore", "shirtdress"]],
  ["jumpsuit", ["jumpsuit", "jumpsuits", "playsuit", "playsuits", "romper", "boilersuit", "boiler suit", "dungarees", "dungaree", "overalls", "catsuit"]],
  ["skirt", ["skirt", "skirts", "skort", "skorts"]],
  ["overshirt", ["overshirt", "over shirt", "shirt jacket", "shacket", "cpo", "chore shirt"]], ["cardigan", ["cardigan", "shrug", "bolero"]],
  ["fleece", ["fleece", "polartec"]], ["jacket", ["jacket", "coat", "parka", "blouson", "harrington", "bomber", "m-65", "m65", "anorak", "gilet", "smock", "blazer",
    "trench", "body warmer", "bodywarmer", "puffer", "track top", "track jacket"]],
  ["hoodie", ["hoodie", "hooded sweat", "hooded"]], ["sweat", ["sweatshirt", "sweat", "crewneck sweat"]],
  ["knit", ["jumper", "sweater", "knit", "knitted", "lambswool", "merino", "roll neck", "rollneck", "quarter zip", "half zip", "pullover"]],
  ["top", ["blouse", "blouses", "bodysuit", "bodysuits", "corset", "corsets", "bustier", "cami", "camisole", "crop top", "tank top", "tank", "vest top", "bralette",
    "tube top", "halter top", "halterneck", "halter neck", "bandeau", "tunic"]],
  ["shirt", ["shirt", "oxford"]], ["tee", ["t-shirt", "tee", "t shirt", "henley", "long sleeve", "ls top", "top"]],
  ["shorts", ["shorts", "jorts", "denim short", "jean short", "cargo short", "cycling short", "biker short"]],
  ["jeans", ["jeans", "jean", "denim"]], ["jogger", ["jogger", "joggers", "sweatpant", "sweatpants", "track pant", "track pants", "trackpant", "trackpants", "track trousers", "lounge pant", "lounge pants", "sweat pant", "sweat pants", "legging", "leggings"]],
  ["chino", ["chino", "chinos", "cord", "cords", "pant", "pants", "fatigue", "trouser", "trousers", "pleated"]]
];
// The site's category for each role (outfit formulas and filters use these).
export const ROLE_CATEGORY = {
  tee: "Tees", shirt: "Shirts", overshirt: "Jackets & Overshirts", jacket: "Jackets & Overshirts", fleece: "Mid-layers & Knits",
  knit: "Mid-layers & Knits", cardigan: "Mid-layers & Knits", sweat: "Mid-layers & Knits", hoodie: "Mid-layers & Knits",
  top: "Tops", dress: "Dresses & Jumpsuits", jumpsuit: "Dresses & Jumpsuits", skirt: "Skirts",
  jeans: "Jeans", chino: "Chinos & Trousers", trouser: "Chinos & Trousers", jogger: "Joggers & Shorts", shorts: "Joggers & Shorts",
  trainer: "Footwear", boot: "Footwear", wallabee: "Footwear", clog: "Footwear", shoe: "Footwear", heel: "Footwear", sandal: "Footwear",
  socks: "Socks & Boxers", underwear: "Socks & Boxers", cap: "Accessories", beanie: "Accessories", scarf: "Accessories",
  gloves: "Accessories", belt: "Accessories", bag: "Accessories", watch: "Accessories"
};
// Price ceilings (full price) per role group; the brief's caps override these.
export const CAP_GROUP = {
  tee: "tee", shirt: "overshirt", overshirt: "overshirt", jacket: "jacket", fleece: "knit", knit: "knit", cardigan: "knit", sweat: "knit",
  hoodie: "knit", jeans: "jeans", chino: "chinos", trouser: "chinos", jogger: "chinos", shorts: "chinos", trainer: "trainers",
  boot: "boots", wallabee: "boots", shoe: "boots", clog: "trainers", socks: "tee", underwear: "tee", cap: "tee", beanie: "tee", scarf: "knit",
  gloves: "tee", belt: "tee", bag: "jacket", watch: "jacket", top: "tee", dress: "dresses", jumpsuit: "dresses", skirt: "chinos", heel: "boots", sandal: "trainers"
};
export const DEFAULT_CAPS = {tee: 40, knit: 120, overshirt: 120, jacket: 220, jeans: 110, chinos: 80, trainers: 130, boots: 220, dresses: 150};
const STYLE_WORDS = {
  workwear: ["chore", "carpenter", "work jacket", "workwear", "utility", "duck canvas", "double knee", "painter", "bakers", "coverall", "travail", "engineer", "work pant", "workshirt", "work shirt"],
  military: ["m-65", "m65", "field jacket", "fatigue", "army", "military", "cargo", "deck jacket", "jungle", "flight", "officer", "surplus", "gurkha"],
  scandi: ["minimal", "scandinavian", "nordic minimal"],
  "90s": ["fleece", "track top", "quarter zip", "half zip", "retro", "90s", "samba", "gazelle", "spezial", "air max", "anorak", "polar", "runner", "990", "574"],
  skate: ["skate", "janoski", "blazer low", "era", "sb ", "vulc", "skateboarding"],
  outdoor: ["hiking", "trail", "waterproof", "gore-tex", "goretex", "outdoor", "mountain", "camp", "fleece"],
  heritage: ["waxed", "harris tweed", "made in england", "made in scotland", "lambswool", "shetland", "moleskin", "wallabee", "chelsea", "brogue", "gansey", "guernsey"],
  smart: ["blazer", "suit", "tailored", "pleated", "wool trouser", "oxford shirt", "loafer", "loafers"],
  classic: ["trench", "tailored", "camel coat", "wool coat", "pea coat", "peacoat", "cashmere", "silk", "cigarette trouser", "court shoe", "slingback", "kitten heel", "pencil skirt", "wrap dress"],
  streetwear: ["streetwear", "cargo", "puffer", "track top", "tracksuit", "graphic", "oversized hoodie", "zip up hoodie", "baggy", "parachute"],
  y2k: ["y2k", "low rise", "low-rise", "baby tee", "butterfly", "rhinestone", "diamante", "velour", "micro mini", "halter", "capri", "bandana print"],
  alt: ["goth", "gothic", "pentagram", "occult", "skull", "skulls", "coffin", "witch", "witchy", "bats", "spider web", "cobweb", "harness", "studded",
    "spiked", "pvc", "vinyl", "fishnet", "creeper", "creepers", "crucifix", "vampire", "celestial", "corset", "chains", "velvet"],
  grunge: ["grunge", "punk", "distressed", "ripped", "destroyed", "safety pin", "band tee", "studs", "flannel", "tartan", "plaid", "moto", "biker"],
  party: ["bodycon", "cut out", "cut-out", "backless", "plunge", "sheer", "sequin", "sequins", "satin", "slip dress", "mini dress", "halterneck",
    "bustier", "corset", "strappy", "thigh split", "ruched", "open back", "bralette", "going out", "party", "sparkle", "glitter", "metallic", "feather"],
  romantic: ["floral", "ruffle", "ruffled", "frill", "frilled", "puff sleeve", "broderie", "bow", "bows", "milkmaid", "smocked", "shirred", "tiered",
    "rosebud", "ditsy", "gingham", "tea dress", "prairie", "lace trim", "sweetheart", "pointelle"],
  boho: ["boho", "bohemian", "crochet", "fringe", "fringed", "paisley", "peasant", "kaftan", "festival", "tie dye", "tie-dye", "western", "cowboy", "suede fringe", "patchwork"],
  preppy: ["cable knit", "polo", "rugby", "varsity", "pleated skirt", "cricket", "argyle", "tennis", "boat shoe", "button down", "button-down", "crest", "collegiate"],
  vintage: ["retro", "70s", "1970s", "60s", "1960s", "50s", "1950s", "seventies", "sixties", "groovy", "psychedelic", "disco", "swing dress", "pin up", "pin-up", "rockabilly", "tea dress"],
  athleisure: ["gym", "training", "seamless", "sports bra", "leggings", "yoga", "dri-fit", "workout", "cycling short", "biker short", "sculpt", "activewear"]
};
const STYLE_BRANDS = {
  workwear: ["universal works", "dickies", "carhartt", "uskees", "le laboureur", "vetra", "bleu de paname", "lee", "wrangler", "yarmouth oilskins", "community clothing", "albam", "orslow", "nigel cabourn", "arpenteur"],
  military: ["alpha industries", "nigel cabourn", "buzz rickson"],
  scandi: ["norse projects", "arket", "cos", "asket", "folk", "sunspel", "our legacy", "wood wood", "hope", "s.n.s. herning", "sns herning", "a.p.c.", "apc", "margaret howell", "mhl"],
  "90s": ["patagonia", "napapijri", "nike", "adidas", "new balance", "the north face", "columbia", "helly hansen"],
  skate: ["vans", "dickies", "carhartt", "nike sb", "polar", "converse"],
  outdoor: ["finisterre", "patagonia", "passenger", "fjallraven", "fjällräven", "snow peak", "arc'teryx", "rab", "salomon", "napapijri"],
  heritage: ["barbour", "gloverall", "solovair", "grenson", "sanders", "clarks", "john white", "blundstone", "dr. martens", "dr martens", "william lockie", "howlin", "lavenham", "private white"],
  streetwear: ["stussy", "stüssy", "supreme", "palace", "represent", "trapstar", "corteiz", "obey", "huf", "jordan", "air jordan", "bape", "a bathing ape", "daily paper", "kith", "jaded london", "minga london"],
  y2k: ["minga london", "jaded london", "daisy street", "i saw it first", "edikted"],
  alt: ["disturbia", "killstar", "new rock", "demonia", "hell bunny", "banned", "punk rave", "dark in love", "too fast"],
  grunge: ["the ragged priest", "minga london", "dr martens", "dr. martens"],
  party: ["oh polly", "pretty lavish", "meshki", "club l", "motel rocks", "white fox", "house of cb", "i saw it first"],
  romantic: ["rixo", "damson madder", "kitri", "never fully dressed", "nobody's child", "sister jane", "o pioneers", "doen", "dôen", "collectif"],
  boho: ["free people", "spell", "never fully dressed", "lucy & yak", "lucy and yak"],
  preppy: ["ralph lauren", "polo ralph lauren", "aime leon dore", "aimé leon dore", "gant", "tommy hilfiger", "lacoste", "rowing blazers", "j.crew", "jcrew", "sebago", "fred perry"],
  vintage: ["collectif", "hell bunny", "lucy & yak", "lucy and yak", "levi's vintage"],
  athleisure: ["tala", "adanola", "gymshark", "lululemon", "sweaty betty", "alo", "under armour"],
  classic: ["me+em", "jigsaw", "whistles", "reiss", "massimo dutti", "hobbs", "boden", "hush", "baukjen", "toteme"]
};
const SEASON = {
  winter: ["wool", "waxed", "fleece", "lined", "thermal", "cord", "corduroy", "shearling", "quilted", "moleskin", "flannel", "brushed",
    "knit", "jumper", "cardigan", "boot", "boots", "lambswool", "merino", "beanie", "scarf", "gloves", "parka", "padded", "puffer", "insulated"],
  summer: ["linen", "shorts", "short", "sandal", "sandals", "birkenstock", "swim", "seersucker", "short sleeve", "short-sleeve", "camp collar", "board short"]
};
/* What Claude's daily photo check can record about a piece (vision.json → the pool's "vi"): what the photo shows that
   the title doesn't say. The same names as the traits read from text, so taste learnt from either applies to both. */
export const VISION = new Set([
  ...Object.keys(COLOURS).map(k => "c:" + k), ...Object.keys(TEXTURES).map(k => "x:" + k), ...Object.keys(FABRICS).map(k => "f:" + k),
  ...Object.keys(FITS).map(k => "fit:" + k), ...Object.keys(DETAILS).map(k => "det:" + k), "det:chunky", "det:classic",
  ...Object.keys(STYLE_WORDS).map(k => "st:" + k), "sea:winter", "sea:summer", "w:washed"]);
// Brand aliases: one slug per brand however the shop spells it.
const BRAND_ALIAS = [
  [/^levi'?s.*/, "levis"], [/^adidas.*/, "adidas"], [/^nike.*/, "nike"], [/^carhartt.*/, "carhartt"], [/^new balance.*/, "new balance"],
  [/^dr\.? ?martens.*/, "dr martens"], [/^clarks.*/, "clarks"], [/^the north face.*/, "the north face"], [/^a\.p\.c\..*/, "apc"],
  [/^norse projects.*/, "norse projects"], [/^uniqlo.*/, "uniqlo"], [/^m&s.*|^marks.*spencer.*/, "m&s"], [/^vans.*/, "vans"],
  [/^patagonia.*/, "patagonia"], [/^fj[aä]llr[aä]ven.*/, "fjallraven"], [/^barbour.*/, "barbour"], [/^finisterre.*/, "finisterre"]
];

export const REASONS_NOPE = [["colour", "Colour"], ["fit", "Fit or cut"], ["fabric", "Fabric"], ["price", "Price"], ["brand", "Brand"],
  ["logo", "Logo or detail"], ["dressy", "Too dressy"], ["young", "Too young"], ["have", "Have one"]];
export const REASONS_LOVE = [["colour", "Colour"], ["texture", "Texture"], ["cut", "Cut"], ["brand", "Brand"], ["price", "Price"], ["versatile", "Goes with lots"]];
const REASON_GROUPS = {colour: ["c", "w"], fit: ["fit", "det"], fabric: ["f", "x"], price: ["p", "d"], brand: ["b", "s"], logo: ["det"],
  dressy: ["st"], young: ["st"], texture: ["x", "f"], cut: ["fit"], versatile: ["r", "c"]};

// How much each trait group counts when scoring. Colour and style matter most; the shop barely.
const G = {c: 1.0, w: 0.35, x: 0.7, f: 0.7, fit: 0.8, b: 0.8, st: 0.9, r: 0.55, s: 0.2, p: 0.5, d: 0.15, sea: 0.3, det: 0.35};
const groupOf = t => t.slice(0, t.indexOf(":"));

/* ------------------------------------------------------------------ text matching */
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RX = new Map();
function rx(word) {
  let r = RX.get(word);
  if (r) return r;
  const w = esc(word.toLowerCase()).replace(/ /g, "[\\s-]?");
  const left = /^[a-z0-9]/i.test(word) ? "(?<![a-z0-9])" : "";
  const right = /[a-z0-9]$/i.test(word) ? "(?![a-z0-9])" : "";
  r = new RegExp(left + w + right);
  RX.set(word, r);
  return r;
}
const compiled = new Map();
function patterns(vocab) {
  let c = compiled.get(vocab);
  if (!c) {
    c = Object.entries(vocab).map(([k, words]) => [k, words.map(w => [w, rx(w)])]);
    compiled.set(vocab, c);
  }
  return c;
}
/* "no logo", "not boxy", "logo-free", "rather than a drop shoulder" don't count as claims. */
const NEGATION = /(?:\b(?:no|not|non|without|zero|never|free of|minus|rather than|instead of|avoids?|unlike|isn't|aren't|nothing|less)\b[^.;:!?]{0,26}|\bnon-)$/;
const GLOBAL = new WeakMap();
function said(text, r) {
  if (!r.test(text)) return false;
  let g = GLOBAL.get(r);
  if (!g) { g = new RegExp(r.source, "g"); GLOBAL.set(r, g); }
  g.lastIndex = 0;
  let m;
  while ((m = g.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 34), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 8);
    if (!NEGATION.test(before) && !/^[\s-]?free\b/.test(after)) return true;
  }
  return false;
}
/* Every key of `vocab` whose words the text actually claims. */
function allIn(text, vocab) {
  const out = [];
  for (const [k, list] of patterns(vocab)) if (list.some(([, r]) => said(text, r))) out.push(k);
  return out;
}
/* The key named first in text (longest phrase wins a tie). */
function firstIn(text, vocab) {
  let best = null;
  for (const [k, list] of patterns(vocab)) {
    for (const [w, r] of list) {
      const m = r.exec(text);
      if (m && (!best || m.index < best.i || (m.index === best.i && w.length > best.len))) best = {k, i: m.index, len: w.length};
    }
  }
  return best ? best.k : null;
}
export const norm = s => String(s == null ? "" : s).toLowerCase().replace(/[®™]/g, "").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
export const slug = s => norm(s).replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
export function brandSlug(b) {
  let s = norm(b).replace(/\s*(clothing|co\.?|ltd|apparel|uk)$/g, "").trim();
  for (const [re, to] of BRAND_ALIAS) if (re.test(s)) { s = to; break; }
  return slug(s);
}
/* Stable key for any product: host + path, lower case, no query, plus the colour when one listing holds several. */
export function itemKey(url, variant) {
  const u = String(url || "").trim().replace(/^https?:\/\/(www\.)?/i, "").split("#")[0];
  const [path, q] = u.split("?");
  let k = path.replace(/\/+$/, "").toLowerCase();
  const colour = /colorDisplayCode=(\d+)/i.exec(q || "");
  if (colour) k += "~c" + colour[1];
  else if (variant) k += "~" + slug(variant);
  return k.slice(0, 180);
}
/* Colourways of one product share a family: brand (or shop host) + the name without its colour + kind. "Milton Cord
   Trousers, Brown" and "..., Dark Blue" are one family; so are "Classic T-Shirt in Slate" and "... in Petrol Blue".
   The brand's own name and the word for the kind of piece are dropped too, so "Carhartt WIP Chase Sweatshirt" at one
   shop and "Chase Sweat" at another are the same piece. Passing on one hides the others, unless the colour was the
   problem. */
let COLOUR_WORDS = null;
export const hostOf = u => String(u || "").replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0].toLowerCase();
/* Plain words for the kind of piece only (not "roll neck", "merino" or "cargo": those tell two pieces apart). */
const KIND_NOUNS = {
  tee: ["tee", "tees", "tshirt"], sweat: ["sweatshirt", "sweat"], hoodie: ["hoodie", "hooded sweatshirt", "hooded sweat"],
  knit: ["jumper", "sweater", "knit", "pullover"], cardigan: ["cardigan"], fleece: ["fleece"], jacket: ["jacket", "coat"],
  overshirt: ["overshirt", "over shirt", "shirt jacket"], shirt: ["shirt"], jeans: ["jeans", "jean"],
  chino: ["chinos", "chino", "trousers", "trouser", "pants", "pant"], trouser: ["trousers", "trouser", "pants", "pant"],
  jogger: ["joggers", "jogger", "sweatpants", "sweat pants"], shorts: ["shorts", "short"],
  trainer: ["trainers", "trainer", "sneakers", "sneaker", "shoes", "shoe"], boot: ["boots", "boot"], wallabee: ["shoes", "shoe", "boots", "boot"],
  clog: ["clogs", "clog", "slippers", "slipper"], shoe: ["shoes", "shoe"], beanie: ["beanie", "hat"], cap: ["cap", "hat"], socks: ["socks", "sock"],
  scarf: ["scarf"], gloves: ["gloves", "glove"], bag: ["bag"], belt: ["belt"], top: ["top", "tops", "blouse", "cami", "bodysuit"],
  dress: ["dress"], jumpsuit: ["jumpsuit", "playsuit", "dungarees"], skirt: ["skirt"], heel: ["heels", "heel"], sandal: ["sandals", "sandal"]
};
const ROLE_WORDS = new Map();
function roleNouns(role) {
  if (!role) return null;
  let r = ROLE_WORDS.get(role);
  if (r === undefined) {
    const words = (KIND_NOUNS[role] || []).slice().sort((a, b) => b.length - a.length);
    r = words.length ? new RegExp("(?<![a-z0-9])(?:" + words.map(w => esc(w).replace(/ /g, "[\\s-]?")).join("|") + ")(?![a-z0-9])", "g") : null;
    ROLE_WORDS.set(role, r);
  }
  return r;
}
export function familyOf(brand, name, role, url) {
  if (!COLOUR_WORDS) COLOUR_WORDS = new Set(Object.values(COLOURS).flat());
  let n = norm(name).replace(/\|/g, " ");
  const comma = n.lastIndexOf(",");
  if (comma > 2) n = n.slice(0, comma);
  n = n.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const m = /^(.{3,}?)\s+(?:in|-|–|—|\/)\s+(.+)$/.exec(n);
  if (m && firstIn(m[2], COLOURS)) n = m[1];
  // Colour words left at the end ("Skate Shoes Egret", "Waffle Crew Dark Navy").
  let words = n.split(" ");
  for (let guard = 0; guard < 4 && words.length > 2; guard++) {
    let cut = 0;
    for (const k of [3, 2, 1]) if (words.length - k >= 2 && COLOUR_WORDS.has(words.slice(-k).join(" "))) { cut = k; break; }
    if (!cut) break;
    words = words.slice(0, -cut);
  }
  n = words.join(" ").replace(/[\s/–—-]+$/, "");
  // The brand's name at the start, said by the shop ("Carhartt WIP Chase Sweat" vs "Chase Sweat").
  const bw = norm(brand).replace(/[^a-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
  for (const pre of bw ? [bw, bw.split(" ")[0]] : []) {
    if (pre.length >= 3 && n.startsWith(pre + " ")) { n = n.slice(pre.length + 1).trim(); break; }
  }
  n = n.replace(/\b(?:men'?s|unisex)\b/g, " ").replace(/\b(?:t|tee)[\s-]?shirts?\b/g, "tee");
  // The word for the kind of piece ("Sweatshirt" / "Sweat", "Jumper" / "Sweater"): the role says it already.
  const rn = roleNouns(role);
  const core = rn ? n.replace(rn, " ").replace(/\s+/g, " ").trim() : n;
  const s = slug(core.length >= 2 ? core : n);
  const b = brandSlug(brand) || slug(hostOf(url));
  return b && s ? `${b}|${s}|${role || ""}` : "";
}
/* One listing, whatever colour: host + path. */
export function pidOf(url) {
  const u = String(url || "").trim().replace(/^https?:\/\/(www\.)?/i, "").split(/[?#]/)[0];
  return u.replace(/\/+$/, "").toLowerCase().slice(0, 180);
}
/* The photo itself (no size or cache query, no Shopify size suffix): two listings with one photo are one piece. */
export function imgOf(url) {
  const u = String(url || "").trim().replace(/^https?:\/\/(www\.)?/i, "").split(/[?#]/)[0].toLowerCase();
  if (!u || !/\.(jpe?g|png|webp|avif)$/.test(u)) return "";
  return u.replace(/_(\d+x\d*|\d*x\d+|small|medium|large|grande|compact|master)(?=\.[a-z]+$)/, "").slice(0, 240);
}

/* ------------------------------------------------------------------ items */
/* Published data is treated as untrusted: numbers are numbers, text is text, before anything renders it. */
const N = v => { const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v; return typeof n === "number" && isFinite(n) ? n : null; };
const T = (v, max = 300) => v == null ? "" : String(v).slice(0, max);
const SIZE_TOKEN = /^[A-Z0-9./]{1,10}$/;
// The owner's house rules, as the scraper flags them on pool pieces: hidden in his view only.
export const HOUSE = new Set(["white", "loud", "red", "brand", "blazer", "veto"]);
/* One shape for watch-list items, approved finds, picks and pool items. */
export function normItem(raw, kind) {
  const r = raw || {};
  let it;
  if (kind === "pool") {
    it = {kind, url: r.u, brand: r.b, name: r.n, store: r.s, category: r.c, role: r.r, price: r.p, was: r.w || null, disc: r.d || 0,
      image: r.i, text: r.t || "", firstSeen: r.f || null, size: r.z || "", alt: r.x || [], src: r.src || "", inStock: true,
      variant: r.v || undefined, colourHint: r.v || "",
      // Every size in stock for this colour (newer data); older data only says it's in Don's size.
      sizes: Array.isArray(r.zs) ? r.zs.map(String).filter(z => SIZE_TOKEN.test(z)).slice(0, 40) : null,
      // Department (menswear unless the shop said womenswear or unisex), and the owner's house flags (his view only).
      dept: r.g === "w" || r.g === "u" ? r.g : "m", house: Array.isArray(r.h) ? r.h.map(String).filter(h => HOUSE.has(h)) : [],
      // Price watch: the lowest and highest prices seen (only when they differ from today's) since ps.
      lo: N(r.lo), hi: N(r.hi), ps: /^\d{4}-\d{2}-\d{2}$/.test(String(r.ps || "")) ? r.ps : null,
      // Claude's photo check (null: not looked at yet) and the shop's sleeve measurements per size, in cm.
      vision: Array.isArray(r.vi) ? r.vi.map(String).filter(t => VISION.has(t)).slice(0, 24) : null,
      sleeves: sleevesOf(r.sl), sleeveFrom: r.slm === "cb" ? "cb" : "shoulder"};
  } else if (kind === "watch") {
    it = {kind, id: r.id, url: r.url, brand: r.brand, name: r.name, store: r.store, category: r.category, role: r.role,
      price: r.price ?? r.last_price ?? r.last_seen_price ?? null, was: r.was || null, disc: r.discount_pct || 0, image: r.image,
      text: (r.fit && r.fit.note ? r.fit.note : "").slice(0, 300), firstSeen: null, size: r.size, alt: r.alt_sizes || [],
      inStock: r.in_stock !== false && r.signal !== "SOLD OUT" && r.signal !== "LINK ERROR", signal: r.signal, target: r.target,
      bought: !!r.bought, tier: r.tier, fit: r.fit || null, variant: r.variant, colourHint: r.variant || ""};
  } else {
    // find or pick
    it = {kind, url: r.url, brand: r.brand, name: r.name, store: r.store, category: r.category, role: r.role,
      price: r.price_now ?? r.price ?? null, was: r.was || null, disc: r.discount_pct || 0, image: r.image,
      text: [r.why, r.colour, (r.fit_words || []).join(" "), r.composition].filter(Boolean).join(" ").slice(0, 300),
      firstSeen: kind === "pick" ? null : (r.first_seen || null), size: r.size, alt: [], inStock: r.in_stock !== false && !r.verify_error,
      variant: r.variant, why: kind === "pick" ? r.why : undefined, short: r.short, colourHint: r.colour || r.variant || ""};
  }
  for (const k of ["price", "was"]) it[k] = N(it[k]);
  it.disc = Math.max(0, Math.min(99, Math.round(N(it.disc) || 0)));
  for (const k of ["url", "image"]) it[k] = /^https?:\/\//i.test(String(it[k] || "")) ? T(it[k], 700) : "";
  for (const k of ["brand", "name", "store", "category", "colourHint"]) it[k] = T(it[k], k === "name" ? 160 : 80);
  it.text = T(it.text, 300);
  if (it.variant != null) it.variant = T(it.variant, 60);
  if (!ROLE_CATEGORY[it.role]) it.role = null;
  if (!it.dept) it.dept = "m";
  if (!it.house) it.house = [];
  it.key = itemKey(it.url, it.variant);
  if (!it.role) it.role = roleOf(`${it.name} ${it.category || ""}`, it.category);
  it.role = refineRole(it.role, it.name);
  it.category = it.category || ROLE_CATEGORY[it.role] || "Other";
  it.traits = traitsOf(it);
  if (it.vision && it.vision.length) {
    // The photo wins where it's sure: its colour replaces the one read from the title; its other traits join in.
    const tr = it.vision.some(t => t.startsWith("c:")) ? it.traits.filter(t => !t.startsWith("c:")) : it.traits.slice();
    for (const t of it.vision) if (!tr.includes(t)) tr.push(t);
    it.traits = tr;
  }
  it.fam = familyOf(it.brand, it.name, it.role, it.url);
  it.pid = pidOf(it.url);
  it.img = imgOf(it.image);
  return it;
}

/* A shop's sleeve measurements, {size: cm}, kept only when they're plausible (35-110 cm). */
function sleevesOf(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    const n = Number(x);
    if (/^[A-Z0-9]{1,5}$/.test(k) && isFinite(n) && n >= 35 && n <= 110) out[k] = Math.round(n * 10) / 10;
  }
  return Object.keys(out).length ? out : null;
}
// Tops whose sleeves matter (a tee's short sleeve doesn't).
const SLEEVED = new Set(["shirt", "overshirt", "jacket", "fleece", "knit", "cardigan", "sweat", "hoodie"]);
// A sleeve measured from the shoulder seam leaves out half the shoulders: about this much less than centre back to cuff.
const CB_EXTRA = 23;
/* Does this piece's sleeve reach your wrist in your size? Everything is in centre-back terms (the bone at the base of the
   back of your neck, over the shoulder, to the wrist), like the Sleeve setting in About you. who: {reach, profile}; with
   no Sleeve set it's a guess from your height (longer with "Long arms and legs"). Returns {size, have, need, short, approx}
   or null when it can't tell. */
export function sleeveCheck(it, who, sizes) {
  if (!it || !it.sleeves || !SLEEVED.has(it.role)) return null;
  const w = who || {}, pr = w.profile || {};
  let need = w.reach || null, guess = false;
  if (!need && pr.height) { need = Math.round(pr.height * 0.487 + (String(pr.build || "").split("|").includes("tall") ? 3 : 0)); guess = true; }
  if (!need) return null;
  const outer = (sizes && sizes.outer) || pr.outer, top = (sizes && sizes.top) || pr.top;
  const size = (it.role === "jacket" ? [outer, top] : [top]).find(z => z && it.sleeves[z] != null);
  if (!size) return null;
  const raw = it.sleeves[size], fromCb = it.sleeveFrom === "cb", have = Math.round(fromCb ? raw : raw + CB_EXTRA);
  const approx = guess || !fromCb;
  return {size, have, need, short: have < need - (approx ? 3 : 1.5), approx, raw, from: fromCb ? "cb" : "shoulder"};
}

/* What the price watch says about a piece's price today: a drop we saw happen, the lowest in the time we've watched, a
   price that was lower recently, or a "sale" price that hasn't moved. today: 'YYYY-MM-DD'. */
export function priceFacts(it, today) {
  const out = {drop: 0, lowest: false, higher: 0, flat: false, days: 0};
  if (!it || it.price == null) return out;
  const days = it.ps && today ? daysBetween(it.ps, today) : 0;
  out.days = Math.max(0, days);
  if (it.hi != null && it.hi > it.price) out.drop = Math.round((it.hi - it.price) * 100) / 100;
  if (it.lo != null && it.lo < it.price) out.higher = Math.round((it.price - it.lo) * 100) / 100;
  else if (out.days >= 14) out.lowest = true;
  if ((it.disc || 0) >= 10 && !out.drop && out.days >= 21) out.flat = true;
  return out;
}

/* ------------------------------------------------------------------ sizes */
/* Your sizes, from About you, the brief, or (for the owner) the watch list's: {top, trw, trl, shoe}. */
const TOP_ROLES = new Set(["tee", "shirt", "overshirt", "jacket", "fleece", "knit", "cardigan", "sweat", "hoodie", "top", "dress", "jumpsuit"]);
const LEG_ROLES = new Set(["jeans", "chino", "trouser"]);
const LOOSE_LEG = new Set(["jogger", "shorts", "skirt"]);
export function sizesFrom(profile, brief, fallback) {
  const p = profile || {}, b = (brief && brief.sizes) || {}, f = fallback || {};
  const top = p.top || (SIZES.includes(String(b.top || "").toUpperCase()) ? String(b.top).toUpperCase() : null) ||
    (SIZES.includes(String(f.top || "").toUpperCase()) ? String(f.top).toUpperCase() : null);
  const num = v => { const m = /(\d{1,2}(?:\.5)?)/.exec(String(v == null ? "" : v)); return m ? Number(m[1]) : null; };
  const wtop = p.wtop || (W_SIZES.includes(String(b.wtop || "").toUpperCase()) ? String(b.wtop).toUpperCase() : null);
  return {top: top || null, trw: p.trw || num(b.waist) || num(f.waist), trl: p.trl || num(b.leg) || num(f.leg), shoe: p.shoe || num(b.shoe) || num(f.shoe),
    dress: p.dress || num(b.dress) || null, wtop: wtop || null};
}
// A UK dress size as letters (brands vary: 10 is S or M), and as a jeans waist in inches.
const DRESS_LETTERS = {4: ["XXS"], 6: ["XS"], 8: ["S", "XS"], 10: ["S", "M"], 12: ["M"], 14: ["L", "M"], 16: ["L", "XL"], 18: ["XL"], 20: ["XXL", "XL"],
  22: ["XXL", "3XL"], 24: ["3XL"], 26: ["3XL"]};
const DRESS_WAIST = {4: 23, 6: 24, 8: 26, 10: 27, 12: 29, 14: 31, 16: 33, 18: 35, 20: 37, 22: 39, 24: 41, 26: 43};
const sameTop = (t, top) => t === top || (t.includes("/") && t.split("/").includes(top)) || (top === "XXL" && t === "2XL") || (top === "3XL" && t === "XXXL");
function shoeFits(t, uk, womens) {
  const m = /^(UK|EU|US)(\d{1,2}(?:\.5)?)$/.exec(t);
  if (!m) return false;
  const n = Number(m[2]);
  if (m[1] === "UK") return Math.abs(n - uk) < 0.26;
  // EU runs about 33 above UK at a UK 5 and 34.5 above at a UK 10 (brands vary by half a size).
  if (m[1] === "EU") return Math.abs(n - (33 + uk + Math.max(0, uk - 5) * 0.3)) <= 0.6;
  return Math.abs(n - (womens ? 2 : 0.5) - uk) <= 0.5; // US men's run half a size above UK, women's two
}
/* Is this piece in stock in your size? Pieces without a size list (older data, one-size things) count as yes. */
export function sizeOk(it, us) {
  const zs = it && it.sizes;
  if (!zs || !zs.length || !us) return true;
  const role = it.role;
  if (FOOTWEAR.has(role)) return !us.shoe || zs.some(t => shoeFits(t, us.shoe, it.dept === "w"));
  const hasD = zs.some(t => /^D\d/.test(t));
  if (it.dept === "w" || hasD) {
    // Womenswear: your UK dress size, or the letters (and jeans waists) that go with it. No womenswear sizes given: show it.
    if (!us.dress && !us.wtop) return true;
    if (us.dress && zs.includes("D" + us.dress)) return true;
    if (womensLetters(zs, us)) return true;
    const waist = us.dress && DRESS_WAIST[us.dress];
    return !!waist && zs.some(t => { const m = /^W(\d{2})/.exec(t); return !!m && Math.abs(Number(m[1]) - waist) <= 1; });
  }
  if (it.dept === "u" && !us.top && !us.trw && (us.dress || us.wtop)) {
    // Unisex pieces for someone who gave womenswear sizes only: the letters, or the waist, that go with them.
    const waist = us.dress && DRESS_WAIST[us.dress];
    if (zs.some(t => /^W\d/.test(t)) && !zs.some(t => /^[XSML]/.test(t))) return !!waist && zs.some(t => { const m = /^W(\d{2})/.exec(t); return !!m && Math.abs(Number(m[1]) - waist) <= 1; });
    return !zs.some(t => /^[XSML]/.test(t)) || womensLetters(zs, us);
  }
  if (LEG_ROLES.has(role) || LOOSE_LEG.has(role)) {
    const w = us.trw, l = us.trl;
    const byLetter = us.top && zs.some(t => sameTop(t, us.top));
    if (!w) return LOOSE_LEG.has(role) ? (!us.top || byLetter || !zs.some(t => /^[XSML]/.test(t))) : true;
    const exact = zs.some(t => t === `W${w}L${l}` || t === `W${w}` || (!l && t.startsWith(`W${w}L`)));
    if (exact) return true;
    // Joggers and shorts usually come in S/M/L.
    return (LOOSE_LEG.has(role) || !zs.some(t => /^W\d/.test(t))) && !!byLetter;
  }
  if (TOP_ROLES.has(role)) return !us.top || zs.some(t => sameTop(t, us.top));
  return true;
}
function womensLetters(zs, us) {
  const want = us.wtop ? [us.wtop] : (DRESS_LETTERS[us.dress] || []);
  return want.length > 0 && zs.some(t => want.some(w => sameTop(t, w)));
}

/* Older data filed derbies under trainers and trackpants under chinos: put them right. */
export function refineRole(role, name) {
  const n = norm(name);
  if ((role === "trainer" || role === "boot") && /\b(?:derby|derbies|brogues?|oxfords?|loafers?|monk strap|double monk|gibson)\b/.test(n) && !/\bboots?\b/.test(n)) return "shoe";
  if (role === "chino" && /\btrack ?(?:pants?|trousers?)\b|\bjoggers?\b|\bsweat ?pants?\b|\blounge ?pants?\b/.test(n)) return "jogger";
  return role;
}
export function roleOf(text, category) {
  // "T-Shirt" isn't a shirt, and a polo shirt is closer to a tee: say so before matching (as pool_role() does).
  const t = norm(text).replace(/\b(?:t|tee)[\s-]?shirts?\b/g, "tee").replace(/\bpolo shirts?\b/g, "polo tee");
  const foot = /footwear/i.test(category || "");
  for (const [role, words] of ROLES) {
    if (foot && !FOOTWEAR.has(role)) continue;
    if (FOOT_ONLY.has(role) && !foot && !/\bshoes?\b/.test(t)) continue;
    if (words.some(w => rx(w).test(t))) return role;
  }
  return foot ? "trainer" : null;
}

export function colourOf(it) {
  const name = norm(it.name), hint = norm(it.colourHint);
  // The colour after the comma in "Bakers Jacket, Olive Green Twill" or the variant beats one in the model name.
  const tail = name.includes(",") ? name.slice(name.lastIndexOf(",") + 1) : "";
  return firstIn(hint, COLOURS) || firstIn(tail, COLOURS) || firstIn(name, COLOURS) || firstIn(norm(it.text).slice(0, 120), COLOURS);
}

const FOOTWEAR = new Set(["trainer", "boot", "wallabee", "clog", "shoe", "heel", "sandal"]);
const FOOT_ONLY = new Set(["shoe", "heel", "sandal"]);
export function traitsOf(it) {
  const name = norm(it.name), text = norm(`${it.name} ${it.colourHint || ""} ${it.text || ""}`), brand = norm(it.brand);
  const foot = FOOTWEAR.has(it.role);
  const out = new Set();
  if (it.role) out.add("r:" + it.role);
  const col = colourOf(it);
  if (col) out.add("c:" + col);
  if (WASHED.some(w => rx(w).test(text))) out.add("w:washed");
  for (const f of allIn(text, FABRICS)) out.add("f:" + f);
  const tx = allIn(text, TEXTURES);
  for (const x of tx) out.add("x:" + x);
  if (!tx.length && !foot) out.add("x:plain");
  if (!foot) for (const f of allIn(text, FITS)) out.add("fit:" + f);
  for (const d of allIn(text, DETAILS)) out.add("det:" + d);
  const b = brandSlug(it.brand || it.store);
  if (b) out.add("b:" + b);
  const st = slug(it.store || "");
  if (st && st !== b) out.add("s:" + st);
  for (const [style, words] of Object.entries(STYLE_WORDS)) {
    if (foot && style === "smart" && !/loafer/.test(name)) continue;
    if (words.some(w => said(text, rx(w)))) out.add("st:" + style);
  }
  for (const [style, brands] of Object.entries(STYLE_BRANDS)) if (brands.some(x => brand.startsWith(x))) out.add("st:" + style);
  if (foot) {
    // Model numbers come with letters stuck on ("M1906NK", "U9060", "ML574EVG"): read the number on its own.
    const model = name.replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2");
    if (CLASSIC_SHOES.some(w => rx(w).test(model))) out.add("det:classic");
    else if (it.role === "trainer" && CHUNKY_SHOES.some(w => rx(w).test(model))) out.add("det:chunky");
  }
  // A logo the title names is the point of the piece ("P-6 Logo Hoodie", "Box Logo Tee"): that's a graphic, unless the
  // title says it's small. Trucker, mesh and snapback caps carry a badge on the front.
  if (/(?<![a-z])logo(?![a-z])/.test(name) && !NEGATION.test(name.slice(0, name.search(/(?<![a-z])logo(?![a-z])/))) &&
    !/\b(?:small|tiny|mini|micro|subtle|tonal|discreet)[\s-]+(?:\w+[\s-]+)?logo\b/.test(name)) { out.add("det:logo"); if (!foot) out.add("x:graphic"); }
  if (it.role === "cap" && /\b(?:trucker|mesh|snapback)\b/.test(name)) out.add("det:logo");
  // A tee, sweat, hoodie or cap named after nothing but the brand ("Passenger T-Shirt, Blue Steel") is the brand's logo piece.
  if (["tee", "sweat", "hoodie", "cap", "beanie"].includes(it.role) && brand) {
    const core = name.replace(/,.*$/, "").replace(/\b(?:t[\s-]?shirts?|tees?|sweat(?:shirt)?s?|hoodies?|hooded|caps?|beanies?|crew(?:neck)?|men'?s|s\/s|l\/s|short sleeve|long sleeve|classic|essential|logo)\b/g, " ")
      .replace(/\s+/g, " ").trim();
    const b0 = brand.replace(/\s*(?:clothing|co\.?|ltd|apparel|uk)$/, "").trim();
    if (core && (core === b0 || b0.startsWith(core + " ") || core === b0.split(" ")[0])) out.add("det:logo");
  }
  // Collaborations ("adidas x Brain Dead", "X Wales Bonner"): the brief says no collabs.
  if (/(?:^|\s)x\s+[a-z0-9]/i.test(it.name || "") && !/\b\d+\s*x\s*\d+/.test(it.name || "")) out.add("det:collab");
  if (SEASON.winter.some(w => rx(w).test(name))) out.add("sea:winter");
  else if (SEASON.summer.some(w => rx(w).test(name))) out.add("sea:summer");
  if (it.disc >= 40) out.add("d:40"); else if (it.disc >= 25) out.add("d:25"); else if (it.disc >= 10) out.add("d:10");
  return [...out];
}
/* Price band relative to your ceiling for that kind of piece (depends on the brief, so it is added at score time). */
function priceTrait(it, caps) {
  const cap = capFor(it, caps);
  if (!cap || it.price == null) return null;
  const f = it.price / cap;
  return "p:" + (f <= 0.4 ? "low" : f <= 0.75 ? "mid" : f <= 1 ? "upper" : "over");
}
export function capFor(it, caps) {
  const g = CAP_GROUP[it.role] || "jacket";
  return (caps && caps[g]) || DEFAULT_CAPS[g] || 150;
}

/* ------------------------------------------------------------------ the brief (prior) */
const LEVEL = {love: 1.0, ok: 0, no: null};
const DEFAULT_NO = new Set(["red", "orange", "pink", "purple", "teal", "bright-blue", "multi"]);
// With soft rules (the brief's default), a "no" sinks a piece to the bottom instead of hiding it.
const RULE_WEIGHT = -2.5;
/* Turns the style brief into starting affinities and rules. Hard rules hide a piece outright. */
/* Briefs written by the questions (v2 and up) start from nothing but what the person said. Older briefs (the owner's)
   keep the house defaults the site was built on: vivid colours only washed, no graphics, no chunky soles or collabs,
   none of the cuts he rules out. */
export const legacyBrief = b => !!(b && b.rubric) || !(b && Number(b.v) >= 2);
export function priorOf(brief) {
  const b = brief || {}, prior = {}, hard = {}, soft = {};
  const legacy = legacyBrief(b);
  const softRules = !/^hard/.test(b.rules || "");
  const rule = (t, why) => { if (softRules) soft[t] = Math.min(soft[t] || 0, RULE_WEIGHT); else hard[t] = why; };
  const col = b.colours || {}, washedOnly = new Set(b.washed_only || []);
  for (const fam of Object.keys(COLOURS)) {
    // A colour you allow only washed isn't a "no": unwashed pieces in it are caught by washedMiss().
    const lv = col[fam] || (legacy && DEFAULT_NO.has(fam) && !washedOnly.has(fam) ? "no" : "ok");
    if (lv === "no") rule("c:" + fam, "colour");
    else prior["c:" + fam] = LEVEL[lv] ?? 0;
  }
  for (const [k, lv] of Object.entries(b.patterns || {})) {
    if (lv === "no") rule("x:" + k, "pattern"); else prior["x:" + k] = lv === "love" ? 0.45 : 0;
  }
  // Graphics and prints: the owner's brief never; for anyone else it's their answer about logos and graphics.
  if (legacy || b.logos === "none") hard["x:graphic"] = "graphic";
  else if (b.logos === "tiny") soft["x:graphic"] = -0.8;
  else if (b.logos === "love") prior["x:graphic"] = 0.5;
  for (const [k, lv] of Object.entries(b.fabrics || {})) {
    if (lv === "no") soft["f:" + k] = -2; else prior["f:" + k] = lv === "love" ? 0.5 : 0;
  }
  for (const s of b.styles || []) for (const st of s === "heritage" ? ["heritage", "outdoor"] : [s]) prior["st:" + st] = (prior["st:" + st] || 0) + 0.5;
  for (const br of b.brands_love || []) prior["b:" + brandSlug(br)] = 0.8;
  for (const br of b.brands_never || []) rule("b:" + brandSlug(br), "brand");
  // The owner's brief (no logos, texture over branding) counts as "none" unless it says otherwise.
  const logos = b.logos === "small-label" ? "tiny" : b.logos || (legacy ? "none" : "");
  if (logos === "none") soft["det:logo"] = -1.2; else if (logos === "tiny") soft["det:logo"] = -0.6;
  else if (logos === "love") prior["det:logo"] = 0.3; else soft["det:logo"] = -0.15;
  if (logos === "none") soft["det:smalllogo"] = -0.5; else if (logos === "love") prior["det:smalllogo"] = 0.1;
  // Cut: the brief's hard nos (the owner's brief: none of boxy, oversized, drop shoulder, skinny or cropped), then leanings.
  const cutsNo = Array.isArray(b.cuts_no) ? b.cuts_no : legacy ? ["boxy", "oversized", "drop", "skinny", "cropped"] : [];
  for (const k of cutsNo) if (["boxy", "oversized", "drop", "skinny", "cropped", "wide", "bodycon", "lowrise", "flared"].includes(k)) hard["fit:" + k] = "cut";
  if (b.leg === "relaxed" || b.leg === "wide") { prior["fit:relaxed"] = 0.3; if (b.leg === "wide") prior["fit:wide"] = 0.45; }
  else if (legacy || ["slim", "tapered", "slightly-tapered", "straight"].includes(b.leg)) { soft["fit:wide"] = -1.4; soft["fit:relaxed"] = -0.25; }
  if (b.leg === "flared") prior["fit:flared"] = 0.45;
  if (b.topfit === "longer") prior["fit:longline"] = 0.45;
  if ((b.fitprob || []).includes("middle")) soft["fit:slim"] = -0.5;
  if (b.leg === "slightly-tapered" || b.leg === "tapered") prior["fit:tapered"] = 0.35;
  if (b.leg === "straight") prior["fit:straight"] = 0.35;
  if (b.leg === "slim") prior["fit:slim"] = 0.3;
  for (const s of b.shoes || []) {
    const m = {wallabee: ["r:wallabee"], "winter-boot": ["r:boot", "det:waterproof", "det:lined"], "brown-chelsea": ["r:boot"], "black-chelsea": ["r:boot"],
      runner: ["st:90s"], terrace: ["st:90s"], skate: ["st:skate"], clog: ["r:clog"], hiking: ["st:outdoor"], loafer: ["st:smart"]}[s] || [];
    for (const t of m) prior[t] = (prior[t] || 0) + 0.3;
  }
  if ((b.shoes || []).length) prior["det:classic"] = 0.8;
  if (legacy) { soft["det:chunky"] = -1.5; soft["det:collab"] = -1.2; }
  const nt = new Set(b.nontoxic || []);
  if (nt.has("silver")) hard["det:silver"] = "treatment";
  if (nt.has("pfas")) soft["det:waterproof"] = (soft["det:waterproof"] || 0) - 0.35, prior["det:pfcfree"] = 0.5;
  if (nt.has("oeko")) prior["det:organic"] = 0.35;
  if (b.ethics === "big") prior["det:madeuk"] = 0.5, prior["det:recycled"] = 0.3;
  else if (b.ethics === "small") prior["det:madeuk"] = 0.2, prior["det:recycled"] = 0.1;
  // No categories chosen (or an empty list from the account) means every kind of piece, not none.
  const dept = new Set((Array.isArray(b.dept) ? b.dept : []).filter(d => d === "m" || d === "w"));
  if (!dept.size) dept.add("m");
  return {prior, hard, soft, softRules, cats: Array.isArray(b.categories) && b.categories.length ? new Set(b.categories) : null, brief: b, dept, legacy};
}

/* ------------------------------------------------------------------ about you (profile) */
/* Measurements and preferences from the You tab (cfg.profile, private to your account). Numbers are metric: cm, kg,
   UK shoe size, trouser waist and leg in inches as labelled. Shared with the Worker, which validates with cleanProfile. */
export const SIZES = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
export const W_SIZES = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL"];
export const DRESS_SIZES = [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26];
export const PROFILE = {
  num: {height: [120, 230], weight: [35, 250], chest: [60, 170], waist: [50, 170], seat: [60, 180], inseam: [50, 110], shoe: [2, 16], trw: [24, 50], trl: [24, 38],
    dress: [4, 26]},
  one: {fit: ["slim", "regular", "relaxed"], top: SIZES, wtop: W_SIZES, outer: SIZES, climate: ["cold", "cool-wet", "mild", "warm"], ship: ["gb", "ni", "ie"],
    skin: ["fair", "light", "medium", "olive", "brown", "deep"], hair: ["blonde", "red", "brown", "black", "grey"], units: ["metric", "imperial"]},
  many: {build: ["slim", "athletic", "broad", "middle", "solid", "tall"], avoid: ["wool", "synthetic", "acrylic", "linen", "fleece", "cord", "waxed"]}
};
export function cleanProfile(p) {
  const out = {};
  if (!p || typeof p !== "object" || Array.isArray(p)) return out;
  for (const [k, [lo, hi]] of Object.entries(PROFILE.num)) {
    const v = typeof p[k] === "string" && p[k].trim() !== "" ? Number(p[k]) : p[k];
    if (typeof v === "number" && isFinite(v) && v >= lo && v <= hi) out[k] = Math.round(v * 10) / 10;
  }
  for (const [k, list] of Object.entries(PROFILE.one)) if (list.includes(p[k])) out[k] = p[k];
  for (const [k, list] of Object.entries(PROFILE.many)) {
    const v = [...new Set(String(p[k] || "").split("|").filter(x => list.includes(x)))];
    if (v.length) out[k] = v.join("|");
  }
  // The town your weather comes from, if you picked one: "lat,lon|Name", to a tenth of a degree (about 10 km).
  const pl = placeOf(p.place);
  if (pl) out.place = `${pl.lat},${pl.lon}|${pl.name}`;
  return out;
}
export function placeOf(v) {
  const m = /^(-?\d{1,2}(?:\.\d)?),(-?\d{1,3}(?:\.\d)?)\|([\p{L}\p{M}0-9 .,'’()-]{1,60})$/u.exec(String(v || ""));
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? {lat, lon, name: m[3].trim()} : null;
}
const pset = v => new Set(String(v || "").split("|").filter(Boolean));
const AVOID = {wool: ["f:wool", "f:lambswool"], synthetic: ["f:nylon", "f:acrylic"], acrylic: ["f:acrylic"], linen: ["f:linen"],
  fleece: ["f:fleece"], cord: ["f:cord"], waxed: ["f:waxed"]};
/* What your profile does to the ranking: fit and build lean the cuts, height the lengths, climate the fabrics and
   finishes, fabrics you avoid sink, and your colouring nudges colours gently. */
export function profileBias(pr, now) {
  const prior = {}, soft = {};
  const add = (t, v) => { prior[t] = Math.round(((prior[t] || 0) + v) * 100) / 100; };
  const sink = (t, v) => { soft[t] = Math.min(soft[t] || 0, v); };
  if (!pr || !Object.keys(pr).length) return {prior, soft};
  const build = pset(pr.build);
  if (pr.fit === "slim") { add("fit:slim", 0.4); add("fit:tapered", 0.2); sink("fit:relaxed", -0.3); }
  else if (pr.fit === "regular") { add("fit:regular", 0.3); add("fit:straight", 0.1); }
  else if (pr.fit === "relaxed") { add("fit:relaxed", 0.45); add("fit:straight", 0.15); sink("fit:slim", -0.4); }
  if (build.has("middle")) { sink("fit:slim", -0.5); add("fit:regular", 0.2); }
  if (build.has("broad")) { sink("fit:slim", -0.3); add("fit:raglan", 0.25); }
  if (build.has("solid")) { sink("fit:slim", -0.3); add("fit:straight", 0.2); }
  if (build.has("athletic")) add("fit:tapered", 0.2);
  if (build.has("slim")) { add("fit:slim", 0.15); add("x:cable", 0.15); add("x:waffle", 0.1); }
  if (pr.seat && pr.waist && pr.seat - pr.waist >= 16) add("fit:tapered", 0.15); // athletic seat and thighs: room up top, taper below
  if (build.has("tall") || pr.height >= 188 || pr.inseam >= 86) add("fit:longline", 0.35);
  else if (pr.height && pr.height <= 170) sink("fit:longline", -0.4);
  // Height: petite ranges for 5'3" and under, tall ranges from 5'10" (womenswear) or 6'2" (menswear).
  if (pr.height && pr.height <= 160) { add("fit:petite", 0.8); sink("fit:tall", -1.2); }
  else if (pr.height && pr.height >= 178) { add("fit:tall", 0.5); sink("fit:petite", -1.5); }
  else if (pr.height) { sink("fit:petite", -0.8); sink("fit:tall", -0.8); }
  const mo = new Date(now || Date.now()).getUTCMonth(), winter = mo >= 9 || mo <= 2;
  if (pr.climate === "cold" || pr.climate === "cool-wet") {
    add("det:waterproof", pr.climate === "cool-wet" ? 0.3 : 0.15); add("det:lined", 0.2); sink("f:linen", -0.3);
    if (winter) add("sea:winter", 0.2);
  } else if (pr.climate === "warm") { add("f:linen", 0.3); sink("det:lined", -0.3); }
  for (const a of pset(pr.avoid)) for (const t of AVOID[a] || []) sink(t, -2);
  if (pr.hair === "red") { add("c:olive", 0.2); add("c:bottle-green", 0.2); add("c:navy", 0.15); add("c:brown", 0.1); for (const c of ["red", "orange", "pink"]) sink("c:" + c, -0.3); }
  if (pr.hair === "grey") { add("c:navy", 0.1); add("c:charcoal", 0.1); add("c:burgundy", 0.1); }
  if (pr.skin === "fair" || pr.skin === "light") { add("c:navy", 0.1); add("c:charcoal", 0.1); sink("c:mustard", -0.2); }
  else if (pr.skin === "medium" || pr.skin === "olive") { add("c:olive", 0.1); add("c:rust", 0.1); add("c:cream", 0.1); }
  else if (pr.skin === "brown" || pr.skin === "deep") { add("c:cream", 0.15); add("c:white", 0.1); add("c:rust", 0.1); add("c:mustard", 0.1); }
  return {prior, soft};
}
/* A rough size guide from measurements (or height and weight), for the You tab. Brands vary, so it's a guide. */
const TOP_CHEST = [["XS", 91], ["S", 97], ["M", 103], ["L", 109], ["XL", 116], ["XXL", 123]];
const TOP_WEIGHT = [["XS", 60], ["S", 70], ["M", 80], ["L", 93], ["XL", 105], ["XXL", 117]];
export function sizeAdvice(pr) {
  const p = pr || {}, out = {};
  if (p.chest) { out.top = (TOP_CHEST.find(([, hi]) => p.chest <= hi) || ["3XL"])[0]; out.topFrom = "chest"; }
  else if (p.weight && p.height) { out.top = (TOP_WEIGHT.find(([, hi]) => p.weight <= hi) || ["3XL"])[0]; out.topFrom = "height and weight"; }
  if (p.waist) out.trw = Math.round(p.waist / 2.54);
  if (p.inseam) out.trl = 2 * Math.round(p.inseam / 2.54 / 2);
  return out;
}

/* ------------------------------------------------------------------ learning */
// What each reaction is worth. Explicit taps dominate; quiet signals nudge.
export const SIGNAL = {love: 2.5, like: 1, no: -1, nope: -2.5, more: 1.5, save: 0.8, pricey: 0.8, own: 0.6, bought: 2.5,
  win: 0.7, loss: -0.5, open: 0.4, view: 0.15, linger: 0.25, ignored: -0.12};
export function signalOf(e) {
  if (!e) return 0;
  let v = {love: SIGNAL.love, like: SIGNAL.like, no: SIGNAL.no, nope: SIGNAL.nope}[e.s] || 0;
  if (e.more) v += SIGNAL.more;
  if (e.save) v += SIGNAL.save;
  if (e.pricey) v += SIGNAL.pricey;
  if (e.own) v += SIGNAL.own;
  if (e.bought) v += SIGNAL.bought;
  v += SIGNAL.win * Math.min(e.wins || 0, 5) + SIGNAL.loss * Math.min(e.losses || 0, 5);
  v += SIGNAL.open * Math.min(e.open || 0, 3) + SIGNAL.view * Math.min(e.view || 0, 4) + (e.linger ? SIGNAL.linger : 0);
  if (!e.s && !e.more && !e.save && !e.bought && !e.own && !e.pricey) v += SIGNAL.ignored * Math.min(Math.max(0, (e.shownTotal || 0) - 2), 5);
  return v;
}
const reacted = e => !!(e && (e.s || e.more || e.save || e.bought || e.own || e.pricey || e.wins || e.losses));
export {reacted};

/* Learn trait affinities from every entry (a stored reaction with a compact copy of the piece's traits). */
export function learn(entries, opts) {
  const o = opts || {}, now = o.now || Date.now(), half = (o.fadeDays || 90) * 864e5, since = o.resetAt ? Date.parse(o.resetAt) : 0;
  const sum = {}, wt = {};
  for (const [key, e] of Object.entries(entries || {})) {
    const traits = (e.f && e.f.tr) || (o.traitsFor && o.traitsFor(key)) || null;
    if (!traits || !traits.length) continue;
    const t = Date.parse(e.t || 0) || now;
    if (t < since) continue;
    const v = signalOf(e);
    if (!v) continue;
    const decay = Math.pow(0.5, Math.max(0, now - t) / half);
    const why = new Set(e.why || []);
    const target = new Set();
    for (const r of why) for (const g of REASON_GROUPS[r] || []) target.add(g);
    if (why.has("have")) continue; // "have one already" says nothing about taste
    for (const tr of traits) {
      const g = groupOf(tr);
      // A reason narrows the lesson: "not for me: colour" mostly teaches colour.
      const focus = target.size ? (target.has(g) ? 1 : (v < 0 ? 0.2 : 0.5)) : 1;
      sum[tr] = (sum[tr] || 0) + v * decay * focus;
      wt[tr] = (wt[tr] || 0) + decay * focus;
    }
  }
  const aff = {}, n = {};
  const K = 1.5;
  for (const tr of Object.keys(sum)) {
    aff[tr] = sum[tr] / (wt[tr] + K);
    n[tr] = wt[tr];
  }
  return {aff, n};
}

/* ------------------------------------------------------------------ the model */
/* traitsFor(key) lets entries without a snapshot (pieces you only scrolled past) still teach while the piece is listed. */
/* ------------------------------------------------------------------ looks like what you liked */
// How much each kind of trait says about the look of a piece, when comparing it with the ones you liked.
const VIBE_W = {st: 1.5, x: 1.2, f: 1.2, c: 1, fit: 1, det: 0.6, w: 0.5, sea: 0.3, b: 0.6};
const VIBE_SKIP = new Set(["det:zip", "det:crew", "det:button", "det:organic", "det:recycled", "det:pfcfree", "det:madeuk"]);
const VIBE_GROUP = {tee: "top", shirt: "top", top: "top", overshirt: "mid", knit: "mid", cardigan: "mid", sweat: "mid", hoodie: "mid", fleece: "mid",
  jacket: "outer", jeans: "bottom", chino: "bottom", trouser: "bottom", jogger: "bottom", shorts: "bottom", skirt: "bottom",
  dress: "dress", jumpsuit: "dress", trainer: "shoe", boot: "shoe", wallabee: "shoe", clog: "shoe", shoe: "shoe", heel: "shoe", sandal: "shoe",
  cap: "cap", beanie: "beanie", scarf: "scarf", gloves: "gloves", belt: "belt", bag: "bag"};
// About one piece in ten clears this against a few dozen likes: close enough to name the piece it resembles.
export const VIBE_MIN = 0.6;
function vibeBag(traits) {
  const bag = new Map();
  for (const t of traits || []) {
    const w = VIBE_W[t.slice(0, t.indexOf(":"))];
    if (w && !VIBE_SKIP.has(t)) bag.set(t, w);
  }
  return bag;
}
function vibeSim(a, b) {
  let inter = 0, uni = 0;
  for (const [t, w] of a) { uni += w; if (b.has(t)) inter += w; }
  for (const [t, w] of b) if (!a.has(t)) uni += w;
  return uni ? inter / uni : 0;
}
/* The piece you loved or liked that this one looks most like (the same kind of piece: knit with knit, boot with
   trainer), and how alike they are, 0-1. Not itself, and not another listing or colour of it. */
export function vibeOf(m, it) {
  if (!m || !m.likes || !m.likes.length || !it) return null;
  if (!m.vibeCache) m.vibeCache = new Map();
  if (m.vibeCache.has(it.key)) return m.vibeCache.get(it.key);
  const g = VIBE_GROUP[it.role], bag = vibeBag(it.traits);
  let best = null;
  if (g && bag.size >= 3) for (const l of m.likes) {
    if (l.g !== g || l.key === it.key || (it.fam && l.fam === it.fam) || (it.img && l.img === it.img)) continue;
    const sim = Math.min(1, vibeSim(bag, l.bag) * (l.love ? 1.1 : 1));
    if (!best || sim > best.sim) best = {sim: Math.round(sim * 100) / 100, like: l};
  }
  m.vibeCache.set(it.key, best);
  return best;
}
/* "the Universal Works lambswool crew": how a reason names a piece you liked. */
export function likeName(l) {
  const brand = String(l.b || "").trim();
  let core = String(l.n || "").split(",")[0].trim();
  if (brand && core.toLowerCase().startsWith(brand.toLowerCase())) core = core.slice(brand.length).trim();
  core = core.split(/\s+/).slice(0, 4).join(" ").toLowerCase();
  return `${brand ? brand + " " : ""}${core}`.trim().slice(0, 48);
}

export function makeModel({brief: brief0, entries, cfg, now, traitsFor}) {
  const c = cfg || {};
  // A "no" means no: it hides the piece everywhere unless you switch your no's to soft on the You tab (they then sink
  // to the bottom instead). The setting overrides the brief's answer.
  const brief = Object.assign({}, brief0 || {}, {rules: c.rules === "soft" ? "soft" : "hard"});
  const p = priorOf(brief);
  // About you: your profile leans cuts, lengths, fabrics and colours on top of the brief.
  const profile = cleanProfile(c.profile);
  const pb = profileBias(profile, now);
  for (const [t, v] of Object.entries(pb.prior)) p.prior[t] = Math.round(((p.prior[t] || 0) + v) * 100) / 100;
  for (const [t, v] of Object.entries(pb.soft)) p.soft[t] = Math.min(p.soft[t] || 0, v);
  const caps = Object.assign({}, DEFAULT_CAPS, (brief && brief.caps) || {}, c.caps || {});
  const counts = Object.assign({}, (brief && brief.counts) || {}, c.counts || {});
  const learned = learn(entries, {now, fadeDays: c.fadeDays || (brief && brief.fade_days) || 90, resetAt: c.resetAt, traitsFor});
  // Pieces you passed on: the same piece under another listing, another shop or another photo steps aside too, and so
  // do its other colourways unless the colour was the problem (or you have one).
  const fams = {}, pids = {}, imgs = {};
  for (const [k, e] of Object.entries(entries || {})) {
    if (!e || (e.s !== "nope" && e.s !== "no") || !e.f) continue;
    const hit = {key: k, name: e.f.n || "", s: e.s};
    const im = imgOf(e.f.i);
    if (im && !imgs[im]) imgs[im] = hit;
    if ((e.why || []).some(r => r === "colour" || r === "have")) continue;
    const f = familyOf(e.f.b, e.f.n, e.f.r, e.f.u);
    if (f && !fams[f]) fams[f] = hit;
    const pid = pidOf(e.f.u);
    if (pid && !pids[pid]) pids[pid] = hit;
  }
  // Pieces you loved or liked, newest first, so a new piece that looks like one of them can say so.
  const likes = [];
  for (const [k, e] of Object.entries(entries || {})) {
    if (!e || !e.f || !Array.isArray(e.f.tr) || (e.s !== "love" && e.s !== "like")) continue;
    const g = VIBE_GROUP[e.f.r];
    if (!g) continue;
    likes.push({key: k, love: e.s === "love", g, b: e.f.b || "", n: e.f.n || "", fam: familyOf(e.f.b, e.f.n, e.f.r, e.f.u), img: imgOf(e.f.i),
      bag: vibeBag(e.f.tr), t: String(e.et || e.t || "")});
  }
  likes.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));
  if (likes.length > 200) likes.length = 200;
  return {prior: p.prior, hard: p.hard, soft: p.soft, softRules: p.softRules, cats: p.cats, aff: learned.aff, n: learned.n, pins: c.pins || {},
    caps, counts, explore: c.explore ?? (brief && brief.explore) ?? 0.2, entries: entries || {}, brief: p.brief, profile, fams, pids, imgs,
    now: now || Date.now(), repeatDays: (brief && brief.repeat_days) || 14, dept: p.dept, likes,
    reach: reachOf(c.reach) || reachOf(brief && brief.reach_cm)};
}
const reachOf = v => (typeof v === "number" && v >= 70 && v <= 120 ? v : null);
/* The piece you passed on that hides this one (same photo, same listing, or another colour of it), or null. */
export function passedTwin(m, it) {
  if (!it || !m) return null;
  const e = m.entries[it.key];
  if (e && e.s) return null; // your own reaction to this exact piece wins
  const a = it.img && m.imgs && m.imgs[it.img];
  if (a && a.key !== it.key) return Object.assign({why: "same"}, a);
  const b = it.pid && m.pids && m.pids[it.pid];
  if (b && b.key !== it.key) return Object.assign({why: "family"}, b);
  const c = it.fam && m.fams && m.fams[it.fam];
  if (c && c.key !== it.key) return Object.assign({why: "family"}, c);
  return null;
}

/* A clothing piece in a colour you only wear washed (black, the vibrant ones), without a washed finish. */
export function washedMiss(m, it) {
  const traits = it.traits;
  const col = traits.find(t => t.startsWith("c:"));
  if (!col || !CLOTHING_ROLES.has(it.role) || traits.includes("w:washed") || m.pins[col] != null) return null;
  const fam = col.slice(2), b = m.brief || {};
  const washedOnly = b.washed_only || (legacyBrief(b) ? ["black", ...VIBRANT] : []);
  if (!washedOnly.includes(fam)) return null;
  if (fam === "black" && it.role === "jeans" && (b.denim || []).includes("black")) return null;
  return fam;
}
/* October to March. */
export const outOfSummer = m => { const mo = new Date((m && m.now) || Date.now()).getUTCMonth(); return mo >= 9 || mo <= 2; };
/* Summer pieces out of season show only when they're reduced (the brief's "now, if they're on sale"). */
export function offSeason(m, it) {
  if (!it.traits.includes("sea:summer") || (m.brief && m.brief.summer === "always")) return false;
  return outOfSummer(m) && !((it.disc || 0) >= 10);
}
/* Outfit formulas that matter now: a formula marked "season": "summer" waits for April. */
export const formulasNow = (formulas, now) => (formulas || []).filter(f => f.season !== "summer" || !outOfSummer({now}));

/* Affinity for one trait: brief prior + learned + your own pin. */
export function affinity(m, t) {
  const pin = m.pins[t];
  if (pin != null) return pin;
  return (m.prior[t] || 0) + (m.soft[t] || 0) + (m.aff[t] || 0);
}

const CLOTHING_ROLES = new Set(["tee", "shirt", "overshirt", "jacket", "fleece", "knit", "cardigan", "sweat", "hoodie", "jeans", "chino", "trouser", "jogger", "shorts",
  "scarf", "beanie", "cap", "gloves", "top", "dress", "jumpsuit", "skirt"]);
// Centred so a typical in-size piece reads about 45% and only the best few pass 85%.
export const pctOf = s => Math.round(100 / (1 + Math.exp(-1.5 * (s - 1))));

/* Why a piece is hidden for you, or null. */
export function hiddenWhy(m, it) {
  const e = m.entries[it.key];
  if (e && e.s === "nope") return "nope";
  if (e && e.s === "no") return "passed";
  if (e && (e.bought || it.bought)) return "owned";
  if (e && e.own) return "own-similar";
  // Another listing, shop, photo or colour of something you passed on (your own reaction to this one wins).
  const twin = passedTwin(m, it);
  if (twin) return twin.why;
  // Menswear, womenswear or both: unisex pieces show for everyone.
  if (m.dept && it.dept && it.dept !== "u" && !m.dept.has(it.dept)) return "department";
  if (m.cats && it.role && !roleWanted(m.cats, it.role)) return "category";
  const traits = it.traits;
  for (const t of traits) {
    if (m.pins[t] != null) {
      if (m.pins[t] <= -2.5) return "you-hid:" + t.slice(t.indexOf(":") + 1);
      continue;
    }
    const h = m.hard[t];
    if (!h) continue;
    if (h === "colour" && !CLOTHING_ROLES.has(it.role)) continue; // footwear keeps its own colour rules
    return h + ":" + t.slice(t.indexOf(":") + 1);
  }
  if (!m.softRules) { const fam = washedMiss(m, it); if (fam) return "colour:" + fam + " (washed only)"; }
  if (it.role === "knit" || it.role === "cardigan") {
    if (traits.includes("f:acrylic") && m.brief && (m.brief.nontoxic || []).includes("acrylic")) return "fabric:acrylic";
  }
  if (offSeason(m, it)) return "season:summer";
  return null;
}
const ROLE_CAT = {tee: "tees", shirt: "shirts", overshirt: "overshirts", jacket: "jackets", fleece: "fleece", knit: "knitwear", cardigan: "knitwear",
  sweat: "sweats", hoodie: "sweats", jeans: "jeans", chino: "trousers", trouser: "trousers", jogger: "joggers", shorts: "shorts",
  trainer: "trainers", boot: "boots", wallabee: "casual-shoes", shoe: "smart-shoes", clog: "clogs", socks: "socks", underwear: "socks", cap: "caps",
  beanie: "caps", scarf: "scarves", gloves: "scarves", belt: "belts", bag: "bags", watch: "watches", top: "tops", dress: "dresses", jumpsuit: "dresses",
  skirt: "skirts", heel: "heels", sandal: "sandals"};
export const roleWanted = (cats, role) => !cats || !ROLE_CAT[role] || cats.has(ROLE_CAT[role]);

/* Score one piece. ctx: {gapRoles:Set, owned:{role:count}, picks:Set(keys), today:'YYYY-MM-DD'} */
export function score(m, it, ctx) {
  const c = ctx || {};
  const traits = it.traits.slice();
  const pt = priceTrait(it, m.caps);
  if (pt) traits.push(pt);
  let num = 0, den = 0;
  const parts = [];
  for (const t of traits) {
    const g = G[groupOf(t)] ?? 0.3;
    const a = affinity(m, t);
    num += g * a;
    den += g;
    if (a) parts.push([t, g * a]);
  }
  let s = den ? (num / den) * 3 : 0;
  const adj = [];
  // Soft rules: an unwashed piece in a washed-only colour sinks rather than disappearing.
  if (m.softRules && washedMiss(m, it)) { s += RULE_WEIGHT; adj.push(["unwashed", RULE_WEIGHT]); }
  // Shoes: the classic silhouettes lead, chunky or trend shapes sink (unless you've taught it otherwise).
  if (it.traits.includes("det:classic")) { const v = 0.5 * Math.sign(affinity(m, "det:classic") || 1); s += v; adj.push(["classic", v]); }
  if (it.traits.includes("det:chunky") && affinity(m, "det:chunky") < 0) { s -= 0.9; adj.push(["chunky", -0.9]); }
  // Logos you said no to sink properly (one trait among a dozen would barely move the average).
  if (it.traits.includes("det:logo")) { const a = affinity(m, "det:logo"); if (a <= -0.5) { const v = Math.max(-1.2, a * 0.8); s += v; adj.push(["logo", v]); } }
  const cap = capFor(it, m.caps);
  if (it.price != null && cap && it.price > cap) { const o = -Math.min(3, (it.price / cap - 1) * 3); s += o; adj.push(["over", o]); }
  // Looks like something you loved or liked: the closer, the more it counts.
  const vb = vibeOf(m, it);
  const vibe = vb && vb.sim >= VIBE_MIN ? vb : null;
  if (vibe) { const v = Math.round(Math.min(0.45, 0.1 + (vibe.sim - VIBE_MIN) * 1.2) * 100) / 100; s += v; adj.push(["vibe", v]); }
  // Sleeves that stop short of your wrist (the shop's measurements against yours).
  const sl = ctx && ctx.sizes ? sleeveCheck(it, m, ctx.sizes) : null;
  if (sl && sl.short) { const v = -Math.min(0.9, 0.3 + (sl.need - sl.have) * 0.1); s += v; adj.push(["sleeve", v]); }
  // That's the match: how well the piece suits you. What follows only decides where it sits today (a deal, a gap in your
  // outfits, a new arrival), so a discount never inflates the match %.
  const taste = s;
  // Out-of-season summer pieces only show when reduced, and then below the in-season ones.
  if (it.traits.includes("sea:summer") && outOfSummer(m)) { s -= 0.9; adj.push(["season", -0.9]); }
  // Outfit gaps and how many you already own of this kind.
  if (c.gapRoles && c.gapRoles.has(it.role)) { s += 0.5; adj.push(["gap", 0.5]); }
  const owned = (c.owned && c.owned[it.role]) || 0, target = targetFor(m, it.role);
  if (target != null && owned >= target) {
    const up = (it.disc || 0) >= 25 ? -0.5 : -1.6;
    s += up; adj.push(["enough", up]);
  }
  // A shop that doesn't deliver where you are: it sinks (its pieces still show, marked, in case the shop's data is wrong).
  if (c.noShip && it.store && c.noShip.has(it.store)) { s -= 1.2; adj.push(["ship", -1.2]); }
  // Deals are boosted a little (they have their own tab): never enough to lift a weak match over a strong one.
  if (it.disc) { const d = 0.4 * Math.min(it.disc, 50) / 50; s += d; adj.push(["deal", d]); }
  if (it.firstSeen && c.today && daysBetween(it.firstSeen, c.today) <= 2) { s += 0.3; adj.push(["new", 0.3]); }
  if (c.picks && c.picks.has(it.key)) { s += 0.6; adj.push(["pick", 0.6]); }
  if (it.signal === "BUY") { s += 0.4; adj.push(["buy", 0.4]); }
  const e = m.entries[it.key];
  if (e && !reacted(e) && (e.shownTotal || 0) > 2) { const f = -Math.min(0.8, 0.2 * ((e.shownTotal || 0) - 2)); s += f; adj.push(["seen", f]); }
  // Evidence: how much the model actually knows about this piece's traits (for wildcards and the train deck).
  let known = 0, total = 0;
  for (const t of it.traits) { const g = G[groupOf(t)] ?? 0.3; total += g; known += g * Math.min(1, (m.n[t] || 0) / 3); }
  return {s, taste, pct: pctOf(taste), parts: parts.sort((a, b) => b[1] - a[1]), adj, certainty: total ? known / total : 0, vibe, sleeve: sl};
}
export function targetFor(m, role) {
  const k = {tee: "tees", knit: "knits", cardigan: "knits", sweat: "sweats", hoodie: "sweats", fleece: "sweats", overshirt: "overshirts",
    jacket: "jackets", jeans: "jeans", chino: "trousers", trouser: "trousers", trainer: "trainers", boot: "boots", wallabee: "boots"}[role];
  return k && m.counts[k] != null ? m.counts[k] : null;
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + (b.length === 10 ? "T12:00:00Z" : "")) - Date.parse(a + (a.length === 10 ? "T12:00:00Z" : ""))) / 864e5);
}

/* Cooldown: a piece shown three times with no reaction steps aside for two weeks, unless its price drops. */
export function cooling(m, it, today) {
  const e = m.entries[it.key];
  // "Too pricey" also steps a piece aside until its price drops.
  if (!e || !e.cool || (reacted(e) && !e.pricey)) return false;
  if (e.lp != null && it.price != null && it.price < e.lp - 0.5) return false;
  return e.cool > today;
}

/* ------------------------------------------------------------------ labels and reasons */
const TITLE = {c: "", w: "", x: "", f: "", fit: "", b: "", s: "", st: "", r: "", sea: "", det: "", p: "", d: ""};
const NICE = {
  "fit:regular": "Regular fit", "fit:slim": "Slim fit", "fit:relaxed": "Relaxed fit", "fit:straight": "Straight leg", "fit:wide": "Wide leg",
  "fit:raglan": "Raglan sleeve", "det:classic": "Classic silhouette", "det:chunky": "Chunky or trend sole", "det:collab": "Collab",
  "c:washed-blue": "Washed blue", "c:light-blue": "Light blue", "c:bottle-green": "Bottle green", "c:bright-blue": "Bright blue",
  "w:washed": "Washed finish", "x:plain": "Plain", "x:fairisle": "Fair Isle", "fit:drop": "Drop shoulder", "fit:longline": "Longer cut",
  "st:90s": "90s sportswear", "st:scandi": "Scandi minimal", "sea:winter": "Winter-ready", "sea:summer": "Summer piece",
  "det:hood": "Hooded", "det:zip": "Zip neck", "det:crew": "Crew neck", "det:vneck": "V-neck", "det:mock": "High neck", "det:lined": "Lined",
  "det:waterproof": "Waterproofed", "det:pfcfree": "PFC-free finish", "det:silver": "Anti-odour treatment", "det:organic": "Organic or certified",
  "det:recycled": "Recycled", "det:logo": "Logo detail", "det:smalllogo": "Small logo", "det:madeuk": "Made in UK or Europe", "det:pockets": "Utility pockets",
  "p:low": "Easy price", "p:mid": "Mid price", "p:upper": "Near your ceiling", "p:over": "Over your ceiling",
  "d:10": "On sale", "d:25": "25%+ off", "d:40": "40%+ off", "r:tee": "Tees", "r:knit": "Knitwear", "r:sweat": "Sweats", "r:hoodie": "Hoodies",
  "r:jogger": "Joggers", "r:chino": "Chinos", "r:trouser": "Trousers", "r:trainer": "Trainers", "r:boot": "Boots", "r:clog": "Clogs and slippers",
  "r:overshirt": "Overshirts", "r:jacket": "Jackets", "r:cardigan": "Cardigans", "r:fleece": "Fleece", "r:jeans": "Jeans", "r:shirt": "Shirts",
  "r:wallabee": "Wallabees", "r:shoe": "Smart shoes", "r:cap": "Caps", "r:beanie": "Beanies", "r:bag": "Bags", "r:socks": "Socks", "r:shorts": "Shorts",
  "r:top": "Tops", "r:dress": "Dresses", "r:jumpsuit": "Jumpsuits and dungarees", "r:skirt": "Skirts", "r:heel": "Heels", "r:sandal": "Sandals",
  "st:alt": "Alternative and goth", "st:party": "Going out", "st:y2k": "Y2K", "st:streetwear": "Streetwear", "st:athleisure": "Athleisure",
  "fit:bodycon": "Bodycon", "fit:flared": "Flared", "fit:highrise": "High rise", "fit:lowrise": "Low rise", "fit:petite": "Petite fit", "fit:tall": "Tall fit",
  "det:cutout": "Cut-outs", "det:backless": "Open back", "det:puff": "Puff sleeves", "det:studs": "Studs and hardware", "det:strappy": "Strappy",
  "x:polka": "Polka dot", "x:animal": "Animal print", "x:sequin": "Sequins and shine", "f:faux-fur": "Faux fur", "f:pvc": "PVC and vinyl"
};
export function label(t, brands) {
  if (NICE[t]) return NICE[t];
  const [g, v] = [groupOf(t), t.slice(t.indexOf(":") + 1)];
  if (g === "b" && brands && brands[v]) return brands[v];
  const words = v.replace(/-/g, " ");
  const cap = words.charAt(0).toUpperCase() + words.slice(1);
  if (g === "x" && !["plain"].includes(v)) return cap + (["waffle", "rib", "cable", "honeycomb"].includes(v) ? " knit" : "");
  if (g === "st") return cap;
  return TITLE[g] + cap;
}
const ADJ_LABEL = {gap: "fills a gap", deal: "", new: "new in", pick: "in this week's edit", buy: "under your target"};

/* A short "why this?" line: the traits doing the work, then the context. */
export function why(m, it, sc, opts) {
  const o = opts || {}, bits = [];
  if (sc.vibe) bits.push(`close to the ${likeName(sc.vibe.like)} you ${sc.vibe.like.love ? "loved" : "liked"}`);
  if (sc.sleeve && sc.sleeve.short) bits.push(`sleeve ${sc.sleeve.approx ? "about " : ""}${Math.round(sc.sleeve.need - sc.sleeve.have)}cm short for you in ${sc.sleeve.size}`);
  for (const [t, v] of sc.parts) {
    if (v <= 0.05 || bits.length >= 3) break;
    if (t.startsWith("s:") || t.startsWith("d:") || t.startsWith("p:low")) continue;
    bits.push(label(t, o.brands));
  }
  const like = o.lovedLike && o.lovedLike(it);
  if (like) bits.push(`like the ${like} you loved`);
  if (sc.adj.some(a => a[0] === "gap")) bits.push(o.gapLabel ? `fills ${o.gapLabel}` : "fills a gap");
  if (it.disc >= 10) bits.push(`${it.disc}% off`);
  return bits.join(" · ");
}

/* ------------------------------------------------------------------ the feed */
function rngFrom(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1e6) / 1e6; };
}

/* Colourways and duplicate listings of one piece (same family, or the same photo) share a group: the feed shows the
   best of each once, with the rest as its other colours. */
function groupKey(it) { return it.fam || it.img || it.key; }
export function collapse(rows) {
  const byImg = new Map(), groups = new Map();
  for (const r of rows) {
    // Same photo under two listings: one piece, whatever the names say.
    const g0 = r.it.img && byImg.get(r.it.img);
    const g = g0 || groupKey(r.it);
    if (r.it.img && !g0) byImg.set(r.it.img, g);
    const list = groups.get(g);
    if (list) list.push(r); else groups.set(g, [r]);
  }
  const out = [];
  for (const list of groups.values()) {
    list.sort((a, b) => b.sc.s - a.sc.s);
    const head = list[0];
    out.push(Object.assign({}, head, {alts: list.slice(1).map(x => x.it)}));
  }
  return out;
}
/* Rank everything you could see. Returns [{it, sc, wildcard, note, alts}] in display order (one per piece, its other
   colours in alts), every visible row (all), plus the hidden ones. */
export function rank(m, items, ctx) {
  const c = ctx || {}, today = c.today || new Date().toISOString().slice(0, 10);
  const seen = new Set(), visible = [], hidden = [];
  for (const it of items) {
    if (!it || !it.key || seen.has(it.key)) continue;
    seen.add(it.key);
    if (it.inStock === false) { hidden.push({it, why: "sold-out"}); continue; }
    if (c.sizes && !sizeOk(it, c.sizes)) { hidden.push({it, why: "size"}); continue; }
    if (c.house && it.house && it.house.length) { hidden.push({it, why: "house:" + it.house[0]}); continue; }
    const h = hiddenWhy(m, it);
    if (h) { hidden.push({it, why: h}); continue; }
    if (!c.ignoreCooldown && cooling(m, it, today)) { hidden.push({it, why: "cooldown"}); continue; }
    visible.push({it, sc: score(m, it, Object.assign({today}, c))});
  }
  // Greedy diversity: the best next piece, discounted when the last few shared its role, brand or colour.
  const pool = (c.noCollapse ? visible : collapse(visible)).sort((a, b) => b.sc.s - a.sc.s);
  const out = [], explore = Math.max(0, Math.min(0.5, m.explore || 0)), every = explore ? Math.max(2, Math.round(1 / explore)) : 0;
  const rnd = rngFrom(c.seed || today);
  const used = new Set();
  const colourOfIt = it => (it.traits.find(t => t.startsWith("c:")) || "");
  const brandOfIt = it => (it.traits.find(t => t.startsWith("b:")) || "");
  while (out.length < pool.length) {
    const pos = out.length;
    let choice = null, wildcard = false;
    if (every && pos % every === every - 1) {
      // Wildcard: the least-known piece that isn't something you'd clearly dislike.
      let best = null;
      for (const v of pool) {
        if (used.has(v.it.key) || v.sc.s < -0.7) continue;
        const u = (1 - v.sc.certainty) * (1 + 0.15 * v.sc.s) + rnd() * 0.25;
        if (!best || u > best.u) best = {v, u};
      }
      if (best && best.v.sc.certainty < 0.6) { choice = best.v; wildcard = true; }
    }
    if (!choice) {
      let best = null;
      const recent = out.slice(-4);
      for (const v of pool) {
        if (used.has(v.it.key)) continue;
        let pen = 0;
        for (const r of recent) {
          if (r.it.role === v.it.role) pen += 0.45;
          if (brandOfIt(r.it) === brandOfIt(v.it)) pen += 0.3;
          if (colourOfIt(r.it) === colourOfIt(v.it)) pen += 0.15;
        }
        const val = v.sc.s - pen;
        if (!best || val > best.val) best = {v, val};
        if (best && v.sc.s < best.val - 3) break; // sorted: nothing further can win
      }
      choice = best && best.v;
    }
    if (!choice) break;
    used.add(choice.it.key);
    out.push({it: choice.it, sc: choice.sc, wildcard, note: wildcard ? wildcardNote(m, choice.it, c.brands) : "", alts: choice.alts || []});
  }
  return {list: out, all: visible, hidden};
}

/* "Testing: rust knits" — names the least-known traits so you know what a tap will teach. */
export function wildcardNote(m, it, brands) {
  const unknown = it.traits.filter(t => /^(c|x|f|st|b|r):/.test(t) && t !== "x:plain")
    .map(t => [t, m.n[t] || 0]).sort((a, b) => a[1] - b[1]).slice(0, 2).map(([t]) => label(t, brands).toLowerCase());
  return unknown.length ? `Testing ${unknown.join(" + ")}` : "Testing something new";
}

/* ------------------------------------------------------------------ train deck */
/* A deck of n cards for the Train tab: mostly pieces the model is unsure about, some it thinks you'll like,
   and a duel (two similar pieces, pick one) now and then. */
export function trainDeck(m, items, ctx, n = 20, duelEvery = 6) {
  const c = ctx || {}, rnd = rngFrom((c.seed || "") + (c.today || ""));
  const cand = [];
  const seen = new Set();
  for (const it of items) {
    if (!it || seen.has(it.key) || !it.image) continue;
    seen.add(it.key);
    if (it.inStock === false || (c.sizes && !sizeOk(it, c.sizes)) || (c.house && it.house && it.house.length) || hiddenWhy(m, it)) continue;
    const e = m.entries[it.key];
    if (reacted(e)) continue;
    const sc = score(m, it, c);
    if (sc.s < -0.8) continue; // something your brief or taps already rule out isn't worth a swipe
    cand.push({it, sc, u: (1 - sc.certainty) + rnd() * 0.3});
  }
  const unsure = cand.slice().sort((a, b) => b.u - a.u);
  const likely = cand.slice().sort((a, b) => b.sc.s - a.sc.s);
  const deck = [], used = new Set(), sameAs = new Set();
  // One colour of a piece per deck: a second colourway (or the same photo at another shop) is a wasted swipe.
  const ids = it => [it.fam && "f:" + it.fam, it.img && "i:" + it.img, it.pid && "p:" + it.pid].filter(Boolean);
  const free = x => !used.has(x.it.key) && !ids(x.it).some(k => sameAs.has(k));
  const mark = x => { used.add(x.it.key); for (const k of ids(x.it)) sameAs.add(k); };
  const take = list => { for (const x of list) if (free(x)) { mark(x); return x; } return null; };
  while (deck.length < n && used.size < cand.length) {
    const pos = deck.length;
    if (duelEvery && pos % duelEvery === duelEvery - 1) {
      const a = take(likely);
      if (a) {
        let b = null;
        for (const x of likely) if (free(x) && x.it.role === a.it.role && Math.abs(x.sc.s - a.sc.s) < 1.2) { b = x; break; }
        if (b) { mark(b); deck.push({duel: [a, b]}); continue; }
        deck.push({card: a});
        continue;
      }
    }
    const pick = rnd() < 0.65 ? (take(unsure) || take(likely)) : (take(likely) || take(unsure));
    if (!pick) break;
    deck.push({card: pick});
  }
  return deck;
}
/* The taste test: n cards that cover the ground, so a new person's first swipes teach the engine as much as possible.
   Two of every three come from the styles they picked (and a few from brands they named), the third from styles they
   didn't, so it learns what they don't want as well; the kinds of piece take turns; two pieces a brand at most and one
   colour of a piece. */
const TASTE_GROUP = {tee: "top", top: "top", shirt: "top", knit: "top", sweat: "top", hoodie: "top", cardigan: "top", fleece: "top",
  jeans: "bottom", chino: "bottom", trouser: "bottom", jogger: "bottom", shorts: "bottom", skirt: "bottom", dress: "one", jumpsuit: "one",
  jacket: "outer", overshirt: "outer", trainer: "shoes", boot: "shoes", wallabee: "shoes", clog: "shoes", shoe: "shoes", heel: "shoes", sandal: "shoes"};
export function tasteDeck(m, items, ctx, n = 30) {
  const c = ctx || {}, rnd = rngFrom((c.seed || "") + "taste");
  const cand = [], seen = new Set();
  for (const it of items) {
    if (!it || !it.key || seen.has(it.key) || !it.image || !TASTE_GROUP[it.role]) continue;
    seen.add(it.key);
    if (it.inStock === false || (c.sizes && !sizeOk(it, c.sizes)) || (c.house && it.house && it.house.length) || hiddenWhy(m, it)) continue;
    if (reacted(m.entries[it.key])) continue;
    const sc = score(m, it, c);
    if (sc.s < -0.8) continue;
    const st = it.traits.filter(t => t.startsWith("st:")).sort((a, b) => (m.prior[b] || 0) - (m.prior[a] || 0))[0] || "st:none";
    const b = it.traits.find(t => t.startsWith("b:")) || "";
    cand.push({it, sc, st, b, g: TASTE_GROUP[it.role], v: sc.s + rnd() * 1.2});
  }
  const byStyle = new Map();
  for (const x of cand) (byStyle.get(x.st) || byStyle.set(x.st, []).get(x.st)).push(x);
  for (const list of byStyle.values()) list.sort((a, b) => b.v - a.v);
  const liked = s => (m.prior[s] || 0) > 0;
  const styles = [...byStyle.keys()].sort((a, b) => ((m.prior[b] || 0) - (m.prior[a] || 0)) || byStyle.get(b).length - byStyle.get(a).length);
  const chosen = styles.filter(liked), others = styles.filter(s => !liked(s));
  const deck = [], sameAs = new Set(), perBrand = new Map(), perGroup = new Map();
  // Two a brand, unless there are too few brands in your sizes to fill the deck that way.
  const brandMax = Math.max(2, Math.ceil(n / Math.max(1, new Set(cand.map(x => x.b)).size)) + 1);
  const ids = it => [it.fam && "f:" + it.fam, it.img && "i:" + it.img, it.pid && "p:" + it.pid].filter(Boolean);
  const free = x => !ids(x.it).some(k => sameAs.has(k)) && (perBrand.get(x.b) || 0) < brandMax;
  const take = (list, want) => {
    let i = list.findIndex(x => free(x) && (!want || x.g === want));
    if (i < 0) i = list.findIndex(free);
    if (i < 0) return false;
    const [x] = list.splice(i, 1);
    for (const k of ids(x.it)) sameAs.add(k);
    perBrand.set(x.b, (perBrand.get(x.b) || 0) + 1);
    perGroup.set(x.g, (perGroup.get(x.g) || 0) + 1);
    deck.push({card: {it: x.it, sc: x.sc}});
    return true;
  };
  const groups = [...new Set(cand.map(x => x.g))];
  const want = () => groups.slice().sort((a, b) => (perGroup.get(a) || 0) - (perGroup.get(b) || 0))[0];
  // A few from the brands you named, first.
  const fromBrands = cand.filter(x => x.b && (m.prior[x.b] || 0) > 0).sort((a, b) => b.v - a.v);
  for (let k = 0; k < Math.min(4, Math.floor(n / 6)) && fromBrands.length; k++) {
    take(fromBrands, want());
    const last = deck[deck.length - 1];
    if (last) for (const list of byStyle.values()) { const i = list.findIndex(x => x.it.key === last.card.it.key); if (i >= 0) list.splice(i, 1); }
  }
  let ci = 0, oi = 0, misses = 0;
  while (deck.length < n && misses < styles.length * 2 + 4) {
    const fromChosen = chosen.length && (deck.length % 3 !== 2 || !others.length);
    const st = fromChosen ? chosen[ci++ % chosen.length] : others[oi++ % others.length];
    if (st && take(byStyle.get(st), want())) misses = 0; else misses++;
  }
  return deck;
}
/* Is a deck step still worth showing? A piece hidden or answered since the deck was dealt (here or on another device,
   or because you passed on another colour of it) is skipped. */
export function stepLive(m, step, sizes, house) {
  const ok = x => x && x.it && x.it.inStock !== false && (!sizes || sizeOk(x.it, sizes)) && !(house && x.it.house && x.it.house.length) &&
    !hiddenWhy(m, x.it) && !reacted(m.entries[x.it.key]);
  return step && (step.duel ? step.duel.every(ok) : ok(step.card));
}

/* ------------------------------------------------------------------ profile summary */
export function summary(m, brands, limit = 12) {
  const all = new Set([...Object.keys(m.prior), ...Object.keys(m.aff), ...Object.keys(m.soft), ...Object.keys(m.pins)]);
  const rows = [];
  for (const t of all) {
    if (/^(s|d|p):/.test(t)) continue;
    const v = affinity(m, t);
    if (Math.abs(v) < 0.25) continue;
    rows.push({t, label: label(t, brands), v: Math.round(v * 100) / 100, learned: Math.round((m.aff[t] || 0) * 100) / 100,
      n: Math.round((m.n[t] || 0) * 10) / 10, pinned: m.pins[t] != null});
  }
  const likes = rows.filter(r => r.v > 0).sort((a, b) => b.v - a.v).slice(0, limit);
  const dislikes = rows.filter(r => r.v < 0).sort((a, b) => a.v - b.v).slice(0, limit);
  const hard = Object.entries(m.hard).map(([t, why]) => ({t, label: label(t, brands), why}));
  return {likes, dislikes, hard};
}

/* The compact copy of a piece that travels with a reaction, so it keeps teaching after the piece leaves the pool. */
export function snapshot(it) {
  return {b: (it.brand || "").slice(0, 60), n: (it.name || "").slice(0, 120), r: it.role || null, u: it.url, i: it.image || null,
    p: it.price ?? null, tr: it.traits.slice(0, 40)};
}

/* ------------------------------------------------------------------ outfits */
/* Which roles would fill a missing slot in your outfit formulas, and how many of each role you own.
   ownedPieces: [{role}] (watch-list pieces you bought, staples you ticked, pieces you marked bought). */
export function outfitGaps(formulas, ownedPieces) {
  const owned = {};
  for (const p of ownedPieces || []) if (p && p.role) owned[p.role] = (owned[p.role] || 0) + 1;
  const gapRoles = new Set(), gaps = [];
  let ready = 0;
  for (const f of formulas || []) {
    // A formula with alternatives (separates or a dress) counts the one you're closest to.
    let missing = null;
    for (const set of [f.slots || [], ...(f.alt || [])]) {
      const miss = set.filter(sl => !sl.optional && !(sl.roles || []).some(r => owned[r]));
      if (!missing || miss.length < missing.length) missing = miss;
    }
    if (!missing.length) ready++;
    for (const sl of missing) { for (const r of sl.roles || []) gapRoles.add(r); gaps.push({outfit: f.name, label: sl.label, roles: sl.roles}); }
  }
  return {gapRoles, owned, ready, total: (formulas || []).length, gaps};
}

/* Everything the page and the review build from the published files: watch list, approved deals, picks, pool. */
export function allItems(data, finds, pool) {
  const out = [];
  for (const x of (data && data.items) || []) out.push(normItem(x, "watch"));
  for (const x of (finds && finds.picks) || []) out.push(normItem(x, "pick"));
  for (const x of (finds && finds.finds) || []) out.push(normItem(x, "find"));
  for (const x of (pool && pool.items) || []) out.push(normItem(x, "pool"));
  return sharedPhotos(out);
}
/* A photo used by three or more different pieces is a shop's placeholder, not the piece: it can't identify one. */
export function sharedPhotos(items) {
  const fams = new Map();
  for (const it of items) if (it.img) { const s = fams.get(it.img) || new Set(); s.add(it.fam || it.key); fams.set(it.img, s); }
  for (const it of items) if (it.img && fams.get(it.img).size >= 3) it.img = "";
  return items;
}

/* Brand slug -> display name, for labels. */
export function brandNames(items) {
  const m = {};
  for (const it of items) { const b = brandSlug(it.brand || it.store); if (b && !m[b]) m[b] = (it.brand || it.store || "").replace(/[®™]/g, ""); }
  return m;
}

/* ------------------------------------------------------------------ settings */
/* Settings sync as patches ("owned.s3": 1, "pins.c:olive": null, "explore": 0.33) applied to the account's copy, so a
   change on one device never overwrites a different change made on another. null removes a key. */
export const CFG_MAPS = ["owned", "pins", "counts", "caps", "profile", "closet"];
export const CFG_KEYS = ["explore", "theme", "reach", "resetAt", "rules"];
export function cfgDiff(a, b) {
  const p = {}, x0 = a || {}, y0 = b || {};
  for (const k of CFG_KEYS) if (JSON.stringify(x0[k] ?? null) !== JSON.stringify(y0[k] ?? null)) p[k] = y0[k] ?? null;
  for (const m of CFG_MAPS) {
    const x = x0[m] || {}, y = y0[m] || {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[k] !== y[k]) p[m + "." + k] = y[k] === undefined ? null : y[k];
  }
  return p;
}
export function applyCfgPatch(c, p) {
  const out = JSON.parse(JSON.stringify(c || {}));
  for (const [path, v] of Object.entries(p || {})) {
    const i = path.indexOf(".");
    if (i < 0) { out[path] = v; continue; }
    const m = path.slice(0, i), k = path.slice(i + 1);
    if (!CFG_MAPS.includes(m)) continue;
    out[m] = out[m] && typeof out[m] === "object" ? out[m] : {};
    if (v === null) delete out[m][k]; else out[m][k] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ reactions */
const EXPLICIT = ["s", "more", "save", "pricey", "own", "bought", "why"];
const COUNTERS = ["wins", "losses", "open", "view", "shownTotal"];
// The "shown" state travels as one group: the day it was last on screen (sd), when the group last changed (st), the
// quiet showings since it last rested (shown), the day it rests until (cool) and the price it was seen at (lp).
const SHOWN = ["sd", "st", "shown", "cool", "lp"];
export const ENTRY_KEYS = ["s", "et", "more", "save", "pricey", "own", "bought", "why", "wins", "losses", "open", "view", "linger",
  "shownTotal", "shown", "sd", "st", "cool", "lp"];
const msOf = t => (t ? Date.parse(t) || 0 : 0);
const canonOf = (e, keys) => JSON.stringify(keys.map(k => (e[k] === undefined ? null : e[k])));
/* Of two copies, the one written later; on a tie, a fixed order of their contents. Every device and the server make the
   same choice whichever copy they hold, so the copies always settle on one answer instead of passing it back and forth. */
function laterOf(a, b, keys) {
  const ta = msOf(a.t), tb = msOf(b.t);
  if (ta !== tb) return tb > ta ? b : a;
  return canonOf(b, keys) > canonOf(a, keys) ? b : a;
}
/* Merge two copies of one entry (this device's and the server's). Commutative and idempotent: merge(a, b) equals
   merge(b, a), and merging a copy into itself changes nothing.
   Taps: the most recent deliberate tap (et), and for older data without one, a copy with taps over one without.
   Counters: the larger of the two. Shown state: the later day, then the later change. Snapshot: the newer copy's. */
export function mergeEntry(a, b) {
  if (!a) return b;
  if (!b) return a;
  const ea = msOf(a.et), eb = msOf(b.et);
  let src;
  if (ea !== eb) src = eb > ea ? b : a;
  else {
    const xa = EXPLICIT.some(k => a[k] !== undefined), xb = EXPLICIT.some(k => b[k] !== undefined);
    src = !ea && xa !== xb ? (xa ? a : b) : laterOf(a, b, EXPLICIT.concat("et"));
  }
  const out = {};
  for (const k of EXPLICIT) if (src[k] !== undefined) out[k] = src[k];
  if (src.et) out.et = src.et;
  for (const k of COUNTERS) { const v = Math.max(a[k] || 0, b[k] || 0); if (v) out[k] = v; }
  if (a.linger || b.linger) out.linger = 1;
  const sa = a.sd || "", sb = b.sd || "";
  let sh;
  if (sa !== sb) sh = sb > sa ? b : a;
  else if (msOf(a.st) !== msOf(b.st)) sh = msOf(b.st) > msOf(a.st) ? b : a;
  else sh = laterOf(a, b, SHOWN);
  for (const k of SHOWN) if (sh[k] !== undefined) out[k] = sh[k];
  if (a.f || b.f) {
    const ta = msOf(a.t), tb = msOf(b.t);
    out.f = !a.f ? b.f : !b.f ? a.f : ta !== tb ? (tb > ta ? b.f : a.f) : (JSON.stringify(b.f) > JSON.stringify(a.f) ? b.f : a.f);
  }
  const ta = msOf(a.t), tb = msOf(b.t);
  out.t = ta !== tb ? (tb > ta ? b.t : a.t) : (String(b.t || "") > String(a.t || "") ? b.t : a.t);
  if (!out.t) delete out.t;
  return out;
}

/* Pieces most like this one: shared traits (colour, texture, fabric, style, brand), same kind first. */
export function similar(it, items, n = 8) {
  const mine = new Set(it.traits.filter(t => !/^(s|d|p|sea):/.test(t)));
  const out = [];
  for (const o of items) {
    if (!o || o.key === it.key || o.inStock === false) continue;
    let shared = 0, total = mine.size;
    for (const t of o.traits) {
      if (/^(s|d|p|sea):/.test(t)) continue;
      if (mine.has(t)) shared += (G[groupOf(t)] ?? 0.3); else total += 0.3;
    }
    if (!shared) continue;
    out.push([o, shared / (total || 1) + (o.role === it.role ? 0.5 : 0)]);
  }
  return out.sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
}
