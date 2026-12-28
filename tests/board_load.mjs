// Many people on the board at once: how much of it the chain carries, how long one waits, and whether every coin is where it belongs.
//   API=http://127.0.0.1:8590 DIR=<network folder> B=<qchain> USERS=200 node tests/board_load.mjs
// Only against a network of one's own. Needs `npm install` in wallet-src. Prints JSON at the end; code 1 if a sum is wrong.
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
cli('deploy', '--from', 'alice', '--wasm', 'apps/board/board.wasm', '--name', 'loadboard');
const board = readFileSync(D + '/contracts/loadboard', 'utf8').trim(), out = { users: N };
const view = async (m, i = Buffer.alloc(0)) => { const r = await api('view', { contract: board, method: m, input: hex(i) }); if (!r.ok) throw new Error(r.error); return Buffer.from(r.return, 'hex'); };
const bal = async (a) => (await api('account/' + a)).balance;
let bad = 0; const check = (ok, what) => { console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) bad++; };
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
const call = (method, input, amount, gas) => ({ type: 'call', contract: board, method, input: new Uint8Array(input), amount, gas });

console.log(`${N} new people, each with a wallet of their own`);
/** The chain knows a key once a transaction with it is in a block; until then every one has to bring it. */
const settled = () => { for (const u of [rich, ...all]) if (u.nonce) u.known = true; };
const rich = user(), all = Array.from({ length: N }, user); cli('send', '--from', 'alice', '--to', rich.address, '--amount', String(N * 60 + 100));
{ const h = (await api('status')).height, t0 = Date.now(), txs = all.map((u) => sign(rich, { type: 'transfer', to: u.address, amount: 50 * COIN }, 100000));
  const r = await push(txs); await emptied(h, t0); settled(); const b = await each(all, (u) => bal(u.address)); check(!Object.keys(r.lost).length && b.every((x) => x === 50 * COIN), 'each has 50 coins'); if (Object.keys(r.lost).length) console.log(r.lost); }

// what one post costs, as a wallet finds it out
const words = (i, k) => le.encode(`Post ${k} of person ${i}: ` + 'the same board for everybody. '.repeat(1 + (i + k) % 5));
const gasOf = async (u, m, input, amount) => { const r = await api('try', { contract: board, method: m, input: hex(new Uint8Array(input)), amount, caller: u.address }); if (!r.ok) throw new Error(r.error); return { gas: Math.ceil((r.gas_used * 1.25 + 20000) / 10000) * 10000, used: r.gas_used, deposit: r.deposit }; };
const g = await gasOf(all[0], 'post', words(4, 4), 0), PRICE = st.gas_per_unit, fee = (gas) => Math.max(st.min_fee, Math.ceil(gas / PRICE)); out.post = { gas: g.used, fee_coins: fee(g.gas) / COIN, deposit_coins: g.deposit / COIN };

async function rush(name, make) {
  const t = Date.now(), txs = make(), signing = (Date.now() - t) / txs.length, h = (await api('status')).height, t0 = Date.now(), r = await push(txs), inn = (Date.now() - t0) / 1000, e = await emptied(h, t0); settled();
  out[name] = { calls: txs.length, handed_in_s: +inn.toFixed(1), final_s: +((Date.now() - t0) / 1000).toFixed(1), blocks: e.blocks, most_in_a_block: e.most, longest_gap_s: e.gap, per_second: +(txs.length / e.secs).toFixed(1), asked_again: r.again, sign_ms: +signing.toFixed(1) };
  console.log(`  ${txs.length} calls: ${out[name].per_second} a second in ${e.blocks} blocks (at most ${e.most} in one, longest gap ${e.gap} s), all final after ${out[name].final_s} s`);
  check(!Object.keys(r.lost).length, 'none was refused' + (Object.keys(r.lost).length ? ': ' + JSON.stringify(r.lost) : '')); return txs;
}
console.log('all write at the same moment, three posts each');
await rush('posts', () => [0, 1, 2].flatMap((k) => all.map((u, i) => sign(u, call('post', words(i, k), 0, g.gas), fee(g.gas)))));
async function read() { const posts = []; let before = 2n ** 62n; for (;;) { const b = await view('page', Buffer.concat([u64(before), u64(20)])); let at = 8; while (at < b.length) { const len = num(b, at + 8); posts.push({ n: num(b, at), by: b.subarray(at + 16, at + 48).toString('hex'), tips: num(b, at + 56), times: num(b, at + 64), text: b.subarray(at + 72, at + 16 + len).toString() }); at += 16 + len; } before = BigInt(num(b, 0)); if (before <= 1n) return posts; } }
let posts = await read(); const by = new Map(all.map((u, i) => [u.address, i]));
check(num(await view('count'), 0) === 3 * N && posts.length === 3 * N && new Set(posts.map((p) => p.n)).size === 3 * N, `${3 * N} posts are there, each with a number of its own`);
{ const want = new Set(all.flatMap((u, i) => [0, 1, 2].map((k) => u.address + new TextDecoder().decode(words(i, k))))); check(posts.every((p) => want.delete(p.by + p.text)) && !want.size, 'every one with its own words and writer'); }

