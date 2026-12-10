#!/usr/bin/env node
/**
 * Local FAKE push service for testing the notification dispatcher (dependency-free: Node's crypto, http, https).
 *
 * Module:   tooling (repo root), development and tests only, never deployed
 * Serves:   FR-12, AT-05, AT-07 · slice 06a item 0 (the web-push proof) and the local end-to-end run in
 *           docs/manual-test-notifications.md
 *
 * Acts as a browser's push service. It owns a P-256 key pair and an auth secret (the "subscription"), checks every
 * request's Web Push headers (Content-Encoding aes128gcm, TTL, Topic, Urgency, body size), verifies the VAPID JWT
 * against the key in the Authorization header and decrypts the RFC 8291 body.
 *   GET  /_sub    the subscription keys {p256dh, auth} to save as a test subscription
 *   GET  /_log    what it saw for each push (checks, decrypted payload, the status it answered)
 *   POST /_reset  clear the log
 *   POST <path>   a push. The path picks the answer: /status/<code>/... always answers <code> (Retry-After: 1 on 429
 *                 and 503); /flaky503/<n>/... answers 503 for the first n tries of that path, then 201; else 201.
 * Usage: node scripts/fake-push-service.mjs <http-port> [<tls-key.pem> <tls-cert.pem>]  (HTTPS listens on port + 1)
 * Synthetic data only: it never talks to a real push service, and its keys live only in memory.
 */
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import fs from "node:fs";

const PORT = Number(process.argv[2] ?? 55390);
const TLS_PORT = PORT + 1;
const flaky = new Map();
const b64u = (b) => Buffer.from(b).toString("base64url");
const unb64u = (s) => Buffer.from(s, "base64url");

const ecdh = crypto.createECDH("prime256v1");
ecdh.generateKeys();
const uaPublic = ecdh.getPublicKey(); // 65 bytes uncompressed
const authSecret = crypto.randomBytes(16);
const log = [];

function verifyVapid(header, audienceExpected) {
  const m = /^vapid t=([^,\s]+),\s*k=([A-Za-z0-9_-]+)$/.exec(header ?? "");
  if (!m) return { ok: false, why: "no vapid header" };
  const [h, p, s] = m[1].split(".");
  const key = unb64u(m[2]);
  if (key.length !== 65 || key[0] !== 4) return { ok: false, why: "bad k" };
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(key.subarray(1, 33)), y: b64u(key.subarray(33)) }, format: "jwk" });
  const sigOk = crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, unb64u(s));
  const claims = JSON.parse(unb64u(p).toString());
  const header0 = JSON.parse(unb64u(h).toString());
  return { ok: sigOk && header0.alg === "ES256" && claims.aud === audienceExpected && claims.exp > Date.now() / 1000,
           sigOk, alg: header0.alg, aud: claims.aud, audOk: claims.aud === audienceExpected, sub: claims.sub, k: m[2] };
}

function decrypt(body) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const secret = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", secret, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  if (plain[end] !== 2) throw new Error("bad padding delimiter");
  return { rs, text: plain.subarray(0, end).toString("utf8") };
}

function handler(scheme, port) {
  return (req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      if (req.method === "GET" && req.url === "/_sub") { res.end(JSON.stringify({ p256dh: b64u(uaPublic), auth: b64u(authSecret) })); return; }
      if (req.method === "GET" && req.url === "/_log") { res.end(JSON.stringify(log)); return; }
      if (req.method === "POST" && req.url === "/_reset") { log.length = 0; flaky.clear(); res.end("{}"); return; }
      const audience = `${scheme}://${req.headers.host}`;
      const entry = { at: new Date().toISOString(), path: req.url, scheme,
        contentEncodingOk: req.headers["content-encoding"] === "aes128gcm",
        ttl: req.headers["ttl"], topic: req.headers["topic"], urgency: req.headers["urgency"],
        bodyBytes: body.length, bodyOk: body.length > 0 && body.length < 4096,
        vapid: verifyVapid(req.headers["authorization"], audience) };
      try { entry.payload = JSON.parse(decrypt(body).text); entry.decryptOk = true; } catch (e) { entry.decryptOk = false; entry.decryptError = String(e); }
      log.push(entry);
      const m = /^\/status\/(\d{3})/.exec(req.url ?? "");
      const f = /^\/flaky503\/(\d+)\//.exec(req.url ?? ""); // first n tries of that path answer 503, then 201
      const tries = (flaky.get(req.url) ?? 0) + 1; flaky.set(req.url, tries);
      const code = m ? Number(m[1]) : f && tries <= Number(f[1]) ? 503 : 201;
      entry.answered = code;
      if (code === 429 || code === 503) res.setHeader("Retry-After", "1");
      res.statusCode = code;
      res.end();
    });
  };
}

http.createServer(handler("http", PORT)).listen(PORT, "0.0.0.0", () => console.log(`fake push http on ${PORT}`));
if (process.argv[3] && process.argv[4]) {
  https.createServer({ key: fs.readFileSync(process.argv[3]), cert: fs.readFileSync(process.argv[4]) }, handler("https", TLS_PORT))
    .listen(TLS_PORT, "0.0.0.0", () => console.log(`fake push https on ${TLS_PORT}`));
}
