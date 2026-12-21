// Stride Clinic push sender (Cloudflare Worker, free plan).
// GET  /key   → the public key phones use to subscribe
// POST /send  → {token, to:[staffId], title, body, url}; the token is the sender's Firebase login.
//               Subscriptions are read from Firestore (push/{staffId}) WITH the sender's own login,
//               so only signed-in staff the security rules allow can make the worker send anything.
// POST /reg   → {token, to:[staffId]}: a signed-in staff phone copies the owner's and the desk's phones into the worker
//               (KV "bk"), so a booking from the website can reach them even when nobody has the app open.
// POST /book  → {name, kind, date, hour, phone, alt}: sent by the website right after a booking request is saved;
//               the worker builds the text itself and sends it only to the phones saved by /reg (rate-limited).
// The signing key pair is made by the worker itself the first time and kept in its KV store; it never leaves Cloudflare.
const PROJECT = "stride-clinic";
const CONTACT = "https://strideclinic.github.io/Stride-clinic-app/";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const enc = new TextEncoder();
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o };
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "content-type": "application/json" } });

async function vapid(env) {
  let v = await env.KV.get("vapid", "json");
  if (!v) {
    const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    v = { pub: b64u(await crypto.subtle.exportKey("raw", k.publicKey)), jwk: await crypto.subtle.exportKey("jwk", k.privateKey) };
    await env.KV.put("vapid", JSON.stringify(v));
  }
  return v;
}
async function hmac(key, data) { const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return new Uint8Array(await crypto.subtle.sign("HMAC", k, data)) }
export async function encrypt(sub, payload) { // RFC 8291, aes128gcm
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hmac(await hmac(auth, secret), cat(enc.encode("WebPush: info\0"), ua, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(enc.encode(payload), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([65]), asPub, ct);
}
export async function vapidAuth(v, endpoint) {
  const aud = new URL(endpoint).origin;
  const h = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" }))), p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT })));
  const k = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, enc.encode(h + "." + p));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${v.pub}`;
}
async function subsOf(sid, token) {
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/push/${encodeURIComponent(sid)}`, { headers: { Authorization: "Bearer " + token } });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error("firestore " + r.status);
  const f = (await r.json()).fields?.subs?.mapValue?.fields || {};
  return Object.entries(f).map(([k, v]) => { try { return [k, JSON.parse(v.stringValue)] } catch (e) { return null } }).filter(Boolean);
}
const DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
function dayShort(ds) { const [y, m, d] = ds.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d)); return `${DAYS[t.getUTCDay()]} ${d}/${m}` }
async function sendTo(env, v, list, payload) {
  let sent = 0; const gone = [], errs = [];
  for (const [sid, k, s] of list) {
    try {
      const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidAuth(v, s.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" }, body: await encrypt(s, payload) });
      if (r.status === 404 || r.status === 410) gone.push(sid + ":" + k); else if (r.ok) sent++; else errs.push(sid + ":" + r.status);
    } catch (e) { errs.push(sid + ":" + e.message) }
  }
  return { sent, gone, errs };
}
async function reg(env, d) {
  const to = [...new Set((d.to || []).map(String))].slice(0, 5);
  if (!d.token || !to.length) return json({ error: "missing" }, 400);
  const out = {};
  for (const sid of to) { try { out[sid] = Object.fromEntries(await subsOf(sid, d.token)) } catch (e) { return json({ error: e.message }, 403) } }
  const s = JSON.stringify(out), old = await env.KV.get("bk");
  if (s !== old) await env.KV.put("bk", s);
  return json({ ok: true, saved: Object.values(out).reduce((n, x) => n + Object.keys(x).length, 0) });
}
async function book(env, d) {
  const phone = String(d.phone || ""), date = String(d.date || ""), hour = Number(d.hour), kind = d.kind === "old" ? "old" : "new";
  if (!/^01\d{9}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(hour >= 0 && hour <= 23)) return json({ error: "bad" }, 400);
  if (await env.KV.get("rl:" + phone)) return json({ ok: true, dup: true });
  const hb = "rlh:" + Math.floor(Date.now() / 3600e3), n = Number(await env.KV.get(hb) || 0);
  if (n >= 30) return json({ error: "busy" }, 429);
  await env.KV.put(hb, String(n + 1), { expirationTtl: 7200 });
  await env.KV.put("rl:" + phone, "1", { expirationTtl: 600 });
  const name = String(d.name || "").replace(/https?:\S+|www\.\S+/gi, "").replace(/[<>]/g, "").trim().slice(0, 40) || "—";
  let alt = "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(d.altDate || "")) && Number(d.altHour) >= 0) alt = ` · أو ${dayShort(d.altDate)} ${Number(d.altHour)}:00`;
  const body = `${kind === "old" ? "متابع" : name} · ${kind === "new" ? "كشف جديد" : "متابع"} · ${dayShort(date)} ${hour}:00${alt} · ${phone}`;
  const saved = JSON.parse(await env.KV.get("bk") || "{}"), list = [];
  for (const [sid, subs] of Object.entries(saved)) for (const [k, s] of Object.entries(subs)) list.push([sid, k, s]);
  const v = await vapid(env);
  const res = await sendTo(env, v, list, JSON.stringify({ title: "طلب حجز من الموقع", body, url: "#tab=appts", tag: "bk-" + phone }));
  console.log(JSON.stringify({ book: phone, ...res }));
  return json({ ok: true, sent: res.sent });
}
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (u.pathname === "/key") return new Response((await vapid(env)).pub, { headers: { ...CORS, "content-type": "text/plain" } });
    if (req.method !== "POST" || !["/send", "/reg", "/book"].includes(u.pathname)) return json({ ok: true, app: "stride-push" });
    let d; try { d = JSON.parse(await req.text()) } catch (e) { return json({ error: "bad json" }, 400) }
    if (u.pathname === "/reg") return reg(env, d);
    if (u.pathname === "/book") return book(env, d);
    const to = [...new Set((d.to || []).map(String))].slice(0, 30);
    if (!d.token || !to.length) return json({ error: "missing" }, 400);
    const v = await vapid(env);
    const payload = JSON.stringify({ title: String(d.title || "Stride").slice(0, 80), body: String(d.body || "").slice(0, 240), url: String(d.url || "").slice(0, 200), tag: String(d.tag || "").slice(0, 80), quiet: d.quiet ? 1 : 0 });
    let sent = 0; const gone = [], errs = [];
    for (const sid of to) {
      let subs; try { subs = await subsOf(sid, d.token) } catch (e) { errs.push(sid + ":" + e.message); continue }
      for (const [k, s] of subs) {
        try {
          const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidAuth(v, s.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" }, body: await encrypt(s, payload) });
          if (r.status === 404 || r.status === 410) gone.push(sid + ":" + k); else if (r.ok) sent++; else errs.push(sid + ":" + r.status);
        } catch (e) { errs.push(sid + ":" + e.message) }
      }
    }
    console.log(JSON.stringify({ to, sent, gone, errs }));
    return json({ sent, gone, errs });
  }
};
