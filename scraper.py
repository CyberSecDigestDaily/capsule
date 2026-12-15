#!/usr/bin/env python3
"""Capsule tracker: watch-list price/stock checker + automatic deal finder.

Runs in GitHub Actions (.github/workflows/update.yml). Standard library only.

Live checks ("check" in items.json): shopify (/products/<handle>.js), uniqlo (Uniqlo UK commerce
API), mands (M&S product page data), barbour (barbour.com variation endpoint). "manual" = a shop
that blocks automated checks (shows last confirmed price). A live shop that refuses one run falls
back to its last good price for that run instead of showing a broken link.

Inputs (repo root)
  items.json   the watch list. Add/remove pieces, set targets, mark "bought": true.
  finder.json  rules for the deal finder (stores to scan, palette, size, price caps).
  picks.json   optional hand-curated picks (Claude's weekly review writes this).
  wardrobe.json outfit formulas + staples for the site's Outfits tab (embedded in data.json).
Outputs (docs/, served by GitHub Pages)
  data.json    watch list with live price, stock in YOUR size, signal, low, trend.
  history.json daily price/stock per item (lows + sparklines on the site).
  finds.json   deals Claude's review has approved ("finds"), candidates awaiting review ("candidates"),
               verified curated picks.
  drop.html    the Daily Drop email.
Optional env DISCORD_WEBHOOK: posts new BUY signals, restocks, price drops, new deals.
Optional env GMAIL_USER + GMAIL_APP_PASSWORD (+ DROP_TO): email the Drop over Gmail SMTP with the photos
embedded, once a day after the morning review. Without them Claude's review sends it via its Gmail
connector, which strips images.
Optional env SKIP_IF_FRESH_HOURS: exit early when data is newer than this (used for GitHub's
fallback schedule once the Cloudflare cron is dispatching on time).
"""
import datetime as dt
import html as htmllib
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DOCS = ROOT / "docs"
UA = {
    "User-Agent": "Mozilla/5.0 (capsule-tracker; personal use; +https://cybersecdigestdaily.github.io/capsule/)",
    "Accept": "application/json",
}
NOW = dt.datetime.now(dt.timezone.utc)
TODAY = NOW.date().isoformat()
HISTORY_DAYS = 180


def _site():
    """Where the site lives: docs/where.json once Capsule has moved to its Cloudflare home, else GitHub Pages."""
    try:
        u = json.loads((DOCS / "where.json").read_text(encoding="utf-8")).get("url", "")
        if u.startswith("https://"):
            return u.split("#")[0].rstrip("/") + "/"
    except Exception:
        pass
    return "https://cybersecdigestdaily.github.io/capsule/"


SITE = _site()


# ---------------------------------------------------------------- utilities
def load(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8").rstrip("\x00"))
    except FileNotFoundError:
        return default
    except json.JSONDecodeError:
        if path in (ROOT / "items.json", ROOT / "finder.json"):
            raise  # config errors must fail loudly
        return default


def save(path, obj, compact=False):
    text = json.dumps(obj, separators=(",", ":")) if compact else json.dumps(obj, indent=1, ensure_ascii=False)
    Path(path).write_text(text + "\n", encoding="utf-8")


_last_hit = {}
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36"


class Blocked(Exception):
    """The shop refused or timed out (bot wall, rate limit). Not a dead link."""


def fetch_raw(url, tries=3, gap=0.8, headers=None):
    """GET politely: >=gap seconds between hits per host, backoff on 429/5xx."""
    host = urllib.parse.urlsplit(url).netloc
    hdrs = dict(UA, **(headers or {}))
    err = None
    for attempt in range(tries):
        wait = gap - (time.monotonic() - _last_hit.get(host, 0))
        if wait > 0:
            time.sleep(wait)
        _last_hit[host] = time.monotonic()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=hdrs), timeout=25) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            err = e
            if e.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                time.sleep(5 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            err = e
            if attempt < tries - 1:
                time.sleep(3 * (attempt + 1))
                continue
            raise
    raise err


def fetch_json(url, tries=3, gap=0.8, headers=None):
    for attempt in range(tries):
        try:
            return json.loads(fetch_raw(url, tries=tries, gap=gap, headers=headers))
        except json.JSONDecodeError:
            if attempt < tries - 1:
                time.sleep(3 * (attempt + 1))
                continue
            raise


def guarded(fn):
    """Run a non-Shopify check; turn refusals/timeouts into Blocked, keep 404/410 as real errors."""
    def wrap(*a, **k):
        try:
            return fn(*a, **k)
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                raise ValueError(f"product gone (HTTP {e.code})")
            raise Blocked(f"HTTP {e.code}")
        except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as e:
            raise Blocked(str(e)[:80] or e.__class__.__name__)
    return wrap


def money(x):
    return f"£{x:.0f}" if x is not None and float(x).is_integer() else (f"£{x:.2f}" if x is not None else "—")


# ------------------------------------------------------------ size matching
LETTER = {
    "XXS": "XXS", "XS": "XS", "S": "S", "M": "M", "L": "L", "XL": "XL", "XXL": "XXL", "2XL": "XXL",
    "XXXL": "XXXL", "3XL": "XXXL", "4XL": "4XL", "XXXXL": "4XL",
    "XSMALL": "XS", "X-SMALL": "XS", "SMALL": "S", "MEDIUM": "M", "LARGE": "L", "XLARGE": "XL",
    "X-LARGE": "XL", "XXLARGE": "XXL", "XX-LARGE": "XXL",
}


def canon(value):
    """Every canonical size token an option value can mean.

    'L' -> {L}; 'Large' -> {L}; 'XL' -> {XL} (never L); '34W 32L' / 'W34 L32' / '34/32' -> {W34L32};
    '34' -> {W34}; 'UK 10' / '10' / 'UK10 (EU45)' / 'EU44.5/UK10' -> {UK10}; 'M/L (UK 8-13)' -> {M/L}.
    """
    s = re.sub(r"\(.*?\)", " ", str(value or "")).upper()
    s = s.replace("EXTRA LARGE", "XLARGE").replace("EXTRA-LARGE", "XLARGE")
    # Leg lengths sold as a suffix ("S-Regular", "M - Short", "10 Petite") don't change the size itself.
    s = re.sub(r"\s*[-–]?\s*\b(REGULAR|SHORT|LONG|PETITE|TALL)\b", "", s)
    # Waist in inches: 24" -> 24 (a waist, so W24 below).
    s = re.sub(r'(\d{2})\s*(?:"|”|″|IN\b|INCH(?:ES)?\b)', r"W\1", s)
    parts = s.split("/") if ("/" in s and re.search(r"\b(UK|EU|US)\s*\d", s)) else [s]
    out = set()
    for p in parts:
        c = re.sub(r"\s+", "", p)
        if not c:
            continue
        if c in LETTER:
            out.add(LETTER[c])
            continue
        m = re.fullmatch(r"(XXS|XS|S|M|L|XL|XXL)[-–](XS|S|M|L|XL|XXL|XXXL)", c)  # "XS-S", "M-L"
        if m:
            c = f"{m.group(1)}/{m.group(2)}"
        if re.fullmatch(r"(XXS|XS|S|M|L|XL|XXL)/(XS|S|M|L|XL|XXL|XXXL)", c):
            out.add(c)
            continue
        m = (re.fullmatch(r"W(\d{2})L(\d{2})", c) or re.fullmatch(r"(\d{2})W(\d{2})L", c)
             or re.fullmatch(r"W(\d{2})/L(\d{2})", c) or re.fullmatch(r"W?(\d{2})[/X](\d{2})L?", c))
        if m:
            out.add(f"W{m.group(1)}L{m.group(2)}")
            continue
        m = re.fullmatch(r"(UK|EU|US)(\d{1,2}(?:\.5)?)", c)
        if m:
            out.add(f"{m.group(1)}{float(m.group(2)):g}")
            continue
        m = re.fullmatch(r"(\d{1,2}(?:\.5)?)(UK|EU|US)", c)
        if m:
            out.add(f"{m.group(2)}{float(m.group(1)):g}")
            continue
        m = re.fullmatch(r"W?(\d{2})W?", c)
        if m and 24 <= int(m.group(1)) <= 50:
            out.add(f"W{m.group(1)}")
            continue
        m = re.fullmatch(r"(\d{1,2}(?:\.5)?)", c)
        if m and float(m.group(1)) <= 16:
            out.add(f"UK{float(m.group(1)):g}")
            continue
        out.add(c)  # unknown label: exact comparison only
    return out


def want_set(size):
    """'L|XL' -> {L, XL}. Alternatives separated by |."""
    out = set()
    for alt in str(size or "").split("|"):
        out |= canon(alt)
    return out


def variant_options(v):
    opts = [v.get(k) for k in ("option1", "option2", "option3") if v.get(k)]
    return opts or [x.strip() for x in str(v.get("title", "")).split(" / ")]


def size_label(v):
    """The option value that holds the size (for 'also in stock: XL' hints)."""
    for o in variant_options(v):
        c = canon(o)
        if any(re.fullmatch(r"(XXS|XS|S|M|L|XL|XXL|XXXL|4XL|W\d+(L\d+)?|UK[\d.]+|EU[\d.]+|US[\d.]+|[SMLX]+/[SMLX]+)", t) for t in c):
            return o
    return v.get("title", "")


def passes_filter(v, variant_filter):
    """Colour/width filter for products that hold several colours in one listing."""
    if not variant_filter:
        return True
    vf = variant_filter.strip().lower()
    return any(o.strip().lower() == vf for o in variant_options(v)) or vf in str(v.get("title", "")).lower()


def matches(v, wanted, variant_filter=None):
    return passes_filter(v, variant_filter) and any(canon(o) & wanted for o in variant_options(v))


def evaluate_variants(variants, size, variant_filter=None, cents=True):
    """Price/stock for YOUR size. Returns dict or None if the size isn't offered at all."""
    wanted = want_set(size)
    div = 100 if cents else 1
    mine = [v for v in variants if matches(v, wanted, variant_filter)]
    if not mine:
        return None
    live = [v for v in mine if v.get("available")]
    pool = live or mine

    def num(x):
        try:
            return float(x) / div if x not in (None, "") else None
        except (TypeError, ValueError):
            return None

    best = min(pool, key=lambda v: num(v.get("price")) or 1e9)
    price = num(best.get("price"))
    was = num(best.get("compare_at_price"))
    disc = round(100 * (1 - price / was)) if (was and price and was > price) else 0
    alt = []
    for v in variants:
        if not passes_filter(v, variant_filter):
            continue
        if v.get("available") and v not in mine:
            lab = size_label(v)
            if lab not in alt:
                alt.append(lab)
    return {"price": price, "was": was if disc else None, "discount_pct": disc,
            "in_stock": bool(live), "alt_sizes": alt[:6]}


# --------------------------------------------------------------- images etc
STORES = {
    "jeanstore.co.uk": "Jeanstore", "universalworks.com": "Universal Works", "communityclothing.co.uk": "Community Clothing",
    "parasolstore.co.uk": "Parasol Store", "finisterre.com": "Finisterre", "oliverspencer.co.uk": "Oliver Spencer",
    "frenchconnection.com": "French Connection", "cdlp.com": "CDLP", "routeone.co.uk": "Route One", "slamcity.com": "Slam City",
    "footpatrol.com": "Footpatrol", "urbanindustry.co.uk": "Urban Industry", "stuartslondon.com": "Stuarts London",
    "goodhoodstore.com": "Goodhood", "johnwhiteshoes.com": "John White", "oipolloi.com": "Oi Polloi", "uniqlo.com": "Uniqlo",
    "marksandspencer.com": "M&S", "johnlewis.com": "John Lewis", "folkclothing.com": "Folk", "albamclothing.com": "Albam",
    "uskees.co.uk": "Uskees", "walklondonshoes.co.uk": "Walk London", "barbour.com": "Barbour",
    "blundstone.co.uk": "Blundstone", "solovair.co.uk": "Solovair", "oipolloi.com": "Oi Polloi",
    "couvertureandthegarbstore.com": "Couverture & The Garbstore",
}


def store_label(url):
    host = urllib.parse.urlsplit(url).netloc.lower().removeprefix("www.")
    return STORES.get(host, host)


def https(src):
    if not src:
        return None
    src = src if isinstance(src, str) else (src.get("src") or "")
    return ("https:" + src) if src.startswith("//") else (src or None)


def pick_image(d, variant_filter=None):
    """Product image, preferring the tracked colour's own photo."""
    if variant_filter:
        for v in d.get("variants", []):
            if passes_filter(v, variant_filter) and v.get("featured_image"):
                return https(v["featured_image"])
    return https(d.get("featured_image") or (d.get("images") or [None])[0])


# ------------------------------------------------------------- watch list
LIVE = ("shopify", "uniqlo", "mands", "barbour")
BROWSER = {"User-Agent": BROWSER_UA, "Accept-Language": "en-GB,en;q=0.9"}


def kind_for(url, declared=None):
    """Which live check a URL gets. declared "manual" always wins."""
    if declared:
        return declared
    host = urllib.parse.urlsplit(url).netloc.lower()
    if host.endswith("uniqlo.com"):
        return "uniqlo"
    if host.endswith("marksandspencer.com"):
        return "mands"
    if host.endswith("barbour.com"):
        return "barbour"
    return "shopify" if "/products/" in url else "manual"


def check_shopify(url, size, variant):
    d = fetch_json(re.sub(r"(\?.*)?$", "", url).rstrip("/") + ".js")
    res = evaluate_variants(d.get("variants", []), size, variant, cents=True)
    if res is None:
        offered = sorted({size_label(v) for v in d.get("variants", [])})[:12]
        raise ValueError(f"size '{size}' not offered (has: {', '.join(offered)})")
    res["image"] = pick_image(d, variant)
    return res


@guarded
def check_uniqlo(url, size, variant):
    """Uniqlo UK commerce API (the same JSON their own site loads)."""
    m = re.search(r"/products/([A-Z]?\d{6}-\d{3})(?:/(\d{2}))?", url)
    if not m:
        raise ValueError("not a Uniqlo product URL (expected /products/E123456-000/00)")
    base = f"https://www.uniqlo.com/uk/api/commerce/v5/en/products/{m.group(1)}/price-groups/{m.group(2) or '00'}"
    hdrs = dict(BROWSER, **{"Accept": "application/json", "x-fr-clientid": "uq.gb.web-spa"})
    det = fetch_json(base + "/details?httpFailure=true", headers=hdrs, gap=1.0)["result"]
    l2 = fetch_json(base + "/l2s?withPrices=true&withStocks=true&httpFailure=true", headers=hdrs, gap=1.0)["result"]
    cols = {c["displayCode"]: c["name"].title() for c in det.get("colors", [])}
    sizes = {z["displayCode"]: z["name"] for z in det.get("sizes", [])}
    plds = {z["displayCode"]: z["name"] for z in det.get("plds", [])}
    variants = []
    for x in l2.get("l2s", []):
        pr, st = l2.get("prices", {}).get(x["l2Id"], {}), l2.get("stocks", {}).get(x["l2Id"], {})
        base_p = (pr.get("base") or {}).get("value")
        promo = (pr.get("promo") or {}).get("value")
        price = promo if promo is not None else base_p
        opts = {"option1": sizes.get(x["size"]["displayCode"], x["size"]["displayCode"]),
                "option2": cols.get(x["color"]["displayCode"], x["color"]["displayCode"])}
        if len(plds) > 1:
            opts["option3"] = plds.get(x.get("pld", {}).get("displayCode"), "")
        variants.append(dict(opts, title=" / ".join(opts.values()), price=price,
                             compare_at_price=base_p if (promo is not None and base_p and promo < base_p) else None,
                             available=st.get("statusCode") in ("IN_STOCK", "LOW_STOCK"), _col=x["color"]["displayCode"]))
    res = evaluate_variants(variants, size, variant, cents=False)
    if res is None:
        raise ValueError(f"size '{size}' not offered (has: {', '.join(sorted(set(sizes.values())))})")
    col = next((v["_col"] for v in variants if passes_filter(v, variant)), None)
    main = (det.get("images") or {}).get("main") or {}
    res["image"] = (main.get(col) or next(iter(main.values()), {})).get("image")
    return res


@guarded
def check_mands(url, size, variant):
    """M&S product page: the __NEXT_DATA__ block holds every colour/size with live stock."""
    page = fetch_raw(re.sub(r"[?#].*$", "", url), headers=dict(BROWSER, Accept="text/html"), gap=1.5)
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', page, re.S)
    if not m:
        raise Blocked("no product data in page (bot wall?)")
    pdp = (json.loads(m.group(1)).get("props", {}).get("pageProps") or {}).get("productDetails")
    if not pdp:
        raise ValueError("product not found")
    variants = []
    for col in pdp.get("variants", []):
        assets = {a.get("type"): a.get("assetId") for a in col.get("assets", [])}
        for sku in col.get("skus", []):
            z = sku.get("size") or {}
            prim, sec = str(z.get("primarySize") or "").strip(), str(z.get("secondarySize") or "").strip()
            if re.fullmatch(r"\d{2}", prim) and re.match(r"\d{2}", sec):
                label = f"W{prim} L{sec[:2]}"          # trousers: 34 / 31in -> W34 L31
            else:
                label = prim if not sec or sec.lower() == "regular" else f"{prim} {sec}"
            p = sku.get("price") or {}
            now, prev = p.get("currentPrice"), p.get("previousPrice") or None
            variants.append({"option1": label, "option2": col.get("colour", "").title(),
                             "title": f"{label} / {col.get('colour', '').title()}", "price": now,
                             "compare_at_price": prev if (prev and now and prev > now) else None,
                             "available": (sku.get("inventory") or {}).get("quantity", 0) > 0,
                             "_img": assets.get("CUT_OUT") or assets.get("MAIN")})
    res = evaluate_variants(variants, size, variant, cents=False)
    if res is None:
        raise ValueError(f"size '{size}' not offered")
    img = next((v["_img"] for v in variants if passes_filter(v, variant) and v["_img"]), None)
    res["image"] = f"https://assets.digitalcontent.marksandspencer.app/images/w_900,q_auto,f_auto/{img}/image" if img else None
    return res


@guarded
def check_barbour(url, size, variant):
    """barbour.com (Salesforce) variation endpoint: price + which sizes are orderable in this colour."""
    m = re.search(r"([A-Z]{3}\d{4}[A-Z]{2}\d{2})\.html", url)
    if not m:
        raise ValueError("not a barbour.com product URL (expected ...-MWX0339OL71.html)")
    pid = m.group(1)
    first = str(size).split("|")[0].strip()
    q = urllib.parse.urlencode({"pid": pid, f"dwvar_{pid}_color": pid[-4:], f"dwvar_{pid}_size": first, "quantity": 1})
    d = fetch_json("https://www.barbour.com/on/demandware.store/Sites-barbour-gb-Site/en_GB/Product-Variation?" + q,
                   headers=dict(BROWSER, **{"Accept": "application/json", "X-Requested-With": "XMLHttpRequest"}), gap=1.5)
    p = d.get("product") or {}
    if not p.get("productName"):
        raise ValueError("product not found")
    pr = p.get("price") or {}
    now = (pr.get("sales") or {}).get("value")
    was = (pr.get("list") or {}).get("value")
    variants = []
    for att in p.get("variationAttributes", []):
        if att.get("attributeId") == "size":
            for v in att.get("values", []):
                lab = v.get("displayValue") or v.get("value") or v.get("id")
                variants.append({"option1": lab, "title": lab, "price": now, "available": bool(v.get("selectable")),
                                 "compare_at_price": was if (was and now and was > now) else None})
    res = evaluate_variants(variants, size, None, cents=False)
    if res is None:
        raise ValueError(f"size '{size}' not offered")
    imgs = (p.get("images") or {}).get("large") or []
    res["image"] = re.sub(r"sw=\d+", "sw=900", imgs[0].get("url", "")) if imgs else None
    return res


CHECKS = {"shopify": check_shopify, "uniqlo": check_uniqlo, "mands": check_mands, "barbour": check_barbour}


def check_item(item):
    kind = kind_for(item["url"], item.get("check"))
    if kind not in CHECKS:
        return {}
    return CHECKS[kind](item["url"], item["size"], item.get("variant"))


def signal_for(item, rec):
    if item.get("bought"):
        return "BOUGHT"
    if kind_for(item["url"], item.get("check")) not in LIVE or rec.get("blocked"):
        return "CHECK MANUALLY"
    if rec.get("in_stock") and rec.get("price") is not None and rec["price"] <= item["target"]:
        return "BUY"
    if rec.get("in_stock") and rec.get("discount_pct", 0) >= 10:
        return "SALE"
    if rec.get("in_stock"):
        return "WATCHING"
    return "SOLD OUT"


def update_history(hist, key, price, in_stock):
    series = hist.get(key, [])
    entry = [TODAY, price, None if in_stock is None else (1 if in_stock else 0)]
    if series and series[-1][0] == TODAY:
        series[-1] = entry
    else:
        series.append(entry)
    hist[key] = series[-HISTORY_DAYS:]
    return hist[key]


def trend(series):
    prices = [(d, p) for d, p, s in series if p is not None]
    out = {}
    if prices:
        low_d, low_p = min(prices, key=lambda x: (x[1], x[0]))
        out["low"], out["low_date"] = low_p, low_d
    prev = [p for d, p, s in series if d < TODAY and p is not None]
    if prev and series and series[-1][1] is not None:
        out["change"] = round(series[-1][1] - prev[-1], 2)
    return out


# -------------------------------------------------------------- deal finder
# Two stages. 1) Rules in finder.json throw out anything off-brief that text can catch: off-palette
# main colour, logos/fit words in the description, non-stretch trousers, footwear that isn't a
# silhouette Don wants, streetwear brands on multi-brand shops. 2) Whatever survives is only a
# CANDIDATE: it reaches the site and the Drop email after Claude's daily review has looked at the
# photo and added the URL to finder.json "approve" (or "block" to bin it for good).
ROLE_RULES = [
    ("wallabee", r"wallabee"), ("boot", r"chelsea|boot|desert|chukka"),
    ("overshirt", r"overshirt|over shirt|shirt jacket|shacket|cpo"), ("cardigan", r"cardigan"), ("fleece", r"fleece"),
    ("jacket", r"jacket|coat|parka|blouson|harrington|bomber|m-?65"),
    ("tee", r"t-shirt|\btee\b|henley"),
    ("knit", r"jumper|sweater|knit|lambswool|merino|roll ?neck"), ("sweat", r"sweat|hoodie|hooded"),
    ("jeans", r"\bjeans?\b|denim"),
    ("trouser", r"pleat|trouser"), ("chino", r"chino|pant|cord|fatigue"),
]


def infer_role(title, category):
    t = (title or "").lower()
    if category == "Footwear":
        for role, rx in ROLE_RULES[:2]:
            if re.search(rx, t):
                return role
        return "trainer"
    for role, rx in ROLE_RULES[2:]:
        if re.search(rx, t):
            return role
    return None


def clean_title(title, brand):
    """'Levi's® Polk Jacket - Vintage Khaki' -> 'Polk Jacket, Vintage Khaki'."""
    t = re.sub(r"^(men's|mens)\s+", "", (title or "").strip(), flags=re.I)
    for b in {brand, brand.replace("®", "").strip()}:
        if b and t.lower().startswith(b.lower() + " "):
            t = t[len(b):].strip()
    t = re.sub(r"\s+[-–]\s+", ", ", t)
    return t[:1].upper() + t[1:] if t else t


def _rx(w):
    """Whole-word pattern; numeric ends only need a non-digit neighbour (so '990' matches 'M990v6')."""
    left = r"(?<![0-9])" if w[:1].isdigit() else r"(?<![a-z0-9])"
    right = r"(?![0-9])" if w[-1:].isdigit() else r"(?![a-z0-9])"
    return left + re.escape(w) + right


def words_in(text, words):
    return [w for w in words if re.search(_rx(w), text)]


NEGATED = re.compile(r"(?:\b(?:no|not|non|without|zero|never|free of|minus|rather than|instead of|avoids?)\b[^.;:!?]{0,24}|\bnon-)$")


def said(text, words):
    """Words the text actually claims: 'no logos', 'logo-free', 'not boxy' don't count."""
    found = []
    for w in words:
        for m in re.finditer(_rx(w), text):
            if NEGATED.search(text[max(0, m.start() - 32):m.start()]) or re.match(r"\s?-?\s?free\b", text[m.end():m.end() + 8]):
                continue
            found.append(w)
            break
    return found


def page_text(html_text):
    from html import unescape
    t = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html_text or "", flags=re.S | re.I)
    t = re.sub(r"<br\s*/?>|</p>|</li>|</h\d>", ". ", t, flags=re.I)
    t = unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\s+", " ", t).strip()


