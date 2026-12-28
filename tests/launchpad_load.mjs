// A launch that everybody wants: many people buy the same new token at the same moment, then buy and sell at once, then all sell everything.
//   API=http://127.0.0.1:8590 DIR=<network folder> B=<qchain> USERS=1000 node tests/launchpad_load.mjs          (a chain of protocol 6)
// Every trade is worked out a second time here, in the order the blocks have, and compared with what the chain paid. Code 1 if one is wrong.
import { D, N, api, wait, cli, u64, num, st, COIN, bal, each, push, emptied, user, sign, readFileSync, hex } from './load_lib.mjs';
let bad = 0; const check = (ok, what) => { console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) bad++; };
const ALL = 10n ** 15n, V = 30000n * 10n ** 6n, W = 'contracts/build/', out = { users: N };
cli('deploy', '--from', 'alice', '--wasm', W + 'launchpad.wasm', '--name', 'loadpad'); const pad = readFileSync(D + '/contracts/loadpad', 'utf8').trim(), title = Buffer.from('RUSH Rush Hour');
const made = cli('deploy', '--from', 'alice', '--wasm', W + 'launch.wasm', '--arg', 'hex:' + pad + hex(u64(title.length)) + hex(u64(0)) + hex(title), '--name', 'rush'); if (!made.includes('SUCCEEDED')) throw new Error(made);
const token = readFileSync(D + '/contracts/rush', 'utf8').trim(), born = Date.now();
const view = async (m, i = Buffer.alloc(0)) => { const r = await api('view', { contract: token, method: m, input: hex(i) }); if (!r.ok) throw new Error(r.error); return Buffer.from(r.return, 'hex'); };
const market = async () => { const b = await view('card'), n = (i) => b.readBigUInt64LE(32 + 8 * i); return { coins: n(0), owed: n(1), trades: n(3), volume: n(4), left: n(6) }; }, has = async (a) => (await view('balance_of', Buffer.from(a, 'hex'))).readBigUInt64LE(0);
const call = (method, input, amount, gas) => ({ type: 'call', contract: token, method, input: new Uint8Array(input), amount, gas }), fee = (gas) => Math.max(st.min_fee, Math.ceil(gas / st.gas_per_unit));

console.log(`${N} new people, each with a wallet of their own`);
const rich = user(), all = Array.from({ length: N }, user), settled = () => { for (const u of [rich, ...all]) if (u.nonce) u.known = true; };
cli('send', '--from', 'alice', '--to', rich.address, '--amount', String(N * 210 + 100));
{ const h = (await api('status')).height, t0 = Date.now(), r = await push(all.map((u) => sign(rich, { type: 'transfer', to: u.address, amount: 200 * COIN }, 100000))); await emptied(h, t0); settled(); const b = await each(all, (u) => bal(u.address)); check(!Object.keys(r.lost).length && b.every((x) => x === 200 * COIN), 'each has 200 coins'); }
await wait(Math.max(0, 61000 - (Date.now() - born))); // the first minute is tested elsewhere: with it the sums would depend on the second

