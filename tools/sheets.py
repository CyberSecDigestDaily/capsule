#!/usr/bin/env python3
"""Contact sheets for Claude's daily photo check, and recording what it saw.

  python3 tools/sheets.py build POOL.json [--since YYYY-MM-DD] [--extra 60] [--max 160] [--out /tmp/sheets]
      Picks the pieces to look at: every menswear or unisex piece first seen on or after --since that hasn't been looked
      at (no "vi" in the pool yet), then up to --extra more without a look (in the owner's size first, then the biggest
      reductions, then the newest). Downloads small photos and lays them out 5 x 4 per sheet, numbered, with brand, name
      and price under each, as OUT/sheet_01.jpg ... plus OUT/index.json ([{n, sheet, k, b, name, p, u}]). Open the
      sheets with the Read tool.

  python3 tools/sheets.py apply ANSWERS.json --vocab vision.json [--index /tmp/sheets/index.json] [--out vision/YYYY-MM-DD.json]
      ANSWERS.json: {"<tile number>": ["c:olive", "x:waffle", "st:workwear"], ...}; every tile on the sheets should have an
      entry ([] when there's nothing to add). Names not in vision.json's vocab are dropped and reported. Writes today's
      looks to vision/<today>.json (adding to it if the file is already there), one small file per day: the price check
      reads them all, newest look first, and drops files over 60 days old.

Needs Pillow (pip install pillow). Photos come from the shops' own CDNs, asked for small.
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import io
import json
import re
import sys
import textwrap
import urllib.request
from pathlib import Path

COLS, ROWS, TILE_W, TILE_H, CAP_H = 5, 4, 240, 300, 46


def load(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def small(url):
    """The photo at 400px wide: Shopify CDNs take a width parameter."""
    if "cdn.shopify.com" in url or "/cdn/shop/" in url:
        url = re.sub(r"([?&])width=\d+", r"\1", url).rstrip("?&")
        return url + ("&" if "?" in url else "?") + "width=400"
    return url


def fetch(url):
    req = urllib.request.Request(small(url), headers={"User-Agent": "Mozilla/5.0 (capsule photo check)"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read()


def choose(pool, since, extra, cap):
    # A piece carries "vi" in the pool once it has been looked at (an empty list: looked at, nothing to add).
    items = [it for it in pool.get("items", []) if it.get("g") != "w" and it.get("k") and it.get("i") and "vi" not in it]
    new = [it for it in items if (it.get("f") or "") >= since]
    rest = [it for it in items if (it.get("f") or "") < since]
    rest.sort(key=lambda it: (not it.get("h"), bool(it.get("z")), it.get("d") or 0, it.get("f") or ""), reverse=True)
    return (new + rest[:extra])[:cap]


def build(args):
    from PIL import Image, ImageDraw, ImageFont
    pool = load(args.pool, {"items": []})
    picked = choose(pool, args.since, args.extra, args.max)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("sheet_*.jpg"):
        old.unlink()
    photos = {}
    with cf.ThreadPoolExecutor(8) as ex:
        futs = {ex.submit(fetch, it["i"]): it["k"] for it in picked}
        for f in cf.as_completed(futs):
            try:
                photos[futs[f]] = Image.open(io.BytesIO(f.result())).convert("RGB")
            except Exception as e:  # a photo that won't load is skipped, and looked at another day
                print("photo failed:", futs[f], str(e)[:80], file=sys.stderr)
    picked = [it for it in picked if it["k"] in photos]
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 13)
        bold = ImageFont.truetype("DejaVuSans-Bold.ttf", 15)
    except OSError:
        font = bold = ImageFont.load_default()
    index, per = [], COLS * ROWS
    for s in range(0, len(picked), per):
        sheet_no = s // per + 1
        sheet = Image.new("RGB", (COLS * TILE_W, ROWS * (TILE_H + CAP_H)), "white")
        draw = ImageDraw.Draw(sheet)
        for j, it in enumerate(picked[s:s + per]):
            n = s + j + 1
            x, y = (j % COLS) * TILE_W, (j // COLS) * (TILE_H + CAP_H)
            ph = photos[it["k"]]
            ph.thumbnail((TILE_W - 8, TILE_H - 8))
            sheet.paste(ph, (x + (TILE_W - ph.width) // 2, y + (TILE_H - ph.height) // 2))
            draw.rectangle([x + 2, y + 2, x + 38, y + 22], fill="black")
            draw.text((x + 6, y + 4), str(n), fill="white", font=bold)
            cap = f"{it.get('b', '')} · {it.get('n', '')}"
            lines = textwrap.wrap(cap, 30)[:2]
            if it.get("p"):
                lines[-1] = (lines[-1][:26] + " · £" + f"{it['p']:g}") if lines else "£" + f"{it['p']:g}"
            for li, line in enumerate(lines):
                draw.text((x + 4, y + TILE_H + 2 + li * 16), line, fill="black", font=font)
            index.append({"n": n, "sheet": sheet_no, "k": it["k"], "b": it.get("b"), "name": it.get("n"), "p": it.get("p"), "u": it.get("u")})
        sheet.save(out / f"sheet_{sheet_no:02d}.jpg", quality=82)
    (out / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=0), encoding="utf-8")
    sheets = (len(picked) + per - 1) // per
    print(f"{len(picked)} pieces on {sheets} sheet(s) in {out} ({sum(1 for it in picked if (it.get('f') or '') >= args.since)} new)")


def apply(args):
    answers = load(args.answers, None)
    index = load(args.index, [])
    vocab_file = load(args.vocab, None)
    if not isinstance(answers, dict) or not isinstance(vocab_file, dict):
        sys.exit("answers or vision.json missing or not JSON")
    vocab = {f"{ns}:{k}" for ns, ks in (vocab_file.get("vocab") or {}).items() for k in ks}
    by_n = {str(r["n"]): r for r in index}
    today = dt.date.today().isoformat()
    out = Path(args.out or f"vision/{today}.json")
    day = load(out, None) if out.exists() else None
    if not isinstance(day, dict) or not isinstance(day.get("items"), dict):
        day = {"d": today, "items": {}}
    items = day["items"]
    dropped, done = [], 0
    for n, traits in answers.items():
        r = by_n.get(str(n))
        if not r or not isinstance(traits, list):
            continue
        good = []
        for t in traits:
            t = str(t).strip().lower()
            (good if t in vocab else dropped).append(t)
        items[r["k"]] = list(dict.fromkeys(good))[:24]
        done += 1
    missing = [r["n"] for r in index if str(r["n"]) not in answers]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(day, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"recorded {done} looks in {out} ({len(items)} today)" + (f"; dropped unknown names: {sorted(set(dropped))}" if dropped else "")
          + (f"; no answer for tiles {missing}" if missing else ""))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("pool")
    b.add_argument("--since", default=(dt.date.today() - dt.timedelta(days=1)).isoformat())
    b.add_argument("--extra", type=int, default=60)
    b.add_argument("--max", type=int, default=160)
    b.add_argument("--out", default="/tmp/sheets")
    a = sub.add_parser("apply")
    a.add_argument("answers")
    a.add_argument("--index", default="/tmp/sheets/index.json")
    a.add_argument("--vocab", default="vision.json")
    a.add_argument("--out")
    args = ap.parse_args()
    build(args) if args.cmd == "build" else apply(args)


if __name__ == "__main__":
    main()