def colour_of(text, vocab):
    """The colour named first in text (earliest; the longest name wins a tie): 'Black / Grey Four' -> black."""
    best = None
    for w in vocab:
        m = re.search(_rx(w), text)
        if m and (best is None or (m.start(), -len(w)) < best[0]):
            best = ((m.start(), -len(w)), w)
    return best[1] if best else None


def variant_colour(v, vocab):
    """Colour of one variant from its non-size options ('Navy / L' -> navy)."""
    opts = [o for o in variant_options(v) if not (canon(o) & {"L", "M", "S", "XL", "XS", "XXL"})
            and not re.fullmatch(r"(?i)\s*(w?\d{2}(\s*[wl/x]\s*\d{2})?|uk\s*\d+(\.5)?|eu\s*\d+(\.5)?|us\s*\d+(\.5)?|\d+(\.5)?)\s*l?\s*", o)]
    return colour_of(" / ".join(opts).lower(), vocab) if opts else None


WINTER_MONTHS = (10, 11, 12, 1, 2, 3)
WINTER_WORDS = ["wool", "waxed", "wax", "fleece", "lined", "thermal", "cord", "corduroy", "shearling", "quilted",
                "moleskin", "flannel", "brushed", "knit", "jumper", "cardigan", "boot", "boots", "lambswool", "merino"]


def norm_url(u):
    return re.sub(r"^https?://(www\.)?", "", (u or "").strip()).split("?")[0].split("#")[0].rstrip("/").lower()


def item_key(url, variant=None):
    """Same key as itemKey() in docs/engine.js: host + path, plus the colour when one listing holds several."""
    k = norm_url(url)
    m = re.search(r"colorDisplayCode=(\d+)", url or "", re.I)
    if m:
        return (k + "~c" + m.group(1))[:180]
    if variant:
        v = re.sub(r"[^a-z0-9]+", "-", str(variant).lower().replace("&", " and ")).strip("-")[:40]
        return (k + "~" + v)[:180]
    return k[:180]


