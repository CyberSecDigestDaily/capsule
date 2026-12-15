Claude's daily photo check: one file per day, `YYYY-MM-DD.json` = `{"d": day, "items": {pool key: [traits]}}`, written by
the review task with `tools/sheets.py apply`. Trait names come from the vocabulary in `../vision.json`. The price check
copies the newest look at each piece into `docs/pool.json` as `vi` and deletes day files over 60 days old.
