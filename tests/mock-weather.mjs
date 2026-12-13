// A stand-in for Open-Meteo's forecast and geocoding APIs, for the local test runs (tests/run-api.sh, tests/run-ui.sh).
// Today: 7° and rain from 2pm; tomorrow: 11° and dry. Any coordinates get the same forecast.
import http from "node:http";
const port = Number(process.argv[2] || 8798);
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const send = (code, body) => { res.writeHead(code, {"Content-Type": "application/json"}); res.end(JSON.stringify(body)); };
  if (url.pathname === "/v1/forecast") {
    const d0 = day(0), d1 = day(1), hours = [];
    const pop = [];
    for (const d of [d0, d1]) for (let h = 0; h < 24; h++) { hours.push(`${d}T${String(h).padStart(2, "0")}:00`); pop.push(d === d0 && h >= 14 ? 80 : 10); }
    return send(200, {timezone: "Europe/London", daily: {time: [d0, d1], weather_code: [61, 3], temperature_2m_max: [7.2, 11.4], temperature_2m_min: [2.9, 5.1],
      apparent_temperature_min: [0.4, 2.2], precipitation_sum: [6.1, 0], precipitation_probability_max: [85, 10], wind_speed_10m_max: [28, 12]},
      hourly: {time: hours, precipitation_probability: pop}});
  }
  if (url.pathname === "/v1/search") {
    const q = (url.searchParams.get("name") || "").toLowerCase();
    return send(200, q.startsWith("bangor") ? {results: [
      {name: "Bangor", admin1: "Northern Ireland", country: "United Kingdom", latitude: 54.65, longitude: -5.67},
      {name: "Bangor", admin1: "Wales", country: "United Kingdom", latitude: 53.23, longitude: -4.13}]} : {});
  }
  send(404, {error: "not found"});
}).listen(port, "127.0.0.1");