def run_finder(cfg, watched_handles, prev_finds):
    """Returns (approved finds, candidates awaiting review, errors)."""
    prev_seen = {f.get("key"): f.get("first_seen", TODAY) for f in prev_finds.get("finds", [])}
    cand_seen = {f.get("key"): f.get("first_seen", TODAY) for f in prev_finds.get("candidates", [])}
    cands, errors = {}, []
    low = lambda xs: [x.lower() for x in xs or []]
    palette = low(cfg.get("palette"))
    off = low(cfg.get("off_palette"))
    blocked = {norm_url(u) for u in cfg.get("block", [])}
    approved = {norm_url(u) for u in cfg.get("approve", [])}
    gate = cfg.get("require_approval", True)
    excl = low(cfg.get("exclude"))
    excl_desc = low(cfg.get("exclude_desc"))
    gender_excl = low(cfg.get("exclude_gender"))
    multi_brands = low(cfg.get("apparel_brands"))
    trusted = {s["store"] for s in cfg.get("sources", []) if s.get("trusted")}
    core = set(low(cfg.get("core_palette")))
    for src in cfg.get("sources", []):
        store, coll = src["store"], src["collection"]
        only = set(src.get("only", []))
        for page in range(1, int(src.get("pages", 1)) + 1):
            try:
                d = collection_page(store, coll, page)
            except Exception as e:  # one bad store never sinks the run
                errors.append(f"{store}/{coll}: {str(e)[:80]}")
                break
            prods = d.get("products", [])
            if not prods:
                break
            for p in prods:
                if p.get("handle") in watched_handles:
                    continue
                url = f"https://{store}/products/{p['handle']}"
                if norm_url(url) in blocked:
                    continue
                title = (p.get("title") or "").lower()
                ptype = (p.get("product_type") or "").lower()
                tags = " ".join(p.get("tags") or []).lower() if isinstance(p.get("tags"), list) else str(p.get("tags", "")).lower()
                if words_in(f"{title} {ptype}", gender_excl) or words_in(title, excl):
                    continue
                brand = (p.get("vendor") or "").lower()
                cat = next((c for c in cfg["categories"] if c["name"] == src.get("category")), None)
                for c in ([] if cat else cfg["categories"]):
                    if only and c["name"] not in only:
                        continue
                    if not words_in(f"{title} {ptype}", low(c["keywords"])):
                        continue
                    req = c.get("require_any")
                    if req and not words_in(f"{title} {ptype} {tags}", low(req)):
                        continue
                    cat = c
                    break
                if not cat:
                    continue
                footwear = cat["name"] == "Footwear"
                if words_in(f"{title} {ptype}", low(cat.get("exclude"))):
                    continue
                style = low(cat.get("require_style"))
                if style and not src.get("skip_style") and not words_in(title, style):
                    continue  # not a silhouette/style the brief asks for
                brand_block = cat.get("exclude_brands", []) if cat.get("allow_brands_any") else cfg.get("exclude_brands", [])
                if words_in(f"{brand} {title}", low(brand_block)):
                    continue
                if src.get("brand_filter") and not footwear and not words_in(brand, multi_brands):
                    continue  # multi-brand shop: apparel only from brands that fit the brief
                desc = page_text(p.get("body_html")).lower()
                if said(desc, excl_desc + low(cat.get("exclude_desc"))):
                    continue
                need = low(cat.get("require_desc_any"))
                if need and (not said(desc, need) or words_in(desc, ["non-stretch", "non stretch", "rigid denim", "no stretch"])):
                    continue  # trousers must have some give
                role = src.get("role") or infer_role(p.get("title"), cat["name"])
                ok = set(palette) | set(low(cat.get("palette_extra") or cat.get("extra_palette")))
                ok |= set(low((cat.get("role_palette") or {}).get(role or "", [])))
                if footwear and cat.get("role_palette"):
                    ok = set(low(cat["role_palette"].get(role or "trainer", []))) | set(low(cat.get("palette_extra")))
                vocab = sorted(ok | set(off), key=len, reverse=True)
                variants = p.get("variants", [])
                vcols = {id(v): variant_colour(v, vocab) for v in variants}
                if any(vcols.values()):
                    variants = [v for v in variants if vcols[id(v)] in ok]
                    colour = next((vcols[id(v)] for v in variants), None)
                    if not variants:
                        continue
                else:
                    colour = colour_of(title, vocab) or colour_of(tags, vocab)
                    if colour not in ok and not (colour is None and cat.get("colour_optional")):
                        continue  # main colour off-palette, or unknown
                res = evaluate_variants(variants, cat["size"], cents=False)
                if not res or not res["in_stock"] or not res["price"]:
                    continue
                disc, price = res["discount_pct"], res["price"]
                tier = None
                if disc >= cfg.get("min_discount", 25) and price <= cat["cap"]:
                    tier = "deal"
                elif disc >= cfg.get("premium_min_discount", 40) and price <= cat.get("premium_cap", cat["cap"]):
                    tier = "premium −40%+"
                if not tier:
                    continue
                key = f"{store}/{p['handle']}"
                # rank on brief-fit, not just depth of discount (the deepest cuts are often the oddest pieces)
                score = (min(disc, 50) + (10 if colour in core else 0) + (6 if store in trusted else 0)
                         + (6 if NOW.month in WINTER_MONTHS and words_in(f"{title} {desc[:200]}", WINTER_WORDS) else 0)
                         - 10 * price / cat.get("premium_cap", cat["cap"]))
                label = src.get("label", store)
                vendor = (p.get("vendor") or "").strip()
                if not vendor or vendor.lower() in ("men's", "mens", "men", "women's", "unisex"):
                    vendor = label
                if vendor.isupper() and len(vendor) > 4:
                    vendor = vendor.title()
                imgs = p.get("images") or []
                img = None
                for v in variants:
                    if v.get("featured_image"):
                        img = https(v["featured_image"])
                        break
                comp = re.findall(r"\d{1,3}\s?%\s?(?:organic |recycled |bci |supima )?[a-z]+", desc)
                rec = {
                    "key": key, "first_seen": prev_seen.get(key) or cand_seen.get(key, TODAY), "store": label,
                    "brand": vendor, "name": clean_title(p.get("title"), vendor),
                    "image": img or (https(imgs[0].get("src")) if imgs else None),
                    "url": url, "category": cat["name"],
                    "price": price, "was": res["was"], "discount_pct": disc,
                    "size": cat["size"].split("|")[0], "colour": colour, "tier": tier, "score": round(score, 1),
                    "role": role,
                    "why": f"{disc}% off at {label} · {cat['size'].split('|')[0]} in stock · {colour or 'colour per photo'} · {cat['name'].lower()}",
                    "fit_words": said(desc, ["regular fit", "classic fit", "straight leg", "straight fit", "tapered", "taper",
                                             "slim fit", "true to size", "size up", "size down", "raglan", "mid rise", "mid-rise",
                                             "high rise", "high-rise", "stretch", "brushed", "waffle", "corduroy", "waxed"]),
                    "composition": ", ".join(dict.fromkeys(comp))[:80] or None,
                    "desc": desc[:300],
                }
                # one entry per product line: same model in another colour (same store) or same title elsewhere
                base = re.split(r"\s+-\s+|,\s+", (rec["name"] or "").lower())[0]
                for dupe in (f"{label}|{base}", (rec["name"] or "").lower()):
                    if dupe in cands and cands[dupe]["score"] >= rec["score"]:
                        break
                else:
                    for dupe in (f"{label}|{base}", (rec["name"] or "").lower()):
                        cands[dupe] = rec
    uniq = {r["key"]: r for r in cands.values()}
    ranked = sorted(uniq.values(), key=lambda r: (-r["score"], r["price"]))
    yes = [r for r in ranked if not gate or norm_url(r["url"]) in approved]
    waiting = [dict(r, first_seen=cand_seen.get(r["key"], TODAY)) for r in ranked
               if gate and norm_url(r["url"]) not in approved][:cfg.get("max_candidates", 24)]
    out, per_cat, per_store = [], {}, {}
    for r in yes:
        if per_cat.get(r["category"], 0) >= cfg.get("max_per_category", 4):
            continue
        if per_store.get(r["store"], 0) >= cfg.get("max_per_store", 5):
            continue
        r = dict(r, first_seen=prev_seen.get(r["key"], TODAY))  # first day it was live on the site
        for k in ("desc", "fit_words", "composition"):
            r.pop(k, None)
        out.append(r)
        per_cat[r["category"]] = per_cat.get(r["category"], 0) + 1
        per_store[r["store"]] = per_store.get(r["store"], 0) + 1
        if len(out) >= cfg.get("max_finds", 16):
            break
    return out, waiting, errors


# -------------------------------------------------------------- the pool
# The For you feed and the Swipe deck rank a much bigger, looser pool than the deals above: new-in and sale rails
# from every source in finder.json "pool", menswear and womenswear, in every size. The taste engine on the site
# (docs/engine.js) does the judging for each person, with their own brief and every tap they make; this only throws out
# what can never be worn (kids', homeware, jewellery, lingerie, non-GBP shops) and keeps the files a sensible size.
# Don's own house rules (no white or loud colours, no logo brands, no blazers, the daily review's vetoes) no longer
# remove anything: they're written on each piece as "h" flags that only the owner's view hides.
POOL_ROLES = [  # keep in step with ROLES in docs/engine.js
    ("wallabee", ["wallabee"]), ("boot", ["chelsea", "boot", "boots", "chukka", "desert boot"]),
    # Heels and sandals only count on footwear: a "heel tab" or a "sandal-print tee" isn't a shoe.
    ("heel", ["heel", "heels", "heeled", "stiletto", "stilettos", "court shoe", "court shoes", "pumps", "slingback", "slingbacks", "kitten heel"]),
    ("sandal", ["sandal", "sandals", "slider", "sliders", "slide", "slides", "flip flop", "flip flops", "flip-flops", "espadrille", "espadrilles"]),
    ("clog", ["clog", "clogs", "mule", "mules", "slipper", "slippers", "birkenstock", "boston"]),
    # Smart shoes (derbies, brogues, loafers, Mary Janes, flats) only on footwear: a "Derby jacket" is a jacket.
    ("shoe", ["derby", "derbies", "brogue", "brogues", "oxfords", "oxford shoe", "oxford shoes", "loafer", "loafers", "monk strap", "double monk",
              "gibson", "mary jane", "mary janes", "ballet flat", "ballet flats", "ballet pump", "ballet pumps", "ballerina", "ballerinas", "flats"]),
    ("trainer", ["trainer", "trainers", "sneaker", "sneakers", "samba", "gazelle", "spezial", "janoski", "air max", "990", "991", "992",
                 "993", "996", "574", "576", "1500", "shoe", "shoes", "plimsoll", "vulc"]),
    ("socks", ["socks", "sock"]), ("underwear", ["boxer", "boxers", "briefs", "trunks", "boxer shorts"]),
    ("beanie", ["beanie", "watch cap", "toque", "beret"]), ("cap", ["cap", "5 panel", "five panel", "6 panel", "baseball", "snapback", "bucket hat", "hat"]),
    ("scarf", ["scarf", "snood"]), ("gloves", ["gloves", "mittens", "glove"]), ("belt", ["belt", "harness"]),
    ("bag", ["bag", "tote", "backpack", "rucksack", "holdall", "sling", "pouch", "duffle bag", "handbag", "handbags", "crossbody", "clutch"]),
    ("watch", ["watch"]),
    # One-pieces and skirts before shirts and tees: a "shirt dress" is a dress.
    ("dress", ["dress", "dresses", "gown", "pinafore", "shirtdress"]),
    ("jumpsuit", ["jumpsuit", "jumpsuits", "playsuit", "playsuits", "romper", "boilersuit", "boiler suit", "dungarees", "dungaree", "overalls", "catsuit"]),
    ("skirt", ["skirt", "skirts", "skort", "skorts"]),
    ("overshirt", ["overshirt", "over shirt", "shirt jacket", "shacket", "cpo", "chore shirt"]), ("cardigan", ["cardigan", "shrug", "bolero"]),
    ("fleece", ["fleece", "polartec"]),
    ("jacket", ["jacket", "coat", "parka", "blouson", "harrington", "bomber", "m-65", "m65", "anorak", "gilet", "smock", "blazer", "trench",
                "body warmer", "bodywarmer", "puffer", "track top", "track jacket"]),
    ("hoodie", ["hoodie", "hooded sweat", "hooded"]), ("sweat", ["sweatshirt", "sweat", "crewneck sweat"]),
    ("knit", ["jumper", "sweater", "knit", "knitted", "lambswool", "merino", "roll neck", "rollneck", "quarter zip", "half zip", "pullover"]),
    ("top", ["blouse", "blouses", "bodysuit", "bodysuits", "corset", "corsets", "bustier", "cami", "camisole", "crop top", "tank top", "tank",
             "vest top", "bralette", "tube top", "halter top", "halterneck", "halter neck", "bandeau", "tunic", "top", "tops"]),
    ("shirt", ["shirt", "oxford"]), ("tee", ["t-shirt", "tee", "t shirt", "henley", "long sleeve"]),
    ("shorts", ["shorts", "jorts", "denim short", "jean short", "cargo short", "cycling short", "biker short"]),
    ("jeans", ["jeans", "jean", "denim"]),
    ("jogger", ["jogger", "joggers", "sweatpant", "sweatpants", "track pant", "track pants", "trackpant", "trackpants", "track trousers",
                "lounge pant", "lounge pants", "sweat pant", "sweat pants", "legging", "leggings"]),
    ("chino", ["chino", "chinos", "cord", "cords", "pant", "pants", "fatigue", "trouser", "trousers", "pleated"]),
]
FOOT_ROLES = {"wallabee", "boot", "clog", "shoe", "trainer", "heel", "sandal"}
FOOT_ONLY = {"shoe", "heel", "sandal"}  # roles that need the product to be footwear (or say "shoes")
TOP_ROLES = {"tee", "shirt", "overshirt", "jacket", "fleece", "knit", "cardigan", "sweat", "hoodie", "top"}
ONE_PIECE = {"dress", "jumpsuit"}
LEG_ROLES = {"jeans", "chino", "trouser", "jogger", "shorts", "skirt"}
ACC_ROLES = {"cap", "beanie", "scarf", "gloves", "belt", "bag", "watch"}
POOL_CATEGORY = {
    "tee": "Tees", "shirt": "Shirts", "overshirt": "Jackets & Overshirts", "jacket": "Jackets & Overshirts", "fleece": "Mid-layers & Knits",
    "knit": "Mid-layers & Knits", "cardigan": "Mid-layers & Knits", "sweat": "Mid-layers & Knits", "hoodie": "Mid-layers & Knits",
    "top": "Tops", "dress": "Dresses & Jumpsuits", "jumpsuit": "Dresses & Jumpsuits", "skirt": "Skirts",
    "jeans": "Jeans", "chino": "Chinos & Trousers", "trouser": "Chinos & Trousers", "jogger": "Joggers & Shorts", "shorts": "Joggers & Shorts",
    "trainer": "Footwear", "boot": "Footwear", "wallabee": "Footwear", "clog": "Footwear", "shoe": "Footwear", "heel": "Footwear",
    "sandal": "Footwear", "socks": "Socks & Boxers",
    "underwear": "Socks & Boxers", "cap": "Accessories", "beanie": "Accessories", "scarf": "Accessories", "gloves": "Accessories",
    "belt": "Accessories", "bag": "Accessories", "watch": "Accessories"}
POOL_CAP_GROUP = {"tee": "tee", "shirt": "overshirt", "overshirt": "overshirt", "jacket": "jacket", "fleece": "knit", "knit": "knit",
                  "cardigan": "knit", "sweat": "knit", "hoodie": "knit", "top": "top", "dress": "dress", "jumpsuit": "dress", "skirt": "chinos",
                  "jeans": "jeans", "chino": "chinos", "trouser": "chinos",
                  "jogger": "chinos", "shorts": "chinos", "trainer": "trainers", "boot": "boots", "wallabee": "boots", "shoe": "boots", "clog": "trainers",
                  "heel": "boots", "sandal": "trainers",
                  "socks": "accessory", "underwear": "accessory", "cap": "accessory", "beanie": "accessory", "scarf": "accessory",
                  "gloves": "accessory", "belt": "accessory", "bag": "accessory", "watch": "accessory"}
# Departments: womenswear and menswear both go in the pool now (tagged g); children's clothes never do.
KIDS = ["girls", "boys", "kids", "kid's", "kids'", "junior", "juniors", "youth", "toddler", "toddlers", "baby", "babies", "infant", "children", "childrens", "children's"]
WOMEN = ["women", "womens", "women's", "woman", "wmns", "ladies", "female"]
MEN = ["men", "mens", "men's", "male"]
UNISEX = ["unisex", "gender neutral", "genderless", "all gender"]
# Not clothes, whatever the shop files them under (checked against the product type).
JUNK_TYPE = re.compile(r"jewel|necklace|earring|bracelet|\brings?\b|anklet|choker|homeware|\bhome\b|lighting|candle|gift ?card|beauty|"
                       r"fragrance|perfume|sticker|lingerie|\bbras?\b|knicker|hosiery|tights|bikini|swimsuit|swimwear|nightwear|pyjama|"
                       r"sleepwear|\bbooks?\b|stationery|\bart\b|\bprints?\b|poster|keyring|phone|sunglasses|eyewear|\bhair\b", re.I)
LOUD =["pink", "purple", "lilac", "lavender", "fuchsia", "magenta", "neon", "fluro", "fluo", "multi", "multicolour", "multicolor", "tie dye", "tie-dye", "rainbow"]
WASHED_WORDS = ["washed", "faded", "garment dyed", "garment-dyed", "pigment dyed", "pigment-dyed", "vintage", "sun faded", "overdyed", "stonewash", "stone wash"]
KEEP_DESC = ["regular fit", "relaxed fit", "slim fit", "classic fit", "straight leg", "straight fit", "tapered", "boxy", "oversized", "cropped",
             "longline", "drop shoulder", "raglan", "mid rise", "high rise", "stretch", "elastane", "brushed", "waffle", "corduroy", "waxed",
             "garment dyed", "garment-dyed", "pigment dyed", "washed", "organic", "recycled", "pfc free", "pfc-free", "pfas free",
             "fluorocarbon free", "made in england", "made in portugal", "made in scotland", "made in britain", "made in italy",
             "made in japan", "lined", "waterproof", "gore-tex", "lambswool", "merino", "cashmere", "fleece", "linen", "canvas", "twill",
             "ripstop", "moleskin", "selvedge", "loopback", "heavyweight", "midweight", "silver ion", "polygiene", "anti-odour"]