console.log('all tip at the same moment, three tips each; every second one goes to the same post');
const hot = posts.at(-1), T = [1, 2, 3].map((c) => c * COIN / 10), tg = (await gasOf(all.find((u) => u.address !== hot.by), 'tip', u64(hot.n), T[0])).gas, before = new Map(await each(all, async (u) => [u.address, await bal(u.address)])), got = new Map(), gave = new Map(), per = new Map(), spent0 = new Map(all.map((u) => [u.address, u.spent]));
await rush('tips', () => [0, 1, 2].flatMap((k) => all.map((u, i) => {
  let p = (i + k) % 2 ? posts[(i * 7 + k * 13) % posts.length] : hot; while (p.by === u.address) p = posts[(p.n + 5) % posts.length];
  got.set(p.by, (got.get(p.by) || 0) + T[k]); gave.set(u.address, (gave.get(u.address) || 0) + T[k]); per.set(p.n, (per.get(p.n) || 0) + T[k]); return sign(u, call('tip', u64(p.n), T[k], tg), fee(tg));
})));
posts = await read(); check(posts.every((p) => p.tips === (per.get(p.n) || 0)), `the tips written on all ${posts.length} posts are those that were given (${posts.find((p) => p.n === hot.n).times} on one post)`);
{ let wrong = 0; for (const u of all) { const want = before.get(u.address) + (got.get(u.address) || 0) - (gave.get(u.address) || 0) - (u.spent - spent0.get(u.address)); if (await bal(u.address) !== want) wrong++; } check(!wrong, `the coins of all ${N} people are right to the last millionth`); check(await bal(board) === 0, 'the board kept nothing'); }

// not all at once: a steady stream, as an app in use has it, and how long each waits until everybody can read it
for (const rate of (process.env.RATES || '2,10,30').split(',').map(Number)) {
  const secs = +(process.env.SECS || 25), k = rate * secs, some = Array.from({ length: k }, (_, i) => { const u = all[i % N]; return { t: sign(u, call('post', le.encode(`steady ${rate} ${i}`), 0, g.gas), fee(g.gas)) }; });
  const open = new Map(), took = []; let stop = false, reads = 0, slow = [];
  const watch = (async () => { while (!stop || open.size) { for (const [id, t] of [...open]) { try { const r = await api('receipt/' + id); if (r) { took.push(Date.now() - t); open.delete(id); if (!r.ok) bad++; } } catch {} } await wait(40); if (Date.now() - t0 > (secs + 90) * 1000) break; } })();
  const readers = Array.from({ length: 10 }, async () => { while (!stop) { const t = Date.now(); await view('page', Buffer.concat([u64(2n ** 62n), u64(20)])).catch(() => bad++); slow.push(Date.now() - t); reads++; await wait(200); } });
  const t0 = Date.now(), jobs = [];
  for (let i = 0; i < k; i++) { const at = t0 + i * 1000 / rate; if (at > Date.now()) await wait(at - Date.now()); const x = some[i].t; open.set(x.id, Date.now()); jobs.push(api('tx', { tx: x.hex }).catch((e) => { open.delete(x.id); bad++; console.log('  refused:', e.message); })); }
  stop = true; await Promise.all([...jobs, watch, ...readers]);
  out['steady_' + rate] = { a_second: rate, final: took.length, of: k, median_ms: pct(took, .5), p95_ms: pct(took, .95), longest_ms: Math.max(...took), page_read_median_ms: pct(slow, .5), page_read_p95_ms: pct(slow, .95) };
  console.log(`steady, ${rate} posts a second for ${secs} s with 10 readers: median ${pct(took, .5)} ms to final, 95% within ${pct(took, .95)} ms, longest ${Math.max(...took)} ms; a page of posts read in ${pct(slow, .5)} ms`); check(took.length === k, `all ${k} are final`);
}
// nobody was taken for an attacker for passing on what the people sent
{ const cut = [0, 1, 2, 3].map((i) => { try { return readFileSync(`${D}/log${i}.txt`, 'utf8').split('\n').filter((l) => /RATE LIMIT/.test(l)).length; } catch { return 0; } }); check(cut.every((n) => !n), `no node cut another one off (${cut})`); }
console.log(JSON.stringify(out)); console.log(bad ? 'BOARD LOAD: FAILED' : 'BOARD LOAD: ALL PASS'); process.exit(bad ? 1 : 0);
