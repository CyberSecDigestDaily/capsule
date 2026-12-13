/* Today's weather, for outfits that suit it. Approximate places only: the rough location of the connection (Cloudflare's
   own lookup, no third party) or a town the person picked, rounded to a tenth of a degree (about 10 km). The forecast
   comes from Open-Meteo (free, no key, no account) and is cached for an hour per place. Nothing is stored. */

import {HttpError} from "./util.js";
import {json} from "./http.js";
import {limitIP} from "./db.js";

const tenth = v => Math.round(Number(v) * 10) / 10;
const num = v => (typeof v === "number" && isFinite(v) ? Math.round(v * 10) / 10 : null);
const forecastBase = env => String(env.WEATHER_API || "https://api.open-meteo.com").replace(/\/+$/, "");
const geocodeBase = env => String(env.GEOCODE_API || "https://geocoding-api.open-meteo.com").replace(/\/+$/, "");
const DAILY = "weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max";

/* Open-Meteo's answer, cut down to what an outfit needs, for today and tomorrow. rainFrom: the first hour between 7am and
   9pm with a 50%+ chance of rain ("rain from 2pm"). */
export function compactForecast(j) {
  const d = (j && j.daily) || {}, h = (j && j.hourly) || {};
  const at = (a, i) => (Array.isArray(a) ? a[i] : undefined);
  const days = (Array.isArray(d.time) ? d.time : []).slice(0, 2).map((date, i) => {
    let rainFrom = null;
    (Array.isArray(h.time) ? h.time : []).forEach((t, k) => {
      const hour = Number(String(t).slice(11, 13));
      if (rainFrom === null && String(t).startsWith(date) && hour >= 7 && hour <= 21 && Number(at(h.precipitation_probability, k)) >= 50) rainFrom = hour;
    });
    return {d: String(date).slice(0, 10), code: num(at(d.weather_code, i)), tmax: num(at(d.temperature_2m_max, i)), tmin: num(at(d.temperature_2m_min, i)),
      feel: num(at(d.apparent_temperature_min, i)), mm: num(at(d.precipitation_sum, i)), pop: num(at(d.precipitation_probability_max, i)),
      wind: num(at(d.wind_speed_10m_max, i)), rainFrom};
  }).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.d));
  return {tz: String((j && j.timezone) || "").slice(0, 40), days};
}

async function cached(ctx, key, fetcher) {
  const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
  const req = new Request("https://cache.capsule.invalid/" + key);
  if (cache) {
    const hit = await cache.match(req).catch(() => null);
    if (hit) { try { return await hit.json(); } catch (e) { /* refetch */ } }
  }
  const data = await fetcher();
  if (cache && data) ctx.waitUntil(cache.put(req, new Response(JSON.stringify(data), {headers: {"Content-Type": "application/json", "Cache-Control": "public, max-age=3600"}})).catch(() => {}));
  return data;
}

/* The delivery region of a connection, for delivery estimates: Northern Ireland, the rest of the UK, Ireland, or the
   country code. Cloudflare's own lookup; nothing stored. */
export function regionOf(cf) {
  const c = String((cf && cf.country) || "").toUpperCase();
  if (c === "GB") return String(cf.regionCode || "").toUpperCase() === "NIR" || /^BT/i.test(String(cf.postalCode || "")) ? "ni" : "gb";
  if (c === "IE") return "ie";
  return c ? c.toLowerCase() : null;
}

/* GET /api/weather?lat=54.7&lon=-5.7 (a place the person picked) or with no place: the connection's rough location.
   Also says which delivery region the connection is in (ship). */
export async function getWeather(env, request, ctx, url) {
  await limitIP(env, request, "weather", 120, 3600);
  const qs = url.searchParams;
  let lat, lon, place = "", from = "picked";
  if (qs.has("lat") && qs.has("lon")) {
    lat = Number(qs.get("lat")); lon = Number(qs.get("lon"));
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "bad_place", "That place isn't on the map.");
  } else {
    const cf = request.cf || {};
    lat = Number(cf.latitude); lon = Number(cf.longitude);
    if (!cf.latitude || !cf.longitude || !isFinite(lat) || !isFinite(lon)) return json({none: true, ship: regionOf(cf)}, 200, {"Cache-Control": "private, max-age=600"});
    place = String(cf.city || cf.region || "").slice(0, 60);
    from = "connection";
  }
  lat = tenth(lat); lon = tenth(lon);
  const data = await cached(ctx, `wx/v1/${lat},${lon}`, async () => {
    let r = null;
    try {
      r = await fetch(`${forecastBase(env)}/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=2&daily=${DAILY}&hourly=precipitation_probability`);
    } catch (e) { r = null; }
    if (!r || !r.ok) return null;
    try { return compactForecast(await r.json()); } catch (e) { return null; }
  });
  if (!data || !data.days.length) throw new HttpError(502, "weather_unavailable", "The forecast isn't available right now.");
  return json(Object.assign({lat, lon, place, from, ship: regionOf(request.cf)}, data), 200, {"Cache-Control": "private, max-age=900"});
}

/* GET /api/place?q=Bangor: towns to pick from, for the weather. Only the name typed goes to Open-Meteo's geocoder. */
export async function getPlace(env, request, ctx, url) {
  await limitIP(env, request, "place", 60, 3600);
  const q = String(url.searchParams.get("q") || "").trim();
  if (!/^[\p{L}][\p{L}\p{M} .,'’-]{1,58}$/u.test(q)) throw new HttpError(400, "bad_query", "Type a town or city.");
  const data = await cached(ctx, `geo/v1/${encodeURIComponent(q.toLowerCase())}`, async () => {
    let r = null;
    try { r = await fetch(`${geocodeBase(env)}/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`); } catch (e) { r = null; }
    if (!r || !r.ok) return null;
    const j = await r.json().catch(() => null);
    return {places: ((j && j.results) || []).filter(p => isFinite(p.latitude) && isFinite(p.longitude)).slice(0, 6).map(p => ({
      name: String(p.name || "").slice(0, 60), area: String(p.admin1 || "").slice(0, 60), country: String(p.country || "").slice(0, 60),
      lat: tenth(p.latitude), lon: tenth(p.longitude)}))};
  });
  if (!data) throw new HttpError(502, "place_unavailable", "Town search isn't available right now.");
  return json(data, 200, {"Cache-Control": "private, max-age=3600"});
}