# Sleeve measurements from a size table in the description, for people with long (or short) arms. Only letter sizes,
# only rows that name the sleeve; inches become cm; "centre back" measurements are flagged (they include the shoulder).
SLEEVE_ROLES = {"shirt", "overshirt", "jacket", "fleece", "knit", "cardigan", "sweat", "hoodie"}
SIZE_WORDS = {"xxs": "XXS", "xs": "XS", "s": "S", "m": "M", "l": "L", "xl": "XL", "xxl": "XXL", "2xl": "XXL", "xxxl": "XXXL", "3xl": "XXXL",
              "small": "S", "medium": "M", "large": "L", "x-large": "XL", "extra large": "XL", "xx-large": "XXL"}
CB_WORDS = re.compile(r"centre back|center back|\bcb\b|back neck|from neck|nape")


def _num(x):
    m = re.search(r"\d{1,3}(?:[.,]\d)?", x or "")
    return float(m.group(0).replace(",", ".")) if m else None


def _sleeve_units(vals, context=""):
    """Sleeves run about 55-95 cm, or 22-38 inches: the size of the numbers says which (a table's words often mention
    both units, or a cm/in switch)."""
    if vals and sorted(vals)[len(vals) // 2] < 42:
        return [round(v * 2.54, 1) for v in vals]
    return vals


def _from_cb(label, cm):
    """Where the sleeve is measured from: "cb" (the back of the neck: said so, or 82 cm and up), None (the shoulder seam:
    up to 72 cm), or "?" in between, which could be either (raglan sleeves are often measured from the collar), so it's
    not used."""
    if CB_WORDS.search(label or ""):
        return "cb"
    mid = sorted(cm)[len(cm) // 2] if cm else 0
    return "cb" if mid >= 82 else None if mid <= 72 else "?"


def sleeve_table(body_html):
    """({size: cm}, "cb" or None) from the description's size table, or (None, None)."""
    raw = body_html or ""
    if "sleeve" not in raw.lower():
        return None, None
    for table in [t for t in re.findall(r"<table.*?</table>", raw, re.S | re.I) if "sleeve" in t.lower()][:4]:
        rows = []
        for tr in re.findall(r"<tr.*?</tr>", table, re.S | re.I):
            cells = [htmllib.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c))).strip().lower()
                     for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, re.S | re.I)]
            if cells:
                rows.append(cells)
        if len(rows) < 2:
            continue
        ctx = table.lower()
        # Sizes across the top, one row per measurement.
        head = [SIZE_WORDS.get(c.strip()) for c in rows[0]]
        if sum(1 for h in head if h) >= 2:
            for r in rows[1:]:
                if r and "sleeve" in r[0] and "short" not in r[0]:
                    vals = [(h, _num(c)) for h, c in zip(head, r) if h and _num(c)]
                    if len(vals) >= 2:
                        cm = _sleeve_units([v for _, v in vals], ctx + " " + r[0])
                        kind = _from_cb(r[0], cm)
                        if kind != "?":
                            return {h: v for (h, _), v in zip(vals, cm)}, kind
        # One row per size, the measurements across the top.
        col = next((i for i, c in enumerate(rows[0]) if "sleeve" in c and "short" not in c), None)
        if col is not None:
            pairs = [(SIZE_WORDS.get(r[0].strip()), _num(r[col])) for r in rows[1:] if len(r) > col]
            pairs = [(h, v) for h, v in pairs if h and v]
            if len(pairs) >= 2:
                cm = _sleeve_units([v for _, v in pairs], ctx + " " + rows[0][col])
                kind = _from_cb(rows[0][col], cm)
                if kind != "?":
                    return {h: v for (h, _), v in zip(pairs, cm)}, kind
    # A line of text: "Sleeve length: S 62cm, M 64cm, L 66cm".
    text = htmllib.unescape(re.sub(r"<[^>]+>", " ", raw)).lower()
    for m in re.finditer(r"sleeve(?: length)?[^.\n]{0,40}?[:\-–]\s*((?:(?:xxs|xs|s|m|l|xl|xxl|2xl|3xl)\s*[:\-]?\s*\d{2}(?:\.\d)?\s*(?:cm|\"|in)?[\s,/;|]*){2,})", text):
        pairs = re.findall(r"(xxs|xs|s|m|l|xl|xxl|2xl|3xl)\s*[:\-]?\s*(\d{2}(?:\.\d)?)", m.group(1))
        if len(pairs) >= 2:
            cm = _sleeve_units([float(v) for _, v in pairs], m.group(0))
            kind = _from_cb(m.group(0), cm)
            if kind != "?":
                return {SIZE_WORDS[h]: v for (h, _), v in zip(pairs, cm)}, kind
    return None, None


# Some shops only show their size chart on the product page itself (finder.json pool source "sleeves": "page"). Those
# pages are read a few dozen a run, Don's size and the newest first, and what they say is kept in sleeves.json for 60 days.
SLEEVE_PAGE_BUDGET, SLEEVE_PAGE_SECONDS, SLEEVE_KEEP_DAYS = 40, 150, 60


def run_sleeve_pages(finder, pools):
    shops = {src.get("label") for src in (finder.get("pool") or {}).get("sources", []) if src.get("sleeves") == "page"}
    cache = load(ROOT / "sleeves.json", {})
    cache = cache if isinstance(cache, dict) else {}
    today = uk_now().date().isoformat()
    cutoff = (uk_now().date() - dt.timedelta(days=SLEEVE_KEEP_DAYS)).isoformat()
    recs = [r for d in ("m", "w") for r in pools[d].get("items", []) if r.get("r") in SLEEVE_ROLES and r.get("u")]
    todo, done, found = {}, 0, 0
    for r in recs:
        if r.get("sl") or r.get("s") not in shops:
            continue
        c = cache.get(r["u"])
        if isinstance(c, dict) and (c.get("d") or "") >= cutoff:
            continue
        todo.setdefault(r["u"], r)
    # In Don's size first, then the rest; newest first within each.
    order = sorted(todo.values(), key=lambda r: (bool(r.get("z")), r.get("f") or ""), reverse=True)
    start = time.monotonic()
    for r in order[:SLEEVE_PAGE_BUDGET]:
        if time.monotonic() - start > SLEEVE_PAGE_SECONDS:
            break
        try:
            html_text = fetch_raw(r["u"], tries=2, gap=1.5, headers={"User-Agent": BROWSER_UA, "Accept": "text/html"})
        except Exception:
            continue
        sl, frm = sleeve_table(html_text)
        cache[r["u"]] = {"d": today, "sl": sl, "slm": frm} if sl else {"d": today}
        done += 1
        found += 1 if sl else 0
    live = {r["u"] for r in recs}
    cache = {u: c for u, c in cache.items() if u in live and isinstance(c, dict) and (c.get("d") or "") >= cutoff}
    for r in recs:
        c = cache.get(r["u"])
        if not r.get("sl") and c and c.get("sl"):
            r["sl"] = c["sl"]
            if c.get("slm"):
                r["slm"] = c["slm"]
    save(ROOT / "sleeves.json", dict(sorted(cache.items())))
    return done, found


# Claude's daily photo check (vision.json at the top of the repo): traits a title can't give, per pool piece.
VISION_TRAIT = re.compile(r"^(?:c|x|f|fit|det|st|sea|w):[a-z0-9-]{1,24}$")


VISION_DIR = ROOT / "vision"
VISION_KEEP_DAYS = 60


def load_vision():
    """Claude's photo looks: vision/YYYY-MM-DD.json, one file per daily review ({"d", "items": {key: [traits]}}), the
    newest look at a piece winning. Files over VISION_KEEP_DAYS old are deleted (the workflow commits that), so a piece
    still in the pool by then gets looked at again."""
    seen = {}
    if not VISION_DIR.is_dir():
        return seen
    cutoff = (uk_now().date() - dt.timedelta(days=VISION_KEEP_DAYS)).isoformat()
    for f in sorted(VISION_DIR.glob("*.json")):
        day = f.stem
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
            continue
        if day < cutoff:
            f.unlink()
            continue
        items = load(f, {}).get("items") or {}
        if isinstance(items, dict):
            for k, v in items.items():
                if isinstance(v, list):
                    seen[k] = v
    return seen


def apply_vision(pools):
    seen = load_vision()
    n = 0
    for dept in ("m", "w"):
        for rec in pools[dept].get("items", []):
            v = seen.get(rec.get("k"))
            if v is not None:
                rec["vi"] = [t for t in v if isinstance(t, str) and VISION_TRAIT.match(t)][:24]
                n += 1
    return n


# Logos and graphics the description owns up to ("embroidered logo on the chest", "back print"), so the site can sink them
# for people who don't want branding. A claim that's negated ("no logos", "logo-free", "without branding") doesn't count,
# and a printed or woven label is just a label.
MARK_WORDS = [("logo", r"logos?"), ("graphic", r"graphics?|artwork|motifs?|illustrat(?:ed|ion)|slogan|screen[ -]?print(?:ed)?|"
              r"(?:back|chest|front|placement|all[ -]?over|photo) print|printed (?:graphic|design|artwork)"),
              ("embroidered", r"embroider(?:ed|y)(?! (?:label|tab))"), ("badge", r"badges?|woven patch|embroidered patch|logo patch|patch logo")]
MARK_NEG = re.compile(r"(?:\b(?:no|not|non|without|zero|never|free of|minus|rather than|instead of|minimal|nothing|less|zero)\b[^.;:!?]{0,24}|\bnon-)$")
SMALL_MARK = re.compile(r"\b(?:small|tiny|mini|micro|subtle|tonal|discreet|understated)\b[^.;:!?]{0,14}$")


def marks_in(desc):
    """Words for the logos and graphics a description admits to: 'logo', 'subtle-branding' (a small one), 'graphic',
    'embroidered', 'badge'."""
    out = []
    for word, pat in MARK_WORDS:
        for m in re.finditer(r"(?<![a-z])(?:" + pat + r")(?![a-z])", desc):
            before, after = desc[max(0, m.start() - 34):m.start()], desc[m.end():m.end() + 10]
            if MARK_NEG.search(before) or re.match(r"[\s-]?free\b", after) or re.match(r"\s*(?:label|tab|care)", after):
                continue
            out.append("subtle-branding" if word in ("logo", "embroidered", "badge") and SMALL_MARK.search(before) else word)
            break
    return list(dict.fromkeys(out))


_meta_cache = {}
_page_cache = {}


def collection_page(store, coll, page):
    """One products.json page of a Shopify collection, fetched once per run (the deal finder and the pool share it)."""
    key = (store, coll, page)
    if key not in _page_cache:
        _page_cache[key] = fetch_json(f"https://{store}/collections/{coll}/products.json?limit=250&page={page}", tries=2, gap=1.0)
    return _page_cache[key]


def shop_currency(store):
    if store not in _meta_cache:
        try:
            _meta_cache[store] = (fetch_json(f"https://{store}/meta.json", tries=2, gap=1.0) or {}).get("currency")
        except Exception:
            _meta_cache[store] = None  # unknown: assume GBP (every source was checked when it was added)
    return _meta_cache[store]


TEE_WORDS = re.compile(r"\b(?:t|tee)[\s-]?shirts?\b")
# Vendor fields that name a department or a category rather than a brand.
GENERIC_VENDORS = {"men's", "mens", "men", "women's", "womens", "women", "unisex", "accessories", "clothing", "apparel", "footwear", "shoes",
                   "default", "outlet", "sale", "home", "homeware", "store", "shop", "n/a", "none", "other"}


def pool_role(title, ptype):
    """The kind of piece: from the title first (it names the piece), then the title with the shop's product type."""
    foot = bool(re.search(r"footwear|shoe|trainer|sneaker|boot|heel|sandal", (ptype or "").lower()))

    def match(text):
        # "T-Shirt" isn't a shirt, a polo shirt is closer to a tee, and a dress shirt or dress trousers aren't dresses.
        t = TEE_WORDS.sub("tee", text.lower()).replace("polo shirt", "polo tee")
        t = re.sub(r"\bdress(?=\s+(?:shirts?|trousers?|pants|shoes?|boots?)\b)", "smart", t)
        for role, words in POOL_ROLES:
            if foot and role not in FOOT_ROLES:
                continue
            if role in FOOT_ONLY and not foot and not re.search(r"\bshoes?\b", t):
                continue
            if words_in(t, words):
                return role
        return None
    return match(title) or match(f"{title} {ptype}") or ("trainer" if foot else None)


def one_size(o):
    return bool(re.fullmatch(r"(?i)\s*(one ?size|os|o/s|default title|n/?a|1 ?size|one|ns|osfa)\s*", str(o or "")))


SOCK_OK = re.compile(r"(?i)(\b(?:uk\s*)?(?:7|8|9)\s*[-–/]\s*(?:11|12)\b|\bm\s*/\s*l\b|\bl\s*/\s*xl\b|^\s*l\s*$|^\s*large\s*$|\b4[1-3]\s*[-–/]\s*4[5-7]\b)")


def pool_eval(role, variants):
    """Price and stock in Don's size for one colour's variants, or None if his size isn't offered."""
    if role in ACC_ROLES or role == "socks":
        mine = [v for v in variants if any(one_size(o) for o in variant_options(v))]
        if role == "socks" and not mine:
            mine = [v for v in variants if any(SOCK_OK.search(str(o)) for o in variant_options(v))]
        if not mine:
            res = evaluate_variants(variants, "L|M/L|L/XL", cents=False)
            return res
        live = [v for v in mine if v.get("available")]
        pool = live or mine
        best = min(pool, key=lambda v: float(v.get("price") or 1e9))
        price = float(best.get("price") or 0) or None
        was = float(best.get("compare_at_price") or 0) or None
        disc = round(100 * (1 - price / was)) if (was and price and was > price) else 0
        return {"price": price, "was": was if disc else None, "discount_pct": disc, "in_stock": bool(live), "alt_sizes": []}
    size = ("L" if role in TOP_ROLES else "UK 10" if role in FOOT_ROLES else "W34 L32|W34|L" if role in ("jeans", "chino", "trouser")
            else "L|W34" if role in ("jogger", "shorts") else "L|M/L")
    return evaluate_variants(variants, size, cents=False)


