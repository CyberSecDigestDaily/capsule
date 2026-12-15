#!/usr/bin/env bash
# Starts the Worker locally with test invite/review hashes and a fresh local D1, runs the API tests, stops it.
set -euo pipefail
cd "$(dirname "$0")/.."
INV="test-invite-0123456789abcdef"; REV="test-review-key-0123456789abcdefghijklmnopqrstuv"
IH=$(printf 'inv:%s' "$INV" | sha256sum | cut -d' ' -f1); RH=$(printf 'rv:%s' "$REV" | sha256sum | cut -d' ' -f1)
STATE=$(mktemp -d)
# Open-Meteo stand-in (weather and towns), so the tests never leave the machine.
node tests/mock-weather.mjs 8798 > "$STATE/mock.log" 2>&1 &
MOCK=$!
# A push service and price file stand-in, for price-drop alerts.
node tests/mock-push.mjs 8797 > "$STATE/push.log" 2>&1 &
PUSHMOCK=$!
setsid npx wrangler dev --port 8799 --local-upstream localhost:8799 --persist-to "$STATE" --var "INVITE_HASHES:$IH" --var "OWNER_INVITE_HASH:$IH" --var "REVIEW_HASHES:$RH" \
  --var "WEATHER_API:http://127.0.0.1:8798" --var "GEOCODE_API:http://127.0.0.1:8798" \
  --var "PUSH_TEST_ORIGIN:http://127.0.0.1:8797" --var "PRICES_API:http://127.0.0.1:8797/prices.json" > "$STATE/dev.log" 2>&1 &
PID=$!
trap 'kill -- -$PID 2>/dev/null; kill $MOCK $PUSHMOCK 2>/dev/null; sleep 1; rm -rf "$STATE"' EXIT
for i in $(seq 1 60); do curl -s -o /dev/null http://localhost:8799/api/health && break; sleep 1; done
TEST_INVITE="$INV" TEST_REVIEW="$REV" PUSH_MOCK="http://127.0.0.1:8797" node tests/api.test.mjs http://localhost:8799 || { tail -40 "$STATE/dev.log"; exit 1; }
