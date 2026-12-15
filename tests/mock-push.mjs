// A stand-in for a browser's push service and for the price file, for the local API tests (tests/run-api.sh).
// POST /push/<id>: keeps the message (410 for /push/gone, like a subscription the browser dropped).
// GET /log: the messages so far. PUT /prices.json then GET /prices.json: the price file the Worker reads.
import http from "node:http";
const port = Number(process.argv[2] || 8797);
const log = [];
let prices = null;
http.createServer((req, res) => {
  const chunks = [];
  req.on("data", c => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, "http://localhost");
    const send = (code, data, type = "application/json") => { res.writeHead(code, {"Content-Type": type}); res.end(typeof data === "string" ? data : JSON.stringify(data)); };
    if (req.method === "POST" && url.pathname.startsWith("/push/")) {
      if (url.pathname === "/push/gone") return send(410, {error: "gone"});
      log.push({path: url.pathname, body: body.toString("base64url"), headers: {authorization: req.headers.authorization, encoding: req.headers["content-encoding"],
        ttl: req.headers.ttl, topic: req.headers.topic, urgency: req.headers.urgency}});
      return send(201, "");
    }
    if (url.pathname === "/log") return send(200, log);
    if (url.pathname === "/prices.json" && req.method === "PUT") { prices = body.toString("utf8"); return send(200, {ok: true}); }
    if (url.pathname === "/prices.json") return prices ? send(200, prices) : send(404, {error: "none yet"});
    send(404, {error: "not found"});
  });
}).listen(port, "127.0.0.1");
