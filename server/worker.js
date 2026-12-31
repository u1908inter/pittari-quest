// うずまきドリル 見守りサーバー
// 学習の記録は端末の中で暗号化されてから届く。鍵はサーバーに送られないので、ここでは中身を読めない。
import { DurableObject } from "cloudflare:workers";

const ORIGINS = ["https://u1908inter.github.io"];
const KEEP = 180 * 864e5; // 最後に記録が届いてから180日で、家庭ごと自動で消す
const MAX_BODY = 400000, MAX_DOCS = 20;
const enc = new TextEncoder();
const sha = async t => [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)))].map(b => b.toString(16).padStart(2, "0")).join("");
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// ---------- お知らせ（Web Push）----------
// 文面は、お子さんの端末が「受け取るスマホの鍵」で暗号化してから届く。ここでは署名をつけて配達元へ渡すだけで、中身は読めない。
const PUSH = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;
const MAX_PUSH = 40; // 1家庭が1日に送れる回数
const b64u = u => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const ub64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function vapid(env, aud) { // 署名の鍵は最初に使うときに自動で作り、専用の場所に保存する
  const k = await env.FAMILY.get(env.FAMILY.idFromName("sys:vapid")).keys();
  if (!aud) return k.pub;
  const key = await crypto.subtle.importKey("jwk", k.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const t = b64u(enc.encode('{"typ":"JWT","alg":"ES256"}')) + "." + b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1e3) + 43200, sub: "https://u1908inter.github.io/pittari-quest/" })));
  return `vapid t=${t}.${b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(t)))}, k=${k.pub}`;
}
async function deliver(env, x) {
  let u; try { u = new URL(x.u); } catch { return 400; }
  if (u.protocol !== "https:" || u.port || !PUSH.test(u.hostname) || typeof x.b !== "string" || x.b.length > 5000 || !/^[\w-]+$/.test(x.b)) return 400;
  try {
    const r = await fetch(u, { method: "POST", redirect: "manual", body: ub64(x.b), headers: { Authorization: await vapid(env, u.origin), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "normal" } });
    return r.status;
  } catch { return 502; }
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "", ok = ORIGINS.includes(origin) || (env.DEV === "1" && /^http:\/\/localhost:\d+$/.test(origin));
    const cors = { "Access-Control-Allow-Origin": ok ? origin : ORIGINS[0], "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE", "Access-Control-Allow-Headers": "Authorization,X-Invite,X-From,Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin", "Cache-Control": "no-store" };
    const send = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (origin && !ok) return send(403, { e: "origin" });
    const path = new URL(req.url).pathname;
    if (path === "/v1/push-key" && req.method === "GET") return send(200, { k: await vapid(env) });
    const m = path.match(/^\/v1\/([0-9a-f]{32})(?:\/([0-9a-f]{32}|push))?$/);
    if (!m) return send(404, { e: "path" });
    const [, room, doc] = m, auth = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!/^[\w-]{40,60}$/.test(auth)) return send(401, { e: "auth" });
    const token = await sha(auth), fam = env.FAMILY.get(env.FAMILY.idFromName(room));
    if (doc === "push") {
      if (req.method !== "POST") return send(405, { e: "method" });
      const t = await req.text(); let l; try { l = JSON.parse(t).l; } catch { }
      if (t.length > 40000 || !Array.isArray(l) || !l.length || l.length > 5) return send(400, { e: "size" });
      const ng = await fam.allow(token); if (ng) return send(...ng);
      return send(200, { r: await Promise.all(l.map(x => deliver(env, x || {}))) });
    }
    if (req.method === "POST" && !doc && req.headers.get("X-From")) { // リンクの作り直し：いまの家庭の鍵を持っている人は、招待コードなしで引っこせる
      const [r0, a0 = ""] = req.headers.get("X-From").split(".");
      if (!/^[0-9a-f]{32}$/.test(r0) || !/^[\w-]{40,60}$/.test(a0) || r0 === room) return send(400, { e: "path" });
      const ng = await env.FAMILY.get(env.FAMILY.idFromName(r0)).check(await sha(a0)); if (ng) return send(...ng);
      return send(...await fam.create(token));
    }
    if (req.method === "POST" && !doc) { // 新しい家庭を作る：招待コードを知っている人だけ
      if (!env.INVITE || env.INVITE.length < 8) return send(403, { e: "closed" });
      if (!same(await sha(req.headers.get("X-Invite") ? decodeURIComponent(req.headers.get("X-Invite")) : ""), await sha(env.INVITE))) return send(403, { e: "invite" });
      return send(...await fam.create(token));
    }
    if (req.method === "GET" && !doc) return send(...await fam.read(token));
    if (req.method === "PUT" && doc) {
      if (+(req.headers.get("Content-Length") || 0) > MAX_BODY) return send(413, { e: "size" });
      const b = await req.text();
      if (b.length > MAX_BODY || !/^[\w+/=-]+$/.test(b)) return send(413, { e: "size" });
      return send(...await fam.put(token, doc, b));
    }
    if (req.method === "DELETE") return send(...await fam.del(token, doc));
    return send(405, { e: "method" });
  },
};

export class Family extends DurableObject {
  async check(token) { const t = await this.ctx.storage.get("t"); return !t ? [404, { e: "none" }] : same(t, token) ? null : [403, { e: "token" }]; }
  async keys() {
    let k = await this.ctx.storage.get("vapid");
    if (!k) {
      const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const n = { jwk: await crypto.subtle.exportKey("jwk", p.privateKey), pub: b64u(await crypto.subtle.exportKey("raw", p.publicKey)) };
      k = await this.ctx.storage.get("vapid"); // 同時に呼ばれたときは、先に保存されたほうを使う
      if (!k) { k = n; await this.ctx.storage.put("vapid", k); }
    }
    return k;
  }
  async allow(token) {
    const ng = await this.check(token); if (ng) return ng;
    const d = new Date().toISOString().slice(0, 10), p = (await this.ctx.storage.get("p")) || {}, n = p.d === d ? p.n : 0;
    if (n >= MAX_PUSH) return [429, { e: "many" }];
    await this.ctx.storage.put("p", { d, n: n + 1 });
    return null;
  }
  async create(token) {
    const t = await this.ctx.storage.get("t");
    if (t) return same(t, token) ? [200, {}] : [403, { e: "token" }];
    await this.ctx.storage.put("t", token); await this.ctx.storage.setAlarm(Date.now() + KEEP);
    return [201, {}];
  }
  async read(token) {
    const ng = await this.check(token); if (ng) return ng;
    const l = await this.ctx.storage.list({ prefix: "d:" });
    return [200, { docs: [...l].map(([k, v]) => ({ id: k.slice(2), at: v.at, b: v.b })) }];
  }
  async put(token, doc, b) {
    const ng = await this.check(token); if (ng) return ng;
    if (!(await this.ctx.storage.get("d:" + doc)) && (await this.ctx.storage.list({ prefix: "d:" })).size >= MAX_DOCS) return [409, { e: "full" }];
    const at = Date.now(); await this.ctx.storage.put("d:" + doc, { at, b }); await this.ctx.storage.setAlarm(at + KEEP);
    return [200, { at }];
  }
  async del(token, doc) {
    const ng = await this.check(token); if (ng) return ng;
    if (doc) await this.ctx.storage.delete("d:" + doc);
    else { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); }
    return [200, {}];
  }
  async alarm() { await this.ctx.storage.deleteAll(); }
}
