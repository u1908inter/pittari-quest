// ピッタリ・クエスト 見守りサーバー
// 学習の記録は端末の中で暗号化されてから届く。鍵はサーバーに送られないので、ここでは中身を読めない。
import { DurableObject } from "cloudflare:workers";

const ORIGINS = ["https://u1908inter.github.io"];
const KEEP = 180 * 864e5; // 最後に記録が届いてから180日で、家庭ごと自動で消す
const MAX_BODY = 400000, MAX_DOCS = 20;
const enc = new TextEncoder();
const sha = async t => [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)))].map(b => b.toString(16).padStart(2, "0")).join("");
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "", ok = ORIGINS.includes(origin) || (env.DEV === "1" && /^http:\/\/localhost:\d+$/.test(origin));
    const cors = { "Access-Control-Allow-Origin": ok ? origin : ORIGINS[0], "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE", "Access-Control-Allow-Headers": "Authorization,X-Invite,Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin", "Cache-Control": "no-store" };
    const send = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (origin && !ok) return send(403, { e: "origin" });
    const m = new URL(req.url).pathname.match(/^\/v1\/([0-9a-f]{32})(?:\/([0-9a-f]{32}))?$/);
    if (!m) return send(404, { e: "path" });
    const [, room, doc] = m, auth = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!/^[\w-]{40,60}$/.test(auth)) return send(401, { e: "auth" });
    const token = await sha(auth), fam = env.FAMILY.get(env.FAMILY.idFromName(room));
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
