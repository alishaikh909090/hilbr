// What the load tests (board_load.mjs, launchpad_load.mjs) share: people with wallets of their own, and handing in much at once. Only against a network of one's own.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { keysFromSeed, buildTx, hex } from '../wallet-src/core.mjs';
const A = process.env.API || 'http://127.0.0.1:8590', NODE = process.env.NODE || '127.0.0.1:9590', D = process.env.DIR, B = process.env.B, N = +(process.env.USERS || 200);
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(A)) throw new Error('only for a network on this computer');
const api = async (p, body) => { const r = await fetch(A + '/api/' + p, body && { method: 'POST', body: JSON.stringify(body) }); const v = await r.json().catch(() => ({})); if (!r.ok) throw new Error(v.error || r.status); return v; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), cli = (...a) => execFileSync(B, [a[0], '--dir', D, '--node', NODE, ...a.slice(1)], { encoding: 'utf8' });
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }, num = (b, at) => Number(b.readBigUInt64LE(at));
const le = new TextEncoder(), st = await api('status'), COIN = st.coin, chainId = st.chain_id;
const bal = async (a) => (await api('account/' + a)).balance;
/** One question for each, 30 at a time: a node takes only so many connections. */
const each = async (l, f) => { const r = []; for (let i = 0; i < l.length; i += 30) r.push(...await Promise.all(l.slice(i, i + 30).map(f))); return r; };
const pct = (l, p) => l.length ? l.slice().sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))] : null;

/** Hands transactions in over 16 connections as fast as the node takes them, those of one person one after the other; one that is refused for want of room is handed in again. */
async function push(txs) {
  const groups = new Map(); for (const t of txs) groups.set(t.by, [...(groups.get(t.by) || []), t]);
  const people = [...groups.values()]; let at = 0, again = 0; const lost = {};
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (at < people.length) for (const t of people[at++]) {
      for (let k = 0; ; k++) {
        try { await api('tx', { tx: t.hex }); break; } catch (e) {
          if (/already|duplicate/.test(e.message)) break;
          if (k < 200 && /full|busy|too many|room|fetch failed/i.test(e.message)) { again++; await wait(100); continue; }
          lost[e.message] = (lost[e.message] || 0) + 1; break;
        }
      }
    }
  }));
  return { again, lost };
}
/** Until nothing waits any more: seconds, and the blocks since `h`. */
async function emptied(h, t0) {
  let quiet = 0;
  for (;;) { const s = await api('status'); if (!s.mempool) { if (++quiet > 1) break; } else quiet = 0; if (Date.now() - t0 > 600e3) throw new Error('still waiting after ten minutes'); await wait(150); }
  const top = (await api('status')).height, l = []; for (let i = h + 1; i <= top; i++) l.push(await api('block/' + i));
  const used = l.filter((b) => b.txs); return { blocks: used.length, most: Math.max(...used.map((b) => b.txs)), secs: (used.at(-1).time - used[0].time) / 1000 + (used.length > 1 ? (used.at(-1).time - used[0].time) / 1000 / (used.length - 1) : 1), gap: Math.max(...used.slice(1).map((b, i) => b.time - used[i].time), 0) / 1000 };
}
const user = () => { const seed = new Uint8Array(randomBytes(32)); return { seed, address: keysFromSeed(seed).address, nonce: 0, spent: 0 }; };
const sign = (u, kind, fee) => { const t = buildTx(u.seed, kind, { fee, nonce: u.nonce, chainId, includePk: !u.known }); u.nonce++; u.spent += fee; t.by = u.address; return t; };
export { A, NODE, D, B, N, api, wait, cli, u64, num, le, st, COIN, chainId, bal, each, pct, push, emptied, user, sign, readFileSync, hex };