/** The chain's own rule again, with other words: coins times tokens never gets smaller. */
const M = { coins: 0n, left: ALL, owed: 0n, trades: 0n, volume: 0n }, own = new Map(all.map((u) => [u.address, 0n])), up = (a, b) => (a + b - 1n) / b;
function trade(who, side, n) {
  const c = V + M.coins, k = c * M.left; let give;
  if (side) { const paid = c - up(k, M.left + n), f = up(paid, 100n); give = paid - f; M.coins -= give + f / 2n; M.left += n; M.owed += f / 2n; M.volume += give; own.set(who, own.get(who) - n); } else { const f = up(n, 100n), stay = up(k, c + n - f); give = M.left - stay; M.left = stay; M.coins += n - f / 2n; M.owed += f / 2n; M.volume += n; own.set(who, own.get(who) + give); }
  M.trades++; return give;
}
async function rush(name, make) {
  const txs = await make(), h = (await api('status')).height, t0 = Date.now(), r = await push(txs), e = await emptied(h, t0); settled(); const secs = (Date.now() - t0) / 1000;
  out[name] = { calls: txs.length, final_s: +secs.toFixed(1), blocks: e.blocks, most_in_a_block: e.most, longest_gap_s: e.gap, per_second: +(txs.length / e.secs).toFixed(1) };
  console.log(`  ${txs.length} trades: ${out[name].per_second} a second in ${e.blocks} blocks (at most ${e.most} in one, longest gap ${e.gap} s), all final after ${secs.toFixed(1)} s`); check(!Object.keys(r.lost).length, 'none was turned away' + (Object.keys(r.lost).length ? ': ' + JSON.stringify(r.lost) : ''));
  // each one again, in the order of the blocks
  const mine = new Set(txs.map((t) => t.id)), top = (await api('status')).height; let done = 0, wrong = 0, no = 0;
  for (let i = h + 1; i <= top; i++) { const b = await api('block/' + i), l = b.transactions.filter((t) => mine.has(t.id)), rs = await each(l, (t) => api('receipt/' + t.id)); l.forEach((t, j) => { const x = rs[j]; if (!x.ok) { no++; return; } const side = +(t.kind.method === 'sell'), n = side ? Buffer.from(t.kind.input, 'hex').readBigUInt64LE(0) : BigInt(t.kind.amount); if (trade(t.from, side, n) !== Buffer.from(x.return, 'hex').readBigUInt64LE(0)) wrong++; done++; }); }
  check(done === txs.length && !wrong && !no, `all ${done} trades gave exactly what they should, one after the other (${wrong} wrong, ${no} failed)`);
  const m = await market(); check(['coins', 'left', 'owed', 'trades', 'volume'].every((k) => m[k] === M[k]), 'the market has what the sums say'); check(BigInt(await bal(token)) === m.coins + m.owed, 'and the contract holds exactly these coins');
  const o = await each(all, (u) => has(u.address)); check(o.every((x, i) => x === own.get(all[i].address)) && o.reduce((a, b) => a + b, 0n) + m.left === ALL, `the tokens of all ${N} people are right, and all together there are still 1,000,000,000`);
}
const input = (...n) => Buffer.concat(n.map(u64)), FOREVER = 2n ** 60n;
const gasOf = async (u, m, i, amount) => { const r = await api('try', { contract: token, method: m, input: hex(i), amount, caller: u.address }); if (!r.ok) throw new Error(r.error); return Math.ceil((r.gas_used * 1.25 + 20000) / 10000) * 10000; };
const spend = (i, k) => COIN * (5 + (i * 7 + k * 3) % 30) + i, price = async () => { const m = await market(); return Number((V + m.coins) * ALL / m.left) / 1e6; };

console.log('all buy at the same moment'); const bg = await gasOf(all[0], 'buy', input(0, FOREVER), 5 * COIN); out.buy_fee = fee(bg) / COIN;
await rush('all buy', () => all.map((u, i) => sign(u, call('buy', input(0, FOREVER), spend(i, 0), bg), fee(bg)))); console.log(`  all of it is worth ${Math.round(await price()).toLocaleString('en-US')} coins now, 30,000 at the start`);
console.log('half buy more, half sell a part, all mixed'); const sg = await gasOf(all[0], 'sell', input(own.get(all[0].address) / 3n, 0, FOREVER), 0);
await rush('mixed', () => [0, 1].flatMap((k) => all.map((u, i) => (i + k) % 2 ? sign(u, call('buy', input(0, FOREVER), spend(i, k), bg), fee(bg)) : sign(u, call('sell', input(own.get(u.address) / 3n, 0, FOREVER), 0, sg), fee(sg)))));
console.log('everybody wants out at the same moment');
await rush('all sell', () => all.map((u) => sign(u, call('sell', input(own.get(u.address), 0, FOREVER), 0, sg), fee(sg)))); { const m = await market(); check(m.left === ALL && m.coins > 0n, `the market paid everybody, and ${(Number(m.coins) / 1e6).toFixed(1)} coins of fees are left in it`); }
const cut = [0, 1, 2, 3].map((i) => { try { return readFileSync(`${D}/log${i}.txt`, 'utf8').split('\n').filter((l) => /RATE LIMIT/.test(l)).length; } catch { return 0; } }); check(cut.every((n) => !n), `no node cut another one off (${cut})`);
console.log(JSON.stringify(out)); console.log(bad ? 'LAUNCHPAD LOAD: FAILED' : 'LAUNCHPAD LOAD: ALL PASS'); process.exit(bad ? 1 : 0);