# The sizes a piece is offered in, for everyone (not just Don): letters for tops, waist/leg for trousers, UK/EU/US for
# shoes, and UK dress sizes (D10) for womenswear.
LETTER_SIZES = {"XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "4XL"}
SIZED_ROLES = TOP_ROLES | FOOT_ROLES | LEG_ROLES | ONE_PIECE
DUAL = re.compile(r"(XXS|XS|S|M|L|XL|XXL)/(XS|S|M|L|XL|XXL|XXXL)")


def stock_sizes(role, variants, dept="m"):
    """Every size in stock for one colour's variants, as canonical tokens (L, M/L, W34L32, W34, UK10, EU44, D10). Sorted, unique."""
    out = set()
    womens = dept in ("w", "u")
    for v in variants:
        if not v.get("available"):
            continue
        for o in variant_options(v):
            for t in canon(o):
                if role in FOOT_ROLES:
                    m = re.fullmatch(r"W(\d{2})", t)  # a bare "44" on a shoe is an EU size, not a waist
                    if m and 35 <= int(m.group(1)) <= 49:
                        t = "EU" + m.group(1)
                    if re.fullmatch(r"(UK|EU|US)\d{1,2}(\.5)?", t):
                        out.add(t)
                    continue
                # Womenswear dresses, tops and trousers come in UK dress sizes (4-26): "UK 10" or a bare "10".
                m = re.fullmatch(r"UK(\d{1,2})", t)
                if womens and m and 4 <= int(m.group(1)) <= 26 and int(m.group(1)) % 2 == 0:
                    out.add("D" + m.group(1))
                elif role in LEG_ROLES:
                    if re.fullmatch(r"W\d{2}(L\d{2})?", t) or t in LETTER_SIZES or DUAL.fullmatch(t):
                        out.add(t)
                elif t in LETTER_SIZES or DUAL.fullmatch(t):
                    out.add(t)
    order = {k: i for i, k in enumerate(["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "4XL"])}

    def key(t):
        nums = [float(x) for x in re.findall(r"\d+(?:\.5)?", t)]
        return (order.get(t.split("/")[0], 50), re.sub(r"[\d.]+", "", t), nums)
    return sorted(out, key=key)[:40]


def any_size_eval(variants):
    """Price and stock across every size (for pieces not in stock in Don's): the cheapest variant that's in stock."""
    live = [v for v in variants if v.get("available")]
    if not live:
        return None
    def num(x):
        try:
            return float(x) if x not in (None, "") else None
        except (TypeError, ValueError):
            return None
    best = min(live, key=lambda v: num(v.get("price")) or 1e9)
    price, was = num(best.get("price")), num(best.get("compare_at_price"))
    disc = round(100 * (1 - price / was)) if (was and price and was > price) else 0
    return {"price": price, "was": was if disc else None, "discount_pct": disc, "in_stock": True, "alt_sizes": []}


def colour_option_index(p):
    for i, o in enumerate(p.get("options") or []):
        if re.search(r"colou?r|wash|shade", str(o.get("name", "")), re.I):
            return i
    return None


def source_collections(src):
    """(kind, collection, department) for each rail a source lists: "new"/"sale" in the shop's own department ("g",
    menswear unless it says otherwise), plus "w_new"/"w_sale" (womenswear) and "m_new"/"m_sale" (menswear) at mixed shops."""
    g0 = src.get("g", "m")
    out = []
    for key, kind, g in (("new", "new", g0), ("sale", "sale", g0), ("w_new", "new", "w"), ("w_sale", "sale", "w"),
                         ("m_new", "new", "m"), ("m_sale", "sale", "m")):
        for coll in src.get(key) or []:
            out.append((kind, coll, g))
    return out


def fair_share(items, prior, cap_all, cap_store, store_cap=None):
    """Deal the best of each shop in turn, so a few big sale rails can't crowd out the smaller shops."""
    by_store = {}
    for r in sorted(items, key=lambda r: -prior(r)):
        by_store.setdefault(r["s"], []).append(r)
    limit = {s: min(cap_store, (store_cap(lst[0]) if store_cap else None) or cap_store) for s, lst in by_store.items()}
    per_store, keep = {}, []
    while len(keep) < cap_all and any(by_store.values()):
        for store in list(by_store):
            lst = by_store[store]
            if not lst or per_store.get(store, 0) >= limit[store]:
                by_store[store] = []
                continue
            keep.append(lst.pop(0))
            per_store[store] = per_store.get(store, 0) + 1
            if len(keep) >= cap_all:
                break
    return keep, per_store


def run_pool(cfg, prev_pools, vetoed_urls):
    """Two pools: "m" (menswear and unisex, docs/pool.json) and "w" (womenswear and unisex, docs/pool-w.json)."""
    pc = cfg.get("pool") or {}
    empty = {"m": {"items": []}, "w": {"items": []}}
    if not pc.get("sources"):
        return empty, []
    low = lambda xs: [x.lower() for x in xs or []]
    caps, factor = pc.get("caps", {}), float(pc.get("premium_factor", 1.6))
    allow, deny, junk = low(pc.get("brands")), low(pc.get("exclude_brands")), low(pc.get("junk"))
    seen_first, seen_price = {}, {}
    for prev in prev_pools:
        for it in prev.get("items", []):
            if it.get("k") and it.get("f"):
                seen_first.setdefault(it["k"], it["f"])
            # Price watch: the lowest and highest price seen since we started watching (ps), so the site can tell a real
            # drop from a sale price that never moves.
            k, p = it.get("k"), it.get("p")
            if k and isinstance(p, (int, float)) and p > 0:
                lo, hi = it.get("lo") or p, it.get("hi") or p
                old = seen_price.get(k)
                seen_price[k] = {"lo": min(lo, old["lo"]) if old else lo, "hi": max(hi, old["hi"]) if old else hi,
                                 "ps": min(filter(None, [it.get("ps") or TODAY, old and old["ps"]]))}
    errors, out = [], {}
    for src in pc["sources"]:
        store, label = src["store"], src.get("label") or src["store"]
        cur = shop_currency(store)
        if cur and cur != "GBP":
            errors.append(f"{label}: prices are in {cur}, skipped")
            continue
        only = set(src.get("only") or [])
        for kind, coll, g in source_collections(src):
            for page in range(1, int(src.get("pages", 1)) + 1):
                try:
                    d = collection_page(store, coll, page)
                except Exception as e:
                    errors.append(f"{label} {coll}: {str(e)[:70]}")
                    break
                prods = d.get("products", [])
                if not prods:
                    break
                for p in prods:
                    for rec in pool_records(p, src, store, label, kind, g, only, caps, factor, allow, deny, junk, vetoed_urls):
                        # First sighting: the shop's own publish date, so a new source (or the first run) doesn't
                        # make everything look "new in" at once.
                        pub = rec.pop("pub", "") or ""
                        rec["f"] = seen_first.get(rec["k"]) or (pub if re.fullmatch(r"\d{4}-\d{2}-\d{2}", pub) and pub < TODAY else TODAY)
                        sp = seen_price.get(rec["k"])
                        rec["ps"] = sp["ps"] if sp else TODAY
                        if sp and sp["lo"] < rec["p"] - 0.005:
                            rec["lo"] = round(sp["lo"], 2)
                        if sp and sp["hi"] > rec["p"] + 0.005:
                            rec["hi"] = round(sp["hi"], 2)
                        old = out.get(rec["k"])
                        if old and old["g"] != rec["g"]:
                            rec["g"] = old["g"] = "u"  # on a men's and a women's rail: it's for everyone
                        if not old or (rec["d"] or 0) > (old["d"] or 0):
                            out[rec["k"]] = rec
    items = list(out.values())

    def prior(r):
        brand = (r["b"] or "").lower()
        fresh = (NOW.date() - dt.date.fromisoformat(r["f"])).days if r.get("f") else 99
        # In the owner's size counts for a lot in the menswear pool, so widening it to every size never thins out his feed.
        return ((6 if fresh <= 2 else 3 if fresh <= 7 else 0) + (3 if any(brand.startswith(b) for b in allow) else 0)
                + min(r["d"] or 0, 50) / 10 + (2 if r["src"] == "new" else 0) + (4 if r.get("_m") else 0)
                - (5 if r["r"] in ("socks", "underwear") else 0))
    pools = {}
    limits = {"m": (int(pc.get("max_items", 900)), int(pc.get("max_per_store", 110))),
              "w": (int(pc.get("max_items_w", pc.get("max_items", 900))), int(pc.get("max_per_store_w", pc.get("max_per_store", 110))))}
    # The other department's shops only lend a few unisex pieces (a menswear shop's beanies in the womenswear pool).
    cross = int(pc.get("max_per_store_cross", 25))
    for dept, (cap_all, cap_store) in limits.items():
        keep, per_store = fair_share([r for r in items if r["g"] in (dept, "u")], prior, cap_all, cap_store,
                                     lambda r, d=dept: cross if r["_sg"] != d else None)
        keep.sort(key=lambda r: (r["f"], r["d"] or 0), reverse=True)
        clean = []
        for r in keep:
            c = {k: v for k, v in r.items() if k not in ("_m", "_sg") and not (k == "g" and v == "m") and not (k == "h" and not v)}
            clean.append(c)
        pools[dept] = {"generated": NOW.isoformat().replace("+00:00", "Z"), "count": len(clean), "stores": per_store, "items": clean}
    return pools, errors


# ---------------------------------------------------------------- delivery and returns
# What each shop charges to deliver to a sample address in each region, read from the shop itself: Shopify's cart API
# quotes its real rates for a postcode, the way its own checkout would. Plus the returns window and whether returns are
# free, from the shop's refund policy. A region is a sample postcode; add one here and the site picks it up.
SHIP_REGIONS = {
    "gb": {"label": "Great Britain", "country": "United Kingdom", "province": "", "zip": "SW1A 1AA"},
    "ni": {"label": "Northern Ireland", "country": "United Kingdom", "province": "", "zip": "BT1 1AA"},
    "ie": {"label": "Ireland", "country": "Ireland", "province": "Dublin", "zip": "D02 X285"},
}
SHIP_STALE_DAYS = 6       # re-check a shop about once a week
SHIP_PER_RUN = 10         # shops per run (three runs a day: every shop within a couple of days)
SHIP_BUDGET_S = 240       # and never more than four minutes of a run
BIG_CART = 200            # a cart this size shows whether delivery becomes free


def ship_days(name):
    """Delivery days from a rate's name: "Standard (3-5 working days)" -> [3, 5], "Next Day" -> [1, 1]."""
    n = (name or "").lower()
    m = re.search(r"(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:working\s+|business\s+)?days?", n)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        return [min(a, b), max(a, b)] if max(a, b) <= 30 else None
    m = re.search(r"(\d{1,2})\s*(?:working\s+|business\s+)?days?", n)
    if m and int(m.group(1)) <= 30:
        return [int(m.group(1)), int(m.group(1))]
    if re.search(r"next[\s-]*(?:working[\s-]*)?day", n):
        return [1, 1]
    return None


def parse_rates(j):
    """Shopify's shipping_rates.json -> [[name, price, min_days, max_days], ...] cheapest first, or None if it gave none."""
    rates = (j or {}).get("shipping_rates")
    if not isinstance(rates, list):
        return None
    out = []
    for r in rates[:8]:
        try:
            price = round(float(r.get("price")), 2)
        except (TypeError, ValueError):
            continue
        name = re.sub(r"\s+", " ", str(r.get("presentment_name") or r.get("name") or "Delivery")).strip()[:60]
        days = None
        dd = r.get("delivery_days")
        if isinstance(dd, list) and dd and all(isinstance(x, int) for x in dd):
            days = [min(dd), max(dd)]
        days = days or ship_days(name)
        out.append([name, price] + (days or [None, None]))
    out.sort(key=lambda x: x[1])
    return out


def policy_facts(ship_text, refund_text):
    """What the policies say: a free-delivery threshold, a note about Northern Ireland, the returns window and cost."""
    st, rt = (ship_text or "").lower(), (refund_text or "").lower()
    out = {}
    m = re.search(r"free[^.]{0,80}?(?:over|above|when you spend|spend(?:ing)? over|orders of|for orders over|orders over|of more than)\s*£\s?(\d{2,3})", st)
    if m:
        out["free_over"] = int(m.group(1))
    for sent in re.split(r"(?<=[.!?])\s+", ship_text or ""):
        if re.search(r"northern ireland", sent, re.I) and 15 < len(sent) < 260:
            out["ni_note"] = re.sub(r"\s+", " ", sent).strip()[:200]
            break
    best = None
    for m in re.finditer(r"(\d{1,3})\s*(?:-|\s)?(?:calendar |working |business )?days?", rt):
        n = int(m.group(1))
        ctx = rt[max(0, m.start() - 90):m.end() + 90]
        if 7 <= n <= 365 and re.search(r"return|refund|exchange", ctx):
            best = n
            break
    if best:
        out["returns_days"] = best
    if re.search(r"free (?:uk )?returns?|returns? (?:are|is) free|free of charge to return|free return label|free returns? label", rt):
        out["returns_free"] = True
    elif re.search(r"(?:responsible for|cover|pay(?:ing)? for|at your own)[^.]{0,60}(?:return (?:shipping|postage|delivery|costs?)|cost of return|own (?:shipping|postage))|"
                   r"return (?:shipping|postage) (?:costs? )?(?:is|are) (?:not refundable|non[- ]refundable|your responsibility)|(?:fee|charge) of £\s?\d", rt):
        out["returns_free"] = False
    return out


class ShopCart:
    """A cookie-keeping session with one Shopify shop, for its cart API."""

    def __init__(self, store):
        self.store = store
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, path, body=None, timeout=20):
        url = f"https://{self.store}{path}"
        hdrs = {"User-Agent": BROWSER_UA, "Accept": "application/json", "Accept-Language": "en-GB,en;q=0.9"}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            hdrs["Content-Type"] = "application/json"
        wait = 1.0 - (time.monotonic() - _last_hit.get(self.store, 0))
        if wait > 0:
            time.sleep(wait)
        _last_hit[self.store] = time.monotonic()
        try:
            with self.opener.open(urllib.request.Request(url, data=data, headers=hdrs, method="POST" if body is not None else "GET"), timeout=timeout) as r:
                text = r.read().decode("utf-8", "replace")
                return r.status, (json.loads(text) if text.strip().startswith(("{", "[")) else {})
        except urllib.error.HTTPError as e:
            try:
                text = e.read().decode("utf-8", "replace")
                return e.code, (json.loads(text) if text.strip().startswith(("{", "[")) else {})
            except Exception:
                return e.code, {}

    def rates(self, region):
        q = urllib.parse.urlencode({"shipping_address[zip]": region["zip"], "shipping_address[country]": region["country"],
                                    "shipping_address[province]": region["province"]})
        code, j = self.call(f"/cart/shipping_rates.json?{q}")
        rates = parse_rates(j) if code == 200 else None
        if rates is None and code in (200, 202):
            # Carrier-calculated rates are worked out in the background: ask, then collect.
            self.call(f"/cart/prepare_shipping_rates.json?{q}", body={})
            for _ in range(3):
                time.sleep(1.5)
                code, j = self.call(f"/cart/async_shipping_rates.json?{q}")
                if code == 200 and parse_rates(j) is not None:
                    rates = parse_rates(j)
                    break
        if code == 422 or (rates is not None and not rates):
            return {"no": True}  # the shop doesn't deliver there
        return {"r": rates} if rates else None


def cheap_variant(store):
    """A cheap, in-stock variant to put in the cart (from the pages this run already fetched, else the shop's newest)."""
    prods = []
    for (st, _coll, _page), d in _page_cache.items():
        if st == store and isinstance(d, dict):
            prods += d.get("products", [])
    if not prods:
        try:
            prods = (fetch_json(f"https://{store}/products.json?limit=60", tries=2, gap=1.0) or {}).get("products", [])
        except Exception:
            prods = []
    best = None
    for p in prods:
        if re.search(r"gift ?card|voucher|donation|sample|e-?gift", f"{p.get('title', '')} {p.get('product_type', '')}", re.I):
            continue
        for v in p.get("variants") or []:
            try:
                price = float(v.get("price"))
            except (TypeError, ValueError):
                continue
            if v.get("available") and 5 <= price <= 150 and (not best or price < best[1]):
                best = (v.get("id"), price)
    return best


def check_shipping(store, label):
    """One shop's delivery to each region (rates, and whether a big cart ships free) and its returns policy."""
    out = {"host": store, "checked": TODAY, "to": {}}
    v = cheap_variant(store)
    if not v or not v[0]:
        out["err"] = "nothing in stock to price delivery with"
        return out
    vid, price = v
    cart = ShopCart(store)
    code, _ = cart.call("/cart/add.js", {"items": [{"id": vid, "quantity": 1}]})
    if code != 200:
        out["err"] = f"cart refused ({code})"
        return out
    for key, region in SHIP_REGIONS.items():
        got = cart.rates(region)
        if got:
            out["to"][key] = got
    # A bigger basket: does delivery become free?
    qty = max(2, min(20, int(BIG_CART // max(price, 1)) + 1))
    code, _ = cart.call("/cart/change.js", {"id": vid, "quantity": qty})
    if code == 200:
        for key in ("gb", "ni"):
            if key in out["to"] and out["to"][key].get("r"):
                big = cart.rates(SHIP_REGIONS[key])
                if big and big.get("r"):
                    out["to"][key]["free200"] = big["r"][0][1] == 0
    cart.call("/cart/clear.js", {})
    texts = {}
    for name in ("shipping-policy", "refund-policy"):
        try:
            texts[name] = page_text(fetch_raw(f"https://{store}/policies/{name}", tries=1, gap=1.0, headers={"Accept": "text/html"}))[:20000]
        except Exception:
            texts[name] = ""
    out.update(policy_facts(texts.get("shipping-policy"), texts.get("refund-policy")))
    return out


def run_shipping(finder, prev):
    """Check the shops whose delivery details are oldest, a few per run, within a time budget."""
    pc = (finder or {}).get("pool") or {}
    shops = {}
    for src in pc.get("sources") or []:
        shops.setdefault(src.get("label") or src["store"], src["store"])
    stores = dict((prev or {}).get("stores") or {})
    stores = {k: v for k, v in stores.items() if k in shops}  # shops that left the pool drop out
    due = sorted(shops, key=lambda lab: (stores.get(lab) or {}).get("checked", ""))
    due = [lab for lab in due if (NOW.date() - dt.date.fromisoformat((stores.get(lab) or {}).get("checked", "2000-01-01"))).days >= SHIP_STALE_DAYS]
    started, done, errors = time.monotonic(), 0, []
    for lab in due[:SHIP_PER_RUN]:
        if time.monotonic() - started > SHIP_BUDGET_S:
            break
        try:
            stores[lab] = check_shipping(shops[lab], lab)
            done += 1
        except Exception as e:
            errors.append(f"{lab}: {str(e)[:80]}")
            stores[lab] = dict(stores.get(lab) or {"host": shops[lab], "to": {}}, checked=TODAY, err=str(e)[:80])
    return {"generated": NOW.isoformat().replace("+00:00", "Z"), "regions": {k: v["label"] for k, v in SHIP_REGIONS.items()},
            "stores": dict(sorted(stores.items()))}, done, errors


WOMENS_ROLES = {"dress", "skirt", "heel", "top", "jumpsuit"}


def department(tl, tagl, g0, role):
    """m, w or u for one product: what its title and type say, then its tags, else the rail it was found on. Shops' tags
    are noisy ("Outlet-Mens-Bottoms" on a skirt), so on a womenswear shop a dress, skirt, top or heel stays womenswear
    unless its title says otherwise."""
    if words_in(tl, UNISEX):
        return "u"
    w_title, m_title = bool(words_in(tl, WOMEN)), bool(words_in(tl, MEN))
    if w_title != m_title:
        return "w" if w_title else "m"
    if words_in(tagl, UNISEX):
        return "u"
    w_tag, m_tag = bool(words_in(tagl, WOMEN)), bool(words_in(tagl, MEN))
    g = "u" if (w_tag and m_tag) else "w" if w_tag else "m" if m_tag else g0
    if g0 == "w" and role in WOMENS_ROLES:
        return "w"
    return g


def pool_records(p, src, store, label, kind, g0, only, caps, factor, allow, deny, junk, vetoed_urls):
    title = (p.get("title") or "").strip()
    ptype = (p.get("product_type") or "").strip()
    tags = p.get("tags") or []
    tags = tags if isinstance(tags, list) else [t.strip() for t in str(tags).split(",")]
    tl, tagl = f"{title} {ptype}".lower(), " ".join(tags).lower()
    # Children's clothes, homeware, jewellery and the like never go in.
    if words_in(tl, KIDS) or words_in(tl, junk) or (ptype and JUNK_TYPE.search(ptype)):
        return []
    if words_in(tagl, KIDS) and not (words_in(tagl, WOMEN) or words_in(tagl, MEN) or words_in(tagl, UNISEX)):
        return []
    role = pool_role(title, ptype)
    if not role:
        return []
    g = department(tl, tagl, g0, role)
    if g == "w" and role in ("underwear", "socks"):
        return []
    if g == "m" and role == "top":
        role = "tee"  # menswear "tops" are tank and long-sleeve tops
    cat = POOL_CATEGORY.get(role)
    if only and cat not in only:
        return []
    vendor = (p.get("vendor") or "").strip()
    # A single-brand shop's "vendor" is often its supplier or a sub-line ("Z034291", "Solovair Vegan"): the shop is the brand.
    if src.get("own_brand") or not vendor or vendor.lower() in GENERIC_VENDORS:
        vendor = label
    if vendor.isupper() and len(vendor) > 4:
        vendor = vendor.title()
    vl = vendor.lower()
    # A multi-brand shop's menswear is narrowed to the brands it's vetted for; its womenswear isn't (that list is menswear).
    if src.get("brand_filter") and g == "m" and not any(vl.startswith(b) for b in allow):
        return []
    url = f"https://{store}/products/{p['handle']}"
    # Don's house rules: flagged for his view only, never removed for anyone else.
    house = []
    if any(vl.startswith(b) for b in deny):
        house.append("brand")
    if norm_url(url) in vetoed_urls:
        house.append("veto")
    if re.search(r"\bblazers?\b", tl) and role not in FOOT_ROLES:
        house.append("blazer")
    desc = page_text(p.get("body_html")).lower()
    keep_desc = [w for w in KEEP_DESC if w in desc]
    comp = re.findall(r"\d{1,3}\s?%\s?(?:organic |recycled |bci |supima )?[a-z]+", desc)
    # Shop tags are full of internal codes (BFCMPHASE1, YBlocklist, AFFORD...): keep only plain words.
    clean_tags = [t for t in tags if re.fullmatch(r"[A-Za-z][a-z]+(?:[ -][A-Za-z]?[a-z]+){0,3}", t or "")
                  and not re.search(r"sale|new|gender|size|filter|hidden|exclude|outlet|blocklist|stock|discount|offer|men|women|clothing|apparel|picks?|latest|drop|archive|gift", t, re.I)][:10]
    marks = marks_in(desc)
    sleeves, sleeve_from = sleeve_table(p.get("body_html")) if role in SLEEVE_ROLES else (None, None)
    # Marks go first so the 300-character cap never cuts them off.
    text = " ".join(dict.fromkeys(marks + [ptype] + clean_tags + keep_desc + comp))[:300]
    ci = colour_option_index(p)
    variants = p.get("variants") or []
    groups = {}
    if ci is not None:
        for v in variants:
            groups.setdefault((v.get(f"option{ci + 1}") or "").strip(), []).append(v)
    if not groups or len(groups) > 8:
        groups = {"": variants}
    cap = caps.get(POOL_CAP_GROUP.get(role, "jacket"), 300)
    menswear = g in ("m", "u")
    recs = []
    for colour, vs in list(groups.items())[:4]:
        cl = colour.lower()
        flags = list(house)
        if words_in(f"{cl} {title.lower()}", LOUD):
            flags.append("loud")
        washed = words_in(f"{cl} {title.lower()} {desc[:200]}", WASHED_WORDS)
        if role not in FOOT_ROLES:
            white = re.search(r"(?<![a-z-])white\b", f"{cl} {title.lower()}") and not re.search(r"off[ -]?white|ecru|cream|chalk|bone|natural", f"{cl} {title.lower()}")
            if white:
                flags.append("white")
            elif re.search(r"\b(red|orange|scarlet|crimson)\b", f"{cl} {title.lower()}") and not washed:
                flags.append("red")
        mine = pool_eval(role, vs) if menswear else None
        mine_ok = bool(mine and mine["in_stock"] and mine["price"])
        sizes = stock_sizes(role, vs, g) if role in SIZED_ROLES else []
        # In stock in Don's size, or (for everyone else) in stock in some size the site can match.
        res = mine if mine_ok else (any_size_eval(vs) if (sizes or role not in SIZED_ROLES) else None)
        if not res or not res["in_stock"] or not res["price"]:
            continue
        price, was, disc = res["price"], res["was"], res["discount_pct"]
        if price > cap or (was and was > factor * cap and disc < 40):
            continue
        img = None
        for v in vs:
            if v.get("featured_image"):
                img = https(v["featured_image"])
                break
        if not img:
            imgs = p.get("images") or []
            img = https(imgs[0].get("src")) if imgs else None
        if not img:
            continue
        name = clean_title(title, vendor)
        if colour and colour.lower() not in name.lower() and len(groups) > 1:
            name = f"{name}, {colour}"
        k = norm_url(url) + (("~" + re.sub(r"[^a-z0-9]+", "-", colour.lower().replace("&", " and ")).strip("-")[:40]) if colour and len(groups) > 1 else "")
        alt = [a for a in res.get("alt_sizes", []) if canon(a) & {"XL"}][:1]
        rec = {"k": k, "u": url, "b": vendor, "n": name, "s": label, "c": POOL_CATEGORY.get(role), "r": role,
               "p": round(price, 2), "w": round(was, 2) if was else None, "d": disc, "i": img, "t": text,
               # z: Don's size when it's in stock (empty when only other sizes are); zs: every size in stock.
               "z": ("UK 10" if role in FOOT_ROLES else "W34" if role in ("jeans", "chino", "trouser") else "L" if role in TOP_ROLES | {"jogger", "shorts"} else "")
               if mine_ok else "", "src": kind,
               "g": g, "h": flags, "pub": str(p.get("published_at") or p.get("created_at") or "")[:10], "_m": mine_ok,
               "_sg": src.get("g", "m")}
        if sizes:
            rec["zs"] = sizes
        if sleeves:
            rec["sl"] = sleeves
            if sleeve_from:
                rec["slm"] = sleeve_from
        if colour and len(groups) > 1:
            rec["v"] = colour
        if alt:
            rec["x"] = ["XL"]
        recs.append(rec)
    return recs


def verify_picks(picks, prev_picks=()):
    """Live price/stock for each pick, plus since/start_price: how long it has run (the review rotates stale picks)."""
    prev = {p.get("url"): p for p in prev_picks if p.get("url")}
    out = []
    for pk in picks.get("picks", []):
        rec = dict(pk)
        url = pk.get("url", "")
        kind = kind_for(url)
        if kind in CHECKS and pk.get("size"):
            rec["store"] = store_label(url)
            try:
                res = CHECKS[kind](url, pk["size"], pk.get("variant"))
                rec["image"] = res.pop("image", None) or rec.get("image")
                rec.update({"price_now": res["price"], "in_stock": res["in_stock"],
                            "discount_pct": res["discount_pct"], "was": res["was"], "verified": TODAY})
            except ValueError as e:  # size not offered / product gone
                rec.update({"in_stock": False, "verified": TODAY, "verify_error": str(e)[:80]})
            except Exception as e:
                rec.update({"verify_error": str(e)[:80]})
        old = prev.get(pk.get("url")) or {}
        rec["since"] = old.get("since") or TODAY
        rec["start_price"] = old["start_price"] if old.get("start_price") is not None else rec.get("price_now", pk.get("price"))
        out.append(rec)
    return out


# ------------------------------------------------------------- daily drop
def uk_now():
    try:
        from zoneinfo import ZoneInfo
        return NOW.astimezone(ZoneInfo("Europe/London"))
    except Exception:
        return NOW


def email_img(url, w, h):
    """Uniform w x h (2x) thumbnails where the image CDN can crop/pad; email clients can't object-fit."""
    if not url:
        return None
    W, H = 2 * w, 2 * h
    if "/cdn/shop/" in url or "cdn.shopify.com" in url:
        u = re.sub(r"([?&])(width|height|crop)=[^&]*", r"\1", url).rstrip("?&")
        return u + ("&" if "?" in u else "?") + f"width={W}&height={H}&crop=center"
    if "marksandspencer.app" in url:
        return re.sub(r"/images/[^/]+/", f"/images/w_{W},h_{H},c_pad,b_white,q_auto,f_auto/", url)
    if "barbour.com/dw/image" in url:
        return url.split("?")[0] + f"?sw={W}&sh={H}&sm=fit&bgcolor=FFFFFF&q=75"
    if "image.uniqlo.com" in url:  # 3:4 originals are 1500x2000 (~350KB); the CDN resizes on ?width
        return url.split("?")[0] + f"?width={W}"
    return url


def capsule_progress(results, wardrobe):
    """Outfits Don can wear with what he owns, and the gaps (slot roles) ranked by how many outfits they hold up."""
    labels = wardrobe.get("role_labels", {})
    owned = {r.get("role") for r in results if r.get("bought") and r.get("role")}
    owned |= {s.get("role") for s in wardrobe.get("staples", []) if s.get("owned") and s.get("role")}
    winter = NOW.month in WINTER_MONTHS
    forms = [f for f in wardrobe.get("formulas", []) if not (f.get("season") == "summer" and winter)]
    ready, gaps = 0, {}
    for f in forms:
        missing = [sl for sl in f.get("slots", []) if not sl.get("optional") and not set(sl.get("roles", [])) & owned]
        ready += not missing
        for sl in missing:
            key = tuple(sorted(sl.get("roles", [])))
            g = gaps.setdefault(key, {"roles": set(key), "outfits": [],
                                      "label": " or ".join(labels.get(r, r).lower() for r in sl.get("roles", []))})
            g["outfits"].append(f.get("name", ""))
    return {"ready": ready, "total": len(forms), "gaps": sorted(gaps.values(), key=lambda g: -len(g["outfits"])),
            "owned_roles": owned}


def build_drop(results, finds, picked, hist, counts, wardrobe=None, note=None):
    """docs/drop.html: the Daily Drop email. Table layout + one <style> block (Gmail-safe), ~20KB."""
    from html import escape as e
    now_uk = uk_now()
    day = now_uk.strftime("%a %-d %b")
    yday = (NOW.date() - dt.timedelta(days=1)).isoformat()
    font = "'Archivo','Helvetica Neue',Helvetica,Arial,sans-serif"
    pg = capsule_progress(results, wardrobe or {})

    def gbp(x):
        return "" if x is None else (f"&pound;{x:.0f}" if float(x).is_integer() else f"&pound;{x:.2f}")

    def plain_gbp(x):
        return gbp(x).replace("&pound;", "£")

    def full(r):
        return f"{r.get('brand', '')} {r.get('name', '')}".replace("®", "").strip()

    def feedback(r):
        """Opens the piece on the site, where Love, Not for me and the rest save in one tap."""
        key = urllib.parse.quote(item_key(r.get("url", ""), r.get("variant")), safe="")
        return (f'<a href="{SITE}#item={key}" style="color:#6B6A65;text-decoration:underline;white-space:nowrap">'
                f'Rate it in Next Piece &rarr;</a>')

    # ---- what goes in
    picks = [p for p in picked if p.get("in_stock") is not False and not p.get("verify_error")][:3]
    pick_urls = {p.get("url") for p in picks}
    new_picks = [p for p in picks if p.get("since", TODAY) == TODAY]
    gap_roles = set().union(*[g["roles"] for g in pg["gaps"]]) if pg["gaps"] else set()
    buys = sorted([r for r in results if r.get("signal") == "BUY" and not r.get("bought") and r["url"] not in pick_urls
                   and (not gap_roles or r.get("role") in gap_roles)],
                  key=lambda r: -(r.get("discount_pct") or 0))[:4]
    moves = []
    for r in results:
        if r.get("bought") or r.get("signal") in ("LINK ERROR", "CHECK MANUALLY"):
            continue
        series = hist.get(str(r["id"]), [])
        if not series or series[-1][0] != TODAY:
            continue
        before = [h for h in series if h[0] < TODAY]
        if not before:
            continue
        (_, p0, s0), (_, p1, s1) = before[-1], series[-1]
        if s0 == 0 and s1 == 1:
            moves.append((0, "Back in", f"{e(full(r))} is back in {e(r['size'].split('|')[0])} at {gbp(p1)}", r["url"]))
        elif s1 == 1 and p0 and p1 and p0 - p1 >= 1:
            moves.append((1, "Price drop", f"{e(full(r))} {gbp(p0)} &rarr; <b>{gbp(p1)}</b>", r["url"]))
        elif s0 == 1 and s1 == 0:
            moves.append((2, "Sold out", f"{e(full(r))} sold out in {e(r['size'].split('|')[0])}", r["url"]))
    moves.sort(key=lambda m: m[0])
    fresh = [f for f in finds if f.get("first_seen", "") >= yday and f["url"] not in pick_urls]
    deals_title = "New on the rail" if fresh else "Best deals right now"
    deals = (fresh or [f for f in finds if f["url"] not in pick_urls])[:4]
    quiet = not moves and not fresh and not new_picks

    # ---- subject: lead with the best thing today, not counts
    drops = sum(1 for m in moves if m[1] == "Price drop")
    backs = sum(1 for m in moves if m[1] == "Back in")

    def short(p):
        return p.get("short") or (p.get("name", "").split(",")[0]).strip()

    def price_bit(p):
        disc = p.get("discount_pct") or 0
        return plain_gbp(p.get("price_now", p.get("price"))) + (f" (−{disc}%)" if disc >= 20 else "")

    if quiet:
        subject = f"The Drop · {day}: nothing new today"
    else:
        bits = []
        lead = (new_picks or picks or [None])[0]
        if lead:
            more = len(picks) - 1
            bits.append(f"{short(lead)} {price_bit(lead)}" + (f" + {more} more pick{'s' * (more != 1)}" if more > 0 else ""))
        if backs:
            bits.append(f"{backs} back in your size")
        if drops:
            bits.append(f"{drops} price drop{'s' * (drops != 1)}")
        if fresh:
            bits.append(f"{len(fresh)} new deal{'s' * (len(fresh) != 1)}")
        subject = f"The Drop · {day}: " + (", ".join(bits) if bits else "today's edit")
    pre = ("Today's edit: " + " · ".join(f"{p.get('brand', '')} {short(p)} {plain_gbp(p.get('price_now', p.get('price')))}" for p in picks)
           if picks else "Your capsule, checked this morning.")

    # ---- building blocks
    def price_html(now, was, disc, size=14):
        red = disc and disc >= 10
        h = f'<span style="font-weight:700;font-size:{size}px;color:{"#B3261E" if red else "#000"}">{gbp(now)}</span>'
        if was and disc:
            h += f' <s style="color:#6B6A65;font-size:{size - 1}px">{gbp(was)}</s> <span style="color:#B3261E;font-size:{size - 2}px">&minus;{disc}%</span>'
        return h

    def tile(url, img, w, h):
        src = email_img(img, w, h)
        inner = (f'<img src="{e(src)}" width="{w}" alt="" style="display:block;width:100%;max-width:{w}px;height:auto;border:0">'
                 if src else f'<div style="height:{h}px"></div>')
        return f'<a href="{e(url)}" style="display:block;background:#F2F1ED;text-decoration:none">{inner}</a>'

    def card(r, price, meta, meta_color="#6B6A65"):
        url, brand = r["url"], r.get("brand", "")
        return (f'{tile(url, r.get("image"), 270, 338)}'
                f'<p style="margin:12px 0 0;font-size:12px;color:#6B6A65">{e(brand.replace("®", ""))}</p>'
                f'<p style="margin:2px 0 0;font-size:14px;line-height:1.35"><a href="{e(url)}" style="color:#000;text-decoration:none">{e(r.get("name", ""))}</a></p>'
                f'<p style="margin:6px 0 0">{price}</p>'
                f'<p style="margin:3px 0 0;font-size:12.5px;color:{meta_color}">{meta}</p>'
                f'<p style="margin:7px 0 0;font-size:12px;line-height:1.7">{feedback(r)}</p>')

    def grid(cells):
        rows = ""
        for i in range(0, len(cells), 2):
            a = cells[i]
            b = cells[i + 1] if i + 1 < len(cells) else ""
            rows += (f'<tr><td class="col" width="270" valign="top" style="padding:0 0 32px">{a}</td>'
                     f'<td class="gap" width="20" style="font-size:0">&nbsp;</td>'
                     f'<td class="col" width="270" valign="top" style="padding:0 0 32px">{b}</td></tr>')
        return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{rows}</table>'

    def section(title, body, note=""):
        n = f'<span style="float:right;font-size:13px;color:#6B6A65;font-weight:400">{note}</span>' if note else ""
        return (f'<tr><td class="px" style="padding:40px 30px 0"><h2 class="wide" style="margin:0 0 20px;font-size:21px;'
                f'font-weight:700;letter-spacing:-.005em;border-top:1px solid #E4E2DC;padding-top:18px">{n}{title}</h2>{body}</td></tr>')

    def progress():
        if not pg["total"]:
            return ""
        cells = "".join(
            f'<td width="{100 // pg["total"]}%" style="height:6px;font-size:0;line-height:0;background:'
            f'{"#3E4A23" if i < pg["ready"] else "#E4E2DC"}">&nbsp;</td>'
            + ('<td width="4" style="font-size:0;line-height:0">&nbsp;</td>' if i < pg["total"] - 1 else "")
            for i in range(pg["total"]))
        gaps = ", ".join(f'{g["label"]} ({len(g["outfits"])} outfit{"s" * (len(g["outfits"]) != 1)})' for g in pg["gaps"][:3])
        line = (f'<b style="color:#000">{pg["ready"]} of {pg["total"]} outfits</b> ready to wear with what you own'
                + (f'. Missing: {e(gaps)}.' if gaps else '. The capsule is complete.'))
        return (f'<tr><td class="px" style="padding:20px 30px 0"><table role="presentation" width="100%" cellpadding="0" '
                f'cellspacing="0"><tr>{cells}</tr></table><p style="margin:10px 0 0;font-size:13px;line-height:1.5;'
                f'color:#4A4945">{line} <a href="{SITE}#outfits" style="color:#4A4945">Outfits</a></p></td></tr>')

    # ---- sections
    out = [progress()]
    if note:
        # The Sunday roundup. What the taste engine learned stays private: it's on the You tab, behind sign-in,
        # because this email is built from public files.
        out.append(f'<tr><td class="px" style="padding:26px 30px 0"><p style="margin:0;padding:16px 18px;background:#F2F1ED;font-size:14.5px;'
                   f'line-height:1.55;color:#1A1A18"><b>Sunday roundup.</b> What Next Piece learned from your taps this week, what moved up '
                   f'and what moved down: <a href="{SITE}#you" style="color:#1A1A18">see your weekly report</a>.</p></td></tr>')
    if quiet:
        rows = "".join(
            f'<tr><td width="64" valign="top" style="padding:0 14px 14px 0">{tile(p["url"], p.get("image"), 64, 80)}</td>'
            f'<td valign="middle" style="padding:0 0 14px;font-size:14px;line-height:1.45">'
            f'<a href="{e(p["url"])}" style="color:#000;text-decoration:none">{e(full(p))}</a><br>'
            f'<span style="color:#6B6A65;font-size:13px">{gbp(p.get("price_now", p.get("price")))} &middot; '
            f'{e(p.get("size", "").split("|")[0])} in stock</span></td></tr>' for p in picks)
        out.append(f'<tr><td class="px" style="padding:30px 30px 0"><h1 class="wide" style="margin:0;font-size:30px;line-height:1.05;'
                   f'font-weight:800;letter-spacing:-.015em">Nothing new today</h1>'
                   f'<p style="margin:10px 0 22px;font-size:15px;line-height:1.5;color:#6B6A65">No new deals, price drops or restocks '
                   f'since yesterday. Your picks are still in stock:</p>'
                   f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{rows}</table></td></tr>')
    else:
        if picks:
            rows = ""
            for p in picks:
                pr = p.get("price_now", p.get("price"))
                meta = f'{e(p.get("size", "").split("|")[0])} in stock' if p.get("in_stock") else e(p.get("size", ""))
                if p.get("since", TODAY) == TODAY:
                    meta = "New today &middot; " + meta
                rows += (f'<tr><td class="pimg" width="200" valign="top" style="padding:0 22px 30px 0">{tile(p["url"], p.get("image"), 200, 250)}</td>'
                         f'<td valign="top" style="padding:0 0 30px">'
                         f'<p style="margin:0;font-size:12px;color:#6B6A65">{e(p.get("brand", "").replace("®", ""))}</p>'
                         f'<p style="margin:2px 0 0;font-size:18px;line-height:1.3"><a href="{e(p["url"])}" style="color:#000;text-decoration:none">{e(p.get("name", ""))}</a></p>'
                         f'<p style="margin:8px 0 0">{price_html(pr, p.get("was"), p.get("discount_pct"), 16)}</p>'
                         f'<p style="margin:3px 0 0;font-size:12.5px;color:#3E4A23;font-weight:600">{meta}</p>'
                         f'<p style="margin:10px 0 0;font-size:14px;line-height:1.55;color:#4A4945">{e(p.get("why", ""))}</p>'
                         f'<p style="margin:12px 0 0;font-size:13px;font-weight:600"><a href="{e(p["url"])}" style="color:#000">Shop at {e(p.get("store") or store_label(p["url"]))}</a></p>'
                         f'<p style="margin:6px 0 0;font-size:12px;line-height:1.7">{feedback(p)}</p>'
                         f'</td></tr>')
            out.append(f'<tr><td class="px" style="padding:30px 30px 0"><h1 class="wide h1" style="margin:0;font-size:44px;line-height:.95;'
                       f'font-weight:800;letter-spacing:-.02em">Today&rsquo;s edit</h1>'
                       f'<p style="margin:10px 0 26px;font-size:15px;color:#6B6A65">Picked for the brief and your gaps, in stock in your size this morning.</p>'
                       f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{rows}</table></td></tr>')
        if moves:
            li = "".join(
                f'<tr><td style="padding:11px 0;border-bottom:1px solid #E4E2DC;font-size:14px;line-height:1.45">'
                f'<span style="display:inline-block;min-width:84px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;'
                f'color:{"#3E4A23" if k < 2 else "#6B6A65"}">{lab}</span> <a href="{e(u)}" style="color:#000;text-decoration:none">{txt}</a></td></tr>'
                for k, lab, txt, u in moves[:8])
            out.append(section("Since yesterday", f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{li}</table>'))
        if buys:
            cells = [card(r, price_html(r.get("price"), r.get("was"), r.get("discount_pct")),
                          f'At or under your {gbp(r.get("target"))} target', "#3E4A23") for r in buys]
            out.append(section("Ready to buy", grid(cells), "fills a gap" if gap_roles else f'{len(buys)} on the list'))
        if deals:
            cells = [card(f, price_html(f.get("price"), f.get("was"), f.get("discount_pct")),
                          f'{e(f.get("size", ""))} in stock &middot; {e(f.get("store", ""))}') for f in deals]
            out.append(section(deals_title, grid(cells), f'<a href="{SITE}#deals" style="color:#6B6A65">All deals</a>'))

    watching = sum(1 for r in results if not r.get("bought"))
    instock = sum(1 for r in results if r.get("in_stock") and not r.get("bought"))
    body = "".join(out)
    html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>{e(subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,400..800&display=swap" rel="stylesheet">
<style>
body{{margin:0;padding:0;background:#FFFFFF}} table{{border-collapse:collapse}} img{{border:0}}
body,td,p,a,h1,h2{{font-family:{font}}} .wide{{font-stretch:125%}}
@media (max-width:620px){{.w{{width:100%!important}} .px{{padding-left:18px!important;padding-right:18px!important}}
.h1{{font-size:36px!important}} .pimg{{width:132px!important;padding-right:16px!important}} .col{{width:48%!important}} .gap{{width:4%!important}}}}
</style></head>
<body style="margin:0;padding:0;background:#FFFFFF;color:#000">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">{e(pre)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF"><tr><td align="center">
<table role="presentation" class="w" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px">
<tr><td class="px" style="padding:22px 30px 18px;border-bottom:1px solid #E4E2DC">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><a href="{SITE}" class="wide" style="font-size:19px;font-weight:800;letter-spacing:.06em;color:#000;text-decoration:none">CAPSULE</a></td>
<td align="right" style="font-size:13px;color:#6B6A65">The Drop &middot; {day}</td></tr></table></td></tr>
{body}
<tr><td class="px" style="padding:36px 30px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="background:#000"><a href="{SITE}" style="display:inline-block;padding:13px 22px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none">Open the capsule</a></td>
<td style="padding-left:18px;font-size:14px"><a href="{SITE}#outfits" style="color:#000">Outfits</a> &nbsp;&middot;&nbsp; <a href="{SITE}#deals" style="color:#000">Deals</a></td>
</tr></table></td></tr>
<tr><td class="px" style="padding:30px 30px 0;font-size:14px;line-height:1.55;color:#4A4945">
<b style="color:#000">Steer it.</b> <i>Rate it in Next Piece</i> opens the piece on the site: &hearts; and &times; teach it what you like in one tap, on any device. Or reply with what you want more or less of.</td></tr>
<tr><td class="px" style="padding:28px 30px 40px;font-size:12px;line-height:1.6;color:#6B6A65">
Watching {watching} pieces &middot; {instock} in stock in your size &middot; prices checked {now_uk.strftime('%H:%M')} UK.<br>
Sizes: tops L, trousers W34 L32, shoes UK 10. <a href="{SITE}drop.html" style="color:#6B6A65">View in browser</a></td></tr>
</table></td></tr></table></body></html>
"""
    (DOCS / "drop.html").write_text(html, encoding="utf-8")

    def plain(r, price):
        return f"- {full(r)}, {plain_gbp(price)}: {r.get('url', '')}"
    text = [subject, ""] + ([f"Sunday roundup: your weekly taste report is on the You tab: {SITE}#you", ""] if note else [])
    if pg["total"]:
        gaps = ", ".join(g["label"] for g in pg["gaps"][:3])
        text += [f"{pg['ready']} of {pg['total']} outfits ready to wear" + (f". Missing: {gaps}." if gaps else "."), ""]
    if quiet:
        text += ["Nothing new since yesterday. Your picks are still in stock:"] + [plain(p, p.get("price_now", p.get("price"))) for p in picks] + [""]
    else:
        if picks:
            text += ["TODAY'S EDIT"] + [plain(p, p.get("price_now", p.get("price"))) for p in picks] + [""]
        if buys:
            text += ["READY TO BUY"] + [plain(r, r.get("price")) for r in buys] + [""]
        if deals:
            text += [deals_title.upper()] + [plain(f, f.get("price")) for f in deals] + [""]
    text += [f"With photos: {SITE}drop.html"]
    return subject, "\n".join(text)


def send_drop(subject, text, picks_updated, prev_state, strong=True):
    """Email docs/drop.html over Gmail SMTP with the product photos embedded (inline CID parts).

    Needs repo secrets GMAIL_USER + GMAIL_APP_PASSWORD (optional DROP_TO). Sends at most once per UK
    day: after the morning review has written picks.json (its push triggers this run), or from 12:00 UK
    as a fallback if the review didn't run. Returns the drop state kept in data.json; the review checks
    drop.date and only sends through its Gmail connector (no photos) when this didn't.
    """
    state = {k: prev_state.get(k) for k in ("date", "at", "subject", "via", "images") if prev_state.get(k)}
    user = os.environ.get("GMAIL_USER", "").strip()
    pw = re.sub(r"\s+", "", os.environ.get("GMAIL_APP_PASSWORD", ""))
    to = os.environ.get("DROP_TO", "").strip() or user
    today = uk_now().date().isoformat()
    if not (user and pw):
        return dict(state, status="smtp not set up (GMAIL_USER / GMAIL_APP_PASSWORD secrets)")
    if state.get("date") == today:
        return dict(state, status="already sent today")
    if picks_updated != today and uk_now().hour < 11:
        return dict(state, status="waiting for today's review")
    # Don's call: only email on strong days (the review flags them in picks.json) plus the Sunday roundup.
    if not strong and uk_now().weekday() != 6:
        return dict(state, status="quiet day: no email (strong days and Sundays only)")
    import smtplib
    import ssl
    from email.message import EmailMessage
    from email.utils import formatdate, make_msgid
    from html import unescape
    html = (DOCS / "drop.html").read_text(encoding="utf-8").replace('href="mailto:?', f'href="mailto:{to}?')
    parts, n = {}, 0

    def inline(m):
        url = unescape(m.group(1))
        if url not in parts:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA, "Accept": "image/jpeg,image/png;q=0.9,image/*;q=0.5"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    ctype, data = r.headers.get_content_type(), r.read(3_000_000)
                if not ctype.startswith("image/") or len(data) < 200:
                    raise ValueError(ctype)
                parts[url] = (make_msgid(domain="capsule.drop")[1:-1], ctype, data)
            except Exception as ex:
                print(f"drop image kept remote ({str(ex)[:60]}): {url[:90]}")
                return m.group(0)
        return f'<img src="cid:{parts[url][0]}"'

    html = re.sub(r'<img src="(https://[^"]+)"', inline, html)
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = subject, f"Next Piece <{user}>", to
    msg["Date"], msg["Message-ID"] = formatdate(localtime=True), make_msgid(domain="capsule.drop")
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    body = msg.get_payload()[1]
    for cid, ctype, data in parts.values():
        main, sub = ctype.split("/", 1)
        body.add_related(data, maintype=main, subtype=sub, cid=f"<{cid}>", disposition="inline")
        n += 1
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=60) as s:
            s.login(user, pw)
            s.send_message(msg)
    except Exception as ex:
        print(f"drop email FAILED: {ex}", file=sys.stderr)
        return dict(state, status=f"send failed: {str(ex)[:120]}")
    print(f"drop emailed with {n} photos embedded")
    return {"date": today, "at": NOW.isoformat().replace("+00:00", "Z"), "subject": subject, "via": "smtp",
            "images": n, "status": "sent"}


# ------------------------------------------------------------ notifications
def notify(lines):
    hook = os.environ.get("DISCORD_WEBHOOK", "").strip()
    for ln in lines:
        print("alert:", ln)
    if not hook or not lines:
        return
    msg, chunks = "", []
    for ln in ["**Next Piece update** — " + SITE] + lines:
        if len(msg) + len(ln) + 1 > 1900:
            chunks.append(msg)
            msg = ""
        msg += ln + "\n"
    chunks.append(msg)
    for c in chunks:
        try:
            req = urllib.request.Request(hook, data=json.dumps({"content": c}).encode(),
                                         headers={"Content-Type": "application/json", "User-Agent": UA["User-Agent"]})
            urllib.request.urlopen(req, timeout=20).read()
        except Exception as e:
            print(f"discord notify failed: {e}", file=sys.stderr)


# --------------------------------------------------------------------- main
def main():
    cfg = load(ROOT / "items.json", None)
    finder = load(ROOT / "finder.json", {})
    picks = load(ROOT / "picks.json", {"picks": []})
    prev = load(DOCS / "data.json", {"items": []})
    prev_by_id = {str(i.get("id")): i for i in prev.get("items", [])}
    prev_finds = load(DOCS / "finds.json", {"finds": []})
    hist = load(DOCS / "history.json", {})
    wardrobe = load(ROOT / "wardrobe.json", {})

    skip_h = os.environ.get("SKIP_IF_FRESH_HOURS", "").strip()
    if skip_h and prev.get("generated"):
        age = (NOW - dt.datetime.fromisoformat(prev["generated"].replace("Z", "+00:00"))).total_seconds() / 3600
        if age < float(skip_h):
            print(f"Data is {age:.1f}h old (< {skip_h}h): skipping this fallback run.")
            return

    results, errors, checked, blocked = [], 0, 0, 0
    for item in cfg["items"]:
        rec = dict(item)
        rec["checked"] = TODAY
        rec["store"] = store_label(item["url"])
        kind = kind_for(item["url"], item.get("check"))
        live = kind in LIVE
        if prev_by_id.get(str(item["id"]), {}).get("image"):
            rec["image"] = prev_by_id[str(item["id"])]["image"]
        key = str(item["id"])
        try:
            if not item.get("bought"):
                if live:
                    checked += 1
                try:
                    rec.update({k: v for k, v in check_item(item).items() if v is not None or k != "image"})
                except Blocked as e:
                    # shop refused this run: show the last good reading instead of a broken link
                    blocked += 1
                    last = prev_by_id.get(key, {})
                    seen = [h for h in hist.get(key, []) if h[1] is not None]
                    rec.update({"blocked": True, "block_reason": str(e)[:80],
                                "last_price": last.get("price") if last.get("price") is not None else item.get("last_price"),
                                "checked_on": seen[-1][0] if seen else item.get("checked_on")})
            if (not live or rec.get("blocked")) and not item.get("bought"):
                rec["price"] = rec.get("last_price", item.get("last_price"))
                rec["in_stock"] = None
                if rec.get("checked_on"):
                    rec["stale_days"] = (NOW.date() - dt.date.fromisoformat(rec["checked_on"])).days
            rec["signal"] = signal_for(item, rec)
        except Exception as e:
            errors += 1
            rec["signal"] = "LINK ERROR"
            rec["error"] = str(e)[:140]
            last = prev_by_id.get(key, {})
            if last.get("price") is not None:
                rec["last_seen_price"] = last["price"]
        if live and not item.get("bought") and rec["signal"] not in ("LINK ERROR", "CHECK MANUALLY"):
            series = update_history(hist, key, rec.get("price"), rec.get("in_stock"))
            rec.update(trend(series))
        elif key in hist:
            rec.update(trend(hist[key]))
        results.append(rec)

    if checked and errors > max(4, checked // 2):
        print(f"ABORT: {errors}/{checked} checks failed — looks like a network block; keeping yesterday's data.")
        notify([f"🔴 Next Piece checker: {errors}/{checked} item checks failed this run — data not updated."])
        sys.exit(2)

    watched = {urllib.parse.urlsplit(i["url"]).path.rstrip("/").split("/")[-1] for i in cfg["items"]}
    finds, candidates, finder_errors = run_finder(finder, watched, prev_finds) if finder else ([], [], [])
    # The daily review's vetoes (finder.json "block") are Don's: they flag pieces for his view, they don't remove them.
    vetoed_urls = {norm_url(u) for u in finder.get("block", [])}
    prev_pools = [load(DOCS / "pool.json", {"items": []}), load(DOCS / "pool-w.json", {"items": []})]
    pools, pool_errors = run_pool(finder, prev_pools, vetoed_urls) if finder else ({"m": {"items": []}, "w": {"items": []}}, [])
    seen_by_photo = apply_vision(pools)
    sleeve_pages = run_sleeve_pages(finder, pools) if finder else (0, 0)
    picked = verify_picks(picks, prev_finds.get("picks", []))
    shipping, ship_done, ship_errors = run_shipping(finder, load(DOCS / "shipping.json", {}))

    # ---- alerts: only changes since the previous run
    lines = []

    def full(r):
        return f"{r.get('brand', '')} {r['name']}".strip()

    for r in results:
        p = prev_by_id.get(str(r["id"]))
        if r["signal"] in ("BOUGHT", "LINK ERROR", "CHECK MANUALLY"):
            continue
        if r["signal"] == "BUY" and (not p or p.get("signal") != "BUY"):
            lines.append(f"🟢 **BUY** {full(r)} — {money(r.get('price'))} (target {money(r['target'])}) {r['url']}")
        elif p and r.get("in_stock") and p.get("in_stock") is False:
            lines.append(f"🔁 Back in your size: {full(r)} — {money(r.get('price'))} {r['url']}")
        elif p and r.get("in_stock") and p.get("price") and r.get("price") and p["price"] - r["price"] >= 5:
            lines.append(f"⬇️ Price drop: {full(r)} {money(p['price'])} → {money(r['price'])} {r['url']}")
    prev_keys = {f.get("key") for f in prev_finds.get("finds", [])}
    fresh = [f for f in finds if f["key"] not in prev_keys][:5]
    for f in fresh:
        lines.append(f"🆕 Deal: {f['brand']} {f['name']} — {money(f['price'])} (−{f['discount_pct']}%, {f['store']}) {f['url']}")

    DOCS.mkdir(exist_ok=True)
    counts = {}
    for r in results:
        counts[r["signal"]] = counts.get(r["signal"], 0) + 1
    save(DOCS / "history.json", hist, compact=True)
    save(DOCS / "pool.json", pools["m"], compact=True)
    save(DOCS / "pool-w.json", pools["w"], compact=True)
    # Today's price of every pool piece, with its department and the sizes in stock, for the Worker's price-drop alerts
    # (it reads this on a schedule; "g" must stay the first key, so the Worker can tell a new file from the first bytes).
    save(DOCS / "prices.json", {"g": NOW.isoformat().replace("+00:00", "Z"),
                                "p": {r["k"]: [r["p"], r.get("g") or "m", " ".join(r.get("zs") or [])]
                                      for d in ("m", "w") for r in pools[d].get("items", []) if r.get("p")}}, compact=True)
    save(DOCS / "shipping.json", shipping, compact=True)
    save(DOCS / "finds.json", {"generated": NOW.isoformat().replace("+00:00", "Z"), "finds": finds,
                               "picks": picked, "picks_updated": picks.get("updated"), "errors": finder_errors,
                               "candidates": candidates})
    fresh_picks = picks.get("updated") == uk_now().date().isoformat()
    note = uk_now().weekday() == 6
    subject, text = build_drop(results, finds, picked, hist, counts, wardrobe, note=note)
    print("drop:", subject)
    strong = bool(picks.get("strong")) if fresh_picks else False
    drop = send_drop(subject, text, picks.get("updated"), prev.get("drop") or {}, strong=strong)
    print("drop email:", drop.get("status"))
    save(DOCS / "data.json", {"generated": NOW.isoformat().replace("+00:00", "Z"), "sizes": cfg.get("sizes", {}),
                              "errors": errors, "counts": counts, "items": results, "wardrobe": wardrobe, "drop": drop})
    notify(lines)
    print(f"{len(results)} items, {checked} checked, {errors} errors, {blocked} blocked | {len(finds)} finds "
          f"({len(fresh)} new), {len(candidates)} candidates awaiting review, {len(picked)} picks | {len(lines)} alerts")
    for e in finder_errors:
        print("finder:", e)
    for dept, name in (("m", "menswear"), ("w", "womenswear")):
        pl = pools[dept]
        print(f"pool ({name}): {pl.get('count', 0)} pieces from {len(pl.get('stores', {}))} shops, "
              f"{sum(1 for r in pl.get('items', []) if r.get('sl'))} with sleeve measurements")
    print(f"sleeve charts: {sleeve_pages[0]} product pages read this run, {sleeve_pages[1]} with a sleeve measurement")
    print(f"photo check: {seen_by_photo} pool pieces carry Claude's photo traits")
    for e in pool_errors:
        print("pool:", e)
    print(f"delivery: {ship_done} shops checked this run, {len(shipping['stores'])} on file")
    for e in ship_errors:
        print("delivery:", e)


if __name__ == "__main__":
    main()
