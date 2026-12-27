const main = $('page');
const utc = (ms) => ms && ms > 1e12 ? new Date(ms).toUTCString().replace('GMT', 'UTC') : '';
const TYPES = {transfer: 'Payment', stake: 'Stake', unstake: 'Unstake', unjail: 'Unjail', delegate: 'Delegation', undelegate: 'End of delegation', set_commission: 'New commission',
  evidence: 'Proof of double signing', proposal_evidence: 'Proof of a double proposal', claim_rewards: 'Rewards claimed', deploy: 'New contract', call: 'Contract call', upgrade: 'Contract upgrade', set_admin: 'New contract admin'};
const typeName = (k) => k.type === 'call' && k.method ? `Call of ${k.method}` : TYPES[k.type] || k.type;
const amountOf = (k) => k.amount !== undefined && k.type !== 'set_commission' && !(k.type === 'call' && !k.amount) ? k.amount : null;
const toOf = (k) => k.to || k.validator || k.offender || null;

let names = {}; // validator address -> "Validator N"
let status = null;
let tip = null;
let drawn = null; // the newest block in the picture

const nameOf = (a, n, m) => names[a] || short(a, n, m);
const link = (a, n, m) => `<a${names[a] ? '' : ' class="mono"'} href="#/address/${esc(a)}" title="${esc(a)}">${esc(nameOf(a, n, m))}</a>`;
const isContract = (k) => ['deploy', 'call', 'upgrade', 'set_admin'].includes(k.type);
const who = (a, sq) => `<span class="who">${mark(a, 24, sq)}${link(a)}</span>`;
const blk = (h) => `<a href="#/block/${h}">${fmt(h)}</a>`;
const txl = (id, n = 10, m = 6) => `<a class="mono" href="#/tx/${esc(id)}" title="${esc(id)}">${esc(short(id, n, m))}</a>`;
const coins = (n) => `${money(n)} <span class="muted">${coinWord(n)}</span>`;
/** For totals, where parts of a coin say nothing. */
const whole = (n) => fmt(Math.floor(n / MONEY.coin));
const seconds = (ms) => ms ? (ms / 1000).toFixed(1) + ' s' : '–';
const FINAL = '<span class="tag final" title="Signed by validators with more than two thirds of the stake. It cannot be reversed.">Final</span>';

/* ---------- the band: the newest block and the chain behind it ---------- */
async function refreshTop() {
  try {
    const [s, blocks] = await Promise.all([api('/api/status'), api('/api/blocks?limit=26')]);
    status = s; tip = blocks[0]; setMoney(s);
    if (s.faucet && !names[s.faucet.address]) names[s.faucet.address] = 'Faucet';
    $('net').textContent = 'testnet ' + s.chain_id;
    $('nav-faucet').hidden = !s.faucet;
    if (!tip) return;
    $('tip').innerHTML = `<a href="#/block/${tip.height}">Block ${fmt(tip.height)} is final</a>`;
    $('tip-sub').innerHTML = tip.height ? `${tip.votes} of ${s.validators} validators signed it ${esc(ago(tip.time))}, so it will not be reversed.` : 'This is the first block. The network has just started.';
    if ($('band').classList.contains('home')) {
      if (tip.height !== drawn) $('card').classList.add('hide');
      drawn = tip.height;
      Chain.show($('scene'), blocks.filter((b) => b.height), s.validators, s.avg_block_ms, s.mempool);
    }
  } catch (e) {
    $('tip').textContent = 'This node does not answer';
    $('tip-sub').textContent = `${e.message}. The page tries again by itself.`;
  }
}
async function loadNames() {
  try {
    const v = await api('/api/validators');
    names = status && status.faucet ? {[status.faucet.address]: 'Faucet'} : {};
    v.validators.slice().sort((a, b) => b.stake - a.stake || (a.address < b.address ? -1 : 1)).forEach((x, i) => { names[x.address] = 'Validator ' + (i + 1); });
  } catch {}
}

/* ---------- lists ---------- */
const blockRows = (blocks) => blocks.map((b) => `<div data-k="${b.height}">
    <span class="no">${blk(b.height)}</span>
    <div class="grow"><div>${b.txs ? plural(b.txs, 'transaction') : '<span class="muted">Empty</span>'}</div><div class="sub">by ${link(b.proposer)}</div></div>
    <div class="amt">${b.votes ? cells(b.votes, status ? status.validators : b.votes) : ''}<div class="sub">${esc(ago(b.time))}</div></div></div>`).join('');
/** What became of a transaction, as a sign before it. A contract that refused is final, too: only the fee was paid. */
const SIGNS = {
  wait: ['Waits for a block', '<circle cx="8" cy="8" r="6.2"/><path d="M8 4.6V8l2.4 1.6"/>'],
  bad: ['The contract refused it. Only the fee was paid', '<circle cx="8" cy="8" r="6.2"/><path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"/>'],
  final: ['Final', '<circle cx="8" cy="8" r="6.2"/><path d="m5.2 8.2 2 2 3.6-4.1"/>'],
};
function stateSign(t) {
  const k = t.pending ? 'wait' : t.ok === false ? 'bad' : 'final';
  return `<svg class="state ${k}" width="18" height="18" viewBox="0 0 16 16" role="img" aria-label="${SIGNS[k][0]}"><title>${SIGNS[k][0]}</title><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${SIGNS[k][1]}</g></svg>`;
}
/** When something was: how long ago, or the time itself. A click on the heading changes it for all lists. */
let exact = store.get('qchain.exact') === '1';
const stamp = (ms) => ms > 1e12 ? new Date(ms).toISOString().slice(0, 19).replace('T', ' ') : '';
const when = (ms) => `<time title="${esc(exact ? ago(ms) : utc(ms))}">${esc(exact ? stamp(ms) : ago(ms))}</time>`;
const whenHead = () => `<th scope="col" class="num opt"><button type="button" class="flip" id="when" title="${exact ? 'Show how long ago' : 'Show the time'}">${exact ? 'Time (UTC)' : 'When'}</button></th>`;
const NONE_YET = 'No transactions yet. <a href="/wallet">Open the wallet</a> to send the first one.';
function txRows(txs, me) {
  if (!txs.length) return `<div class="muted">${NONE_YET}</div>`;
  return txs.map((t) => {
    const amt = amountOf(t.kind), to = toOf(t.kind);
    return `<div data-k="${esc(t.id)}"${t.pending ? ' class="waits"' : ''}>
    <span class="pair">${mark(t.from, 30)}${to ? mark(to, 30, isContract(t.kind)) : ''}</span>
    <div class="grow"><div><a href="#/tx/${esc(t.id)}">${esc(typeName(t.kind))}</a>${t.ok === false ? ' <span class="tag bad">Failed</span>' : ''}</div><div class="sub">${link(t.from, 6, 4)}${to ? ' to ' + link(to, 6, 4) : ''}</div></div>
    <div class="amt">${amt !== null ? `<b>${sign(t, me)}${money(amt)}</b>` : ''}<div class="sub">${t.pending ? '<span class="tag wait">Waiting</span>' : when(t.time)}</div></div></div>`;
  }).join('');
}
/** − for what an address paid, + for what it got */
const sign = (t, me) => me && amountOf(t.kind) !== null ? (t.from === me ? (toOf(t.kind) === me ? '' : '−') : '+') : '';
const phone = matchMedia('(max-width: 760px)');
/** A table; on a phone the same as rows. */
function txTable(list, me, inBlock) {
  if (phone.matches) return `<div class="rows">${txRows(list, me)}</div>`;
  return `<div class="scroll"><table class="txs"><thead><tr><th scope="col">Transaction</th><th scope="col">What</th>${inBlock ? '' : `<th scope="col" class="num opt">Block</th>${whenHead()}`}<th scope="col">From</th><th scope="col">To</th><th scope="col" class="num">Coins</th><th scope="col" class="num opt">Fee</th></tr></thead>
  <tbody>${list.map((t) => {
    const amt = amountOf(t.kind), to = toOf(t.kind), here = '<span class="muted">this address</span>', way = me && to !== t.from ? (t.from === me ? '<span class="way">out</span>' : '<span class="way in">in</span>') : '';
    return `<tr data-k="${esc(t.id)}"${t.pending ? ' class="waits"' : ''}><td><span class="who">${stateSign(t)}${txl(t.id, 8, 4)}</span></td><td><span class="kind" title="${esc(typeName(t.kind))}">${esc(typeName(t.kind))}</span></td>
      ${inBlock ? '' : t.pending ? '<td class="num opt" colspan="2"><span class="tag wait">Waiting</span></td>' : `<td class="num opt">${blk(t.height)}</td><td class="num muted opt">${when(t.time)}</td>`}
      <td>${t.from === me ? here : who(t.from)}</td><td>${to ? (to === me ? here : who(to, isContract(t.kind))) : '<span class="muted">–</span>'}${way}</td>
      <td class="num">${amt !== null ? sign(t, me) + money(amt) : '–'}</td><td class="num muted opt">${money(t.fee)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
/** A page of transactions. The node looks at 100 at a time, so a rare kind needs more than one question. */
const PAGE = 25, TRIES = 5;
async function pageOf(path, ask, before, most = PAGE) {
  const got = {rows: [], next: before || null, looked: 0, total: null};
  for (let i = 0; i < TRIES && got.rows.length < most; i++) {
    const q = new URLSearchParams({...ask, limit: Math.min(100, most - got.rows.length)});
    if (got.next) q.set('before', got.next);
    const r = await api(`${path}?${q}`);
    got.rows.push(...r.transactions); got.next = r.next; got.looked += r.looked_at; got.total = r.total;
    if (!r.next) break;
  }
  return got;
}
const KINDS = [['', 'All'], ['payment', 'Payments'], ['contract', 'Contracts'], ['stake', 'Staking']];
const chips = (label, list, at, href) => `<div class="chips" role="group" aria-label="${label}">${list.map(([v, text]) => `<a href="${href(v)}"${v === at ? ' aria-current="true"' : ''}>${text}</a>`).join('')}</div>`;
/** The address of this list with something else asked for; a new question begins on the first page. */
const asks = (base, q, change) => { const n = new URLSearchParams(); for (const [k, v] of Object.entries({tab: q.get('tab'), kind: q.get('kind'), way: q.get('way'), ...change})) if (v) n.set(k, v); return base + (n.size ? '?' + n : ''); };
/** Filters over a list of transactions, the list, and the way to the next page. */
function txList(l, base, q, path, me, waiting = []) {
  const kind = q.get('kind') || '', way = q.get('way') || '', before = q.get('before'), filtered = kind || way;
  const ask = {...(kind && {kind}), ...(way && {way})}, rows = waiting.concat(l.rows);
  csvOf = {path, ask, name: me ? short(me, 8, 0).replace('…', '') : 'all'};
  const newer = before && asks(base, q, +before + PAGE <= l.total ? {before: +before + PAGE} : {});
  const go = pager([['Newest', before ? asks(base, q, {}) : null], ...(l.total && !filtered ? [['Newer', newer]] : []), ['Older', l.next ? asks(base, q, {before: l.next}) : null]]);
  return `<div class="bar2">${chips('Kind of transaction', KINDS, kind, (v) => asks(base, q, {kind: v}))}${me ? chips('Direction', [['', 'In and out'], ['in', 'In'], ['out', 'Out']], way, (v) => asks(base, q, {way: v})) : ''}<button type="button" class="btn small" id="csv" title="The newest 1,000 of this list, as a table for a spreadsheet">Save as CSV</button></div>
    ${rows.length ? txTable(rows, me) : `<div class="empty">${filtered ? `None of this kind among the ${fmt(l.looked)} transactions looked at.${l.next ? ' There are older ones.' : ''}` : before ? 'Nothing older.' : me ? 'No transactions. It has neither sent nor received anything by itself.' : NONE_YET}</div>`}
    ${before || l.next ? `<div class="more">${go}</div>` : ''}`;
}
let csvOf = null;
async function saveCsv(b) {
  const {path, ask, name} = csvOf, was = b.textContent;
  b.disabled = true; b.textContent = 'Reading…';
  try {
    const all = []; let next = null;
    for (let i = 0; i < 20 && all.length < 1000; i++) {
      const r = await api(`${path}?${new URLSearchParams({...ask, limit: 100, ...(next && {before: next})})}`);
      all.push(...r.transactions); next = r.next;
      if (!next) break;
    }
    // a contract picks its methods' names: what a spreadsheet would take for a formula gets an apostrophe
    const cell = (x) => { x = String(x ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
    const row = (t) => [t.id, t.height, stamp(t.time), typeName(t.kind), t.from, toOf(t.kind), amountOf(t.kind) === null ? '' : money(amountOf(t.kind)).replace(/,/g, ''), money(t.fee).replace(/,/g, ''), t.ok === false ? 'failed' : 'final'];
    const text = [['transaction', 'block', 'time_utc', 'what', 'from', 'to', 'coins', 'fee', 'result'], ...all.slice(0, 1000).map(row)].map((l) => l.map(cell).join(',')).join('\r\n');
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text + '\r\n'], {type: 'text/csv'}));
    a.href = url; a.download = `hilbr-transactions-${name}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    b.textContent = `Saved ${fmt(Math.min(1000, all.length))}`;
  } catch (e) { b.textContent = 'Not saved: ' + e.message; }
  setTimeout(() => { b.disabled = false; b.textContent = was; }, 2500);
}

/* ---------- the last 100 blocks as two small pictures ---------- */
/** One bar for each block, the newest on the right. A quiet block still has a mark. */
function bars(id, title, blocks, value, say, scale) {
  const most = Math.max(...blocks.map(value), 0), top = scale(most) || 1;
  return `<section class="panel chart" id="${id}"><header><h2>${title}</h2><span class="muted say" data-was="${esc(say(null, most))}">${esc(say(null, most))}</span></header>
    <div class="bars" aria-hidden="true">${blocks.map((b) => `<a tabindex="-1" href="#/block/${b.height}" data-say="Block ${fmt(b.height)}: ${esc(say(b))}"><i${value(b) ? '' : ' class="zero"'} style="height:${(100 * value(b) / top).toFixed(1)}%"></i></a>`).join('')}</div>
    <div class="ends muted"><span>${fmt(blocks.length)} blocks ago</span><span>now</span></div></section>`;
}
function activity(list) {
  const l = list.filter((b) => b.height).reverse();
  if (l.length < 3) return '';
  const gaps = l.slice(1).map((b, i) => ({...b, gap: Math.max(0, b.time - l[i].time)})).filter((b) => b.height > 1);
  const sum = l.reduce((n, b) => n + b.txs, 0);
  return `<div class="two">${bars('chart-txs', 'Transactions in each block', l, (b) => b.txs, (b, most) => b ? plural(b.txs, 'transaction') : `${fmt(sum)} in all, at most ${fmt(most)} in one`, (m) => m)}
    ${gaps.length > 1 ? bars('chart-time', 'Time from block to block', gaps, (b) => b.gap, (b, most) => b ? `${(b.gap / 1000).toFixed(1)} s after the one before` : `longest ${(most / 1000).toFixed(1)} s`, (m) => m) : ''}</div>`;
}
const pager = (l) => `<div class="pager">${l.map(([text, href]) => `<a class="btn small" ${href ? `href="${href}"` : 'aria-disabled="true"'}>${text}</a>`).join('')}</div>`;
/** A public key is 3,904 characters long: its beginning, the rest on a click. */
const keyOf = (a) => api(`/api/account/${encodeURIComponent(a)}/public-key`).then((r) => r.public_key).catch(() => null);
const keyRow = (k) => `<details class="pk"><summary><span class="mono">${esc(k.slice(0, 32))}…</span> <span class="more">all ${fmt(k.length)} characters</span></summary><div class="mono">${esc(k)}</div></details><span class="muted">ML-DSA-65, ${fmt(k.length / 2)} bytes. The address is its fingerprint.</span>${copyBtn(k, 'Copy public key')}`;
/** Two cards next to each other, if there are two. */
const beside = (a, b) => a && b ? `<div class="two">${a}${b}</div>` : a || b;
const kv = (rows) => `<dl class="kv">${rows.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

/** A long list: the first 50, and the rest when asked for. */
const FIRST = 50;
function longList(list, me, inBlock) {
  if (list.length <= FIRST + 10) return txTable(list, me, inBlock);
  later = () => { $('long').innerHTML = txTable(list, me, inBlock); };
  return `<div id="long">${txTable(list.slice(0, FIRST), me, inBlock)}<div class="more"><button type="button" class="btn" id="all">Show all ${fmt(list.length)}</button></div></div>`;
}
let later = null;
main.addEventListener('click', (e) => {
  const b = e.target.closest('button, [role=tab]'); if (!b) return;
  if (b.id === 'all' && later) later();
  if (b.id === 'csv') saveCsv(b);
  if (b.id === 'when') { exact = !exact; store.set('qchain.exact', exact ? '1' : '0'); route(); }
  if (b.dataset.tab) openTab(b.dataset.tab, true);
});
main.addEventListener('keydown', (e) => {
  const by = {ArrowLeft: -1, ArrowRight: 1}[e.key];
  if (!by || e.target.getAttribute('role') !== 'tab') return;
  const l = [...main.querySelectorAll('[role=tab]')], to = l[(l.indexOf(e.target) + by + l.length) % l.length];
  e.preventDefault(); to.focus(); openTab(to.dataset.tab, true);
});
main.addEventListener('pointerover', (e) => {
  const b = e.target.closest('.bars a'), say = b && b.closest('.chart').querySelector('.say');
  main.querySelectorAll('.say').forEach((x) => { if (x !== say) x.textContent = x.dataset.was; });
  if (say) say.textContent = b.dataset.say;
});
main.addEventListener('pointerleave', () => main.querySelectorAll('.say').forEach((x) => { x.textContent = x.dataset.was; }));
/* one address under the pointer: the same one is marked wherever else it stands */
if (matchMedia('(hover: hover)').matches) document.addEventListener('pointerover', (e) => {
  const a = e.target.closest('a[href^="#/address/"]'), href = a && a.getAttribute('href');
  main.querySelectorAll('a.same').forEach((x) => { if (x.getAttribute('href') !== href) x.classList.remove('same'); });
  if (!a || !main.contains(a)) return;
  const l = [...main.querySelectorAll('.who a, .sub a')].filter((x) => x.getAttribute('href') === href);
  if (l.length > 1) l.forEach((x) => x.classList.add('same'));
});
/** Tabs of one page: all of it is there already, so nothing is asked again. The page's address remembers which is open. */
function openTab(name, remember) {
  main.querySelectorAll('[role=tab]').forEach((t) => { const on = t.dataset.tab === name; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; });
  main.querySelectorAll('[role=tabpanel]').forEach((p) => { p.hidden = p.dataset.panel !== name; });
  showTab();
  if (!remember) return;
  const [path, qs] = location.hash.split('?'), q = new URLSearchParams(qs || '');
  q.set('tab', name); history.replaceState(null, '', `${path}?${q}`); shown = location.hash.replace(/^#\/?/, '');
}
/** On a phone the open tab can stand outside the row. */
function showTab() { const t = main.querySelector('[role=tab][aria-selected=true]'); if (t) t.parentElement.scrollLeft = t.offsetLeft - 40; }
function tabs(list, open) {
  const l = list.filter(Boolean), at = l.some((t) => t[0] === open) ? open : l[0][0];
  return `<div id="tabs"><div class="tabbar" role="tablist" aria-label="About this address">${l.map(([k, text, n]) => `<button type="button" role="tab" id="tab-${k}" aria-controls="panel-${k}" data-tab="${k}" aria-selected="${k === at}" tabindex="${k === at ? 0 : -1}">${text}${n ? ` <span>${n}</span>` : ''}</button>`).join('')}</div>
    ${l.map(([k, , , html]) => `<div role="tabpanel" id="panel-${k}" aria-labelledby="tab-${k}" data-panel="${k}"${k === at ? '' : ' hidden'}>${html}</div>`).join('')}</div>`;
}
/** What stands on the band above a page of lists. */
const head = (title, text, side = '') => `<div class="stage"><div class="grow"><h1>${title}</h1>${text ? `<p>${text}</p>` : ''}</div>${side}</div>`;

const groupOf = (k) => k.type === 'transfer' ? 'payment' : isContract(k) ? 'contract' : 'stake';
/** What waits for a block, then what is in one. */
async function recent(n) {
  const [wait, l] = await Promise.all([api('/api/pending?limit=' + n), api('/api/transactions?limit=' + n)]);
  const has = new Set(l.transactions.map((t) => t.id));
  return wait.transactions.filter((t) => !has.has(t.id)).concat(l.transactions).slice(0, n);
}
let paused = false;

/* ---------- pages ---------- */
// each returns what stands on the band (`stage`) and what is below it (`html`)
const pages = {
  async home() {
    const [s, blocks, txs, v] = await Promise.all([api('/api/status'), api('/api/blocks?limit=100'), recent(8), api('/api/validators')]);
    return {html: `<dl class="facts">
      <div><dt>Time per block</dt><dd>${seconds(s.avg_block_ms)}<small>middle of the last 100</small></dd></div>
      <div><dt>Transactions</dt><dd>${fmt(s.total_txs)}<small>${fmt(s.mempool)} waiting now</small></dd></div>
      <div><dt>Validators</dt><dd>${fmt(s.validators)}<small>${v.validators.length} ever registered</small></dd></div>
      <div><dt>Coins staked</dt><dd>${whole(s.total_stake)}<small>${s.supply ? (100 * s.total_stake / s.supply).toFixed(1) : 0}% of all coins</small></dd></div>
      <div><dt>All coins</dt><dd>${whole(s.supply)}<small>${whole(s.minted)} earned by validators</small></dd></div>
    </dl>
    ${activity(blocks)}
    <div class="two">
      <section class="panel"><header><h2>Transactions</h2><a href="#/txs">See all</a></header><div class="rows">${txRows(txs)}</div></section>
      <section class="panel"><header><h2>Blocks</h2><a href="#/blocks">See all</a></header><div class="rows">${blockRows(blocks.slice(0, 8))}</div></section>
    </div>`};
  },

  async blocks(q) {
    const before = q.get('before');
    const list = await api('/api/blocks?limit=25' + (before ? '&before=' + encodeURIComponent(before) : ''));
    const bottom = list.length ? list[list.length - 1].height : 0;
    const newer = before && status && +before <= status.height ? `#/blocks?before=${Math.min(status.height + 1, +before + 25)}` : null;
    const most = Math.max(20, ...list.map((b) => b.txs)), all = status ? status.validators : 0;
    return {stage: head('Blocks', '', pager([['Newest', '#/blocks'], ['Newer', newer], ['Older', bottom > 0 ? `#/blocks?before=${bottom}` : null]])), html: phone.matches ? `<section class="panel"><div class="rows">${blockRows(list)}</div></section>` : `<section class="panel"><div class="scroll"><table>
      <thead><tr><th scope="col">Block</th><th scope="col">When</th><th scope="col">Proposed by</th><th scope="col">Transactions</th><th scope="col" class="num opt">Size</th><th scope="col" class="num opt">Signed by</th></tr></thead>
      <tbody>${list.map((b) => `<tr data-k="${b.height}"><td>${blk(b.height)}</td><td class="muted">${esc(ago(b.time))}</td><td>${b.height ? who(b.proposer) : '<span class="muted">first block</span>'}</td>
        <td><span class="count${b.txs ? '' : ' muted'}">${fmt(b.txs)}</span><span class="fill opt"><i style="width:${(100 * b.txs / most).toFixed(1)}%"></i></span></td><td class="num opt">${fmt(Math.ceil(b.bytes / 1024))} KB</td><td class="num opt">${b.votes ? cells(b.votes, Math.max(all, b.votes)) : '–'}</td></tr>`).join('')}</tbody>
    </table></div></section>`};
  },

  async txs(q) {
    const before = q.get('before'), kind = q.get('kind'), first = !before;
    const [l, wait] = await Promise.all([pageOf('/api/transactions', kind ? {kind} : {}, before), first ? api('/api/pending?limit=25') : {total: 0, transactions: []}]);
    const inBlock = new Set(l.rows.map((t) => t.id)), waiting = wait.transactions.filter((t) => !inBlock.has(t.id) && (!kind || groupOf(t.kind) === kind));
    return {stage: head('Transactions', `${fmt(l.total)} in the chain${first ? `, ${fmt(wait.total - wait.transactions.filter((t) => inBlock.has(t.id)).length)} waiting for a block now` : ''}.`, first ? `<button type="button" class="btn live${paused ? '' : ' on'}" id="live" aria-pressed="${!paused}">${paused ? 'Paused. Go on' : 'Live'}</button>` : ''),
      html: `<section class="panel" id="list">${txList(l, '#/txs', q, '/api/transactions', null, waiting)}</section>`};
  },

  async tokens() {
    const r = await api('/api/tokens');
    return {stage: head('Tokens', 'Contracts that keep balances of their own. Anyone can make one and give it any name, also one that exists already: what counts is the address.'),
      html: `<section class="panel">${r.tokens.length ? `<div class="scroll"><table><thead><tr><th scope="col">Token</th><th scope="col">Address</th><th scope="col" class="num">All of them</th><th scope="col" class="opt">Who can make more</th><th scope="col" class="num opt">Moved last in block</th></tr></thead>
        <tbody>${r.tokens.map((t) => `<tr><td><span class="who">${mark(t.address, 34, true)}<span><a href="#/address/${esc(t.address)}">${esc(tokenName(t))}</a>${t.symbol && t.name ? `<div class="sub">${esc(t.name)}</div>` : ''}</span></span></td><td><a class="mono" href="#/address/${esc(t.address)}" title="${esc(t.address)}">${esc(short(t.address))}</a></td>
          <td class="num">${t.supply ? units(t.supply, t.decimals) : '<span class="muted">not said</span>'}</td><td class="opt">${t.owner ? who(t.owner) : t.standard ? 'Nobody' : '<span class="muted">not said</span>'}</td><td class="num opt">${t.last_moved ? blk(t.last_moved) : '–'}</td></tr>`).join('')}</tbody></table></div>${r.total > r.tokens.length || r.more ? `<div class="empty">The ${r.tokens.length} that moved last, of ${fmt(r.total)}${r.more ? ' or more' : ''}.</div>` : ''}` : '<div class="empty">No token has moved yet. <a href="/wallet">Make one in the wallet</a>.</div>'}</section>`};
  },

  async accounts() {
    const r = await api('/api/accounts'), all = status.supply || 1;
    return {stage: head('Addresses', `${plural(r.total, 'address', 'addresses')} hold coins. These have the most that are free to spend; coins that are staked are not counted here.`),
      html: `<section class="panel"><div class="scroll"><table><thead><tr><th scope="col" class="num opt">Place</th><th scope="col">Address</th><th scope="col" class="num">Coins</th><th scope="col" class="opt">Of all coins</th><th scope="col" class="num opt">Transactions sent</th></tr></thead>
        <tbody>${r.accounts.map((x, i) => `<tr><td class="num muted opt">${i + 1}</td><td><span class="who">${mark(x.address, 24, x.contract)}${phone.matches ? link(x.address, 6, 4) : link(x.address)}</span>${x.contract ? ' <span class="tag plain">Contract</span>' : ''}</td><td class="num">${money(x.balance)}</td><td class="opt"><span class="who"><span class="meter"><i style="width:${Math.min(100, 100 * x.balance / all).toFixed(1)}%"></i></span>${x.balance / all < 0.0001 ? 'under 0.01' : (100 * x.balance / all).toFixed(2)}%</span></td><td class="num opt">${fmt(x.nonce)}</td></tr>`).join('')}</tbody></table></div></section>`};
  },

  async validators() {
    const [v, recent] = await Promise.all([api('/api/validators'), api('/api/blocks?limit=30')]);
    const list = v.validators.slice().sort((a, b) => b.stake - a.stake || (a.address < b.address ? -1 : 1));
    const turns = recent.filter((b) => b.height).reverse();
    const share = list.filter((x) => x.power_pct > 0);
    return {stage: `<div class="stage"><div class="grow"><h1>Validators</h1><p>They take turns proposing blocks. A block is final when validators with more than two thirds of the ${money(v.total_stake)} staked coins have signed it.</p></div>
      ${share.length ? `<div class="votes"><div class="shares">${share.map((x) => `<a href="#/address/${esc(x.address)}" style="flex:${x.power_pct} 1 0" title="${esc(names[x.address] || x.address)}: ${x.power_pct.toFixed(1)}% of the votes"${x.power_pct < 7 ? ' class="thin"' : ''}>${mark(x.address, 28)}<span>${esc(names[x.address] || short(x.address))}</span></a>`).join('')}</div><div class="need">needed for a final block</div></div>` : ''}</div>`,
    html: `<section class="panel"><div class="scroll"><table>
      <thead><tr><th scope="col">Validator</th><th scope="col">State</th><th scope="col">Share of votes</th><th scope="col" class="num">Staked</th><th scope="col" class="num opt">From others</th><th scope="col" class="num opt">Commission</th><th scope="col" class="opt">Whose turn it was, last ${turns.length} blocks</th><th scope="col" class="num">Missed</th></tr></thead>
      <tbody>${list.map((x) => `<tr><td>${who(x.address)}</td><td>${stateTag(x.status)}</td>
        <td><span class="who"><span class="meter"><i style="width:${Math.min(100, x.power_pct).toFixed(1)}%"></i></span>${x.power_pct.toFixed(1)}%</span></td>
        <td class="num">${money(x.stake)}</td><td class="num opt">${x.delegated ? money(x.delegated) : '–'}</td><td class="num opt">${(x.commission_bps / 100).toFixed(0)}%</td>
        <td class="opt"><span class="turns" title="Proposed ${fmt(x.proposed_recent || 0)} of the last ${fmt(v.recent_window || 0)} blocks">${turns.map((b) => `<i${b.proposer === x.address ? ' class="y"' : ''}></i>`).join('')}</span></td><td class="num">${fmt(x.missed)}</td></tr>`).join('')}</tbody>
    </table></div></section>
    ${v.delegations && v.delegations.length ? `<section class="panel"><header><h2>Delegations</h2></header><div class="scroll"><table>
      <thead><tr><th scope="col">From</th><th scope="col">To validator</th><th scope="col" class="num">Coins</th></tr></thead>
      <tbody>${v.delegations.map((d) => `<tr><td>${who(d.delegator)}</td><td>${who(d.validator)}</td><td class="num">${money(d.amount)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
    ${v.unbonding && v.unbonding.length ? `<section class="panel"><header><h2>Coins on their way back</h2></header><div class="scroll"><table>
      <thead><tr><th scope="col">Owner</th><th scope="col" class="num">Coins</th><th scope="col" class="num">${v.unbonding[0].release_ms ? 'Free on' : 'Free at block'}</th></tr></thead>
      <tbody>${v.unbonding.map((u) => `<tr><td>${who(u.owner)}</td><td class="num">${money(u.amount)}</td><td class="num">${u.release_ms ? until(u, 'release').slice(3) : blk(u.release)}</td></tr>`).join('')}</tbody></table></div>${v.unbonding_entries > v.unbonding.length ? `<div class="muted">and ${fmt(v.unbonding_entries - v.unbonding.length)} more</div>` : ''}</section>` : ''}`};
  },

  async block(q, h) {
    const n = +h, [b, s, near] = await Promise.all([api('/api/block/' + encodeURIComponent(h)), api('/api/status'), api('/api/blocks?limit=12&before=' + (n + 2)).catch(() => [])]);
    const deep = s.height - n, signed = b.voters && b.voters.length;
    const row = near.filter((x) => x.height && x.height <= s.height);
    return {
      stage: `<div class="stage tall"><div class="say"><h1>Block ${fmt(n)}</h1>
        <p>${FINAL} ${deep ? `${plural(deep, 'block')} on top of it` : 'the newest block'}</p>
        <dl class="lines">${n ? `<dt>Proposed by</dt><dd>${who(b.proposer)}</dd>` : ''}<dt>Time</dt><dd>${b.time > 1e12 ? esc(ago(b.time)) : 'the start of the chain'}</dd><dt>Carries</dt><dd>${b.txs ? plural(b.txs, 'transaction') : 'nothing'}, ${fmt(Math.ceil(b.bytes / 1024))} KB</dd></dl>
        ${pager([['Block after', n < s.height ? `#/block/${n + 1}` : null], ['Block before', n > 0 ? `#/block/${n - 1}` : null]])}</div></div>`,
      scene: row.some((x) => x.height === n) ? () => Chain.around($('scene'), row, s.validators, n) : null,
      html: `<section class="panel"><header><h2>${b.txs ? plural(b.txs, 'transaction') : 'No transactions'}</h2></header>${b.txs ? longList(b.transactions.map((t) => ({...t, height: n, time: b.time})), null, true) : ''}</section>
    <section class="panel"><header><h2>Details</h2></header>${kv([
      ['Time', b.time > 1e12 ? esc(utc(b.time)) : 'The start of the chain'],
      n && b.round && ['Round', `${b.round} <span class="muted">${plural(b.round, 'leader')} before did not get a block through</span>`],
      ['Signed by', signed ? `<div class="signers">${b.voters.map((x) => who(x)).join('')}</div>` : '<span class="muted">the signatures come with the next block</span>'],
      ['Size', `${fmt(b.bytes)} bytes`],
      ['Hash', `<span class="mono">${esc(b.hash)}</span>${copyBtn(b.hash)}`],
      ['Block before', `<span class="mono">${n ? `<a href="#/block/${n - 1}">${esc(b.prev)}</a>` : esc(b.prev)}</span>`],
      ['State root', `<span class="mono">${esc(b.state_root)}</span>`]])}</section>`};
  },

  async tx(q, id) {
    const t = await api('/api/tx/' + encodeURIComponent(id));
    const mv = movesOf(t.receipt);
    const [known, called, key] = await Promise.all([tokensIn(mv), t.kind.type === 'call' ? api('/api/contract/' + t.kind.to).catch(() => null) : null, t.carries_pubkey && keyOf(t.from)]);
    // a plain transfer of tokens is shown like a payment: who, how much, to whom
    const pay = t.kind.type === 'call' && t.kind.method === 'transfer' && !t.kind.amount && mv.length === 1 && mv[0].from === t.from && mv[0].token === t.kind.to && known[mv[0].token] ? mv[0] : null;
    const k = pay ? {type: 'transfer', to: pay.to} : t.kind, amt = amountOf(k), to = toOf(k), tok = pay && known[pay.token];
    const side = (label, a, sq) => `<div class="end">${mark(a, 132, sq)}<div><span>${label}</span>${link(a, 10, 8)}</div></div>`;
    const label = k.type === 'delegate' || k.type === 'undelegate' || k.type === 'claim_rewards' ? 'Validator' : k.offender ? 'Offender' : isContract(k) ? 'Contract' : 'To';
    return {stage: `<div class="stage"><div class="grow"><h1>${pay ? 'Token payment' : esc(typeName(k))}</h1><p class="full mono">${esc(t.id)}${copyBtn(t.id)}</p></div>
      <div class="flow">${side('From', t.from)}<div class="mid"><b>${pay ? units(pay.amount, tok.decimals) : amt !== null ? money(amt) : esc(k.type === 'call' ? k.method : TYPES[k.type] || k.type)}</b><span class="muted">${pay ? `<a href="#/address/${esc(pay.token)}">${esc(tokenName(tok))}</a>` : amt !== null ? coinWord(amt) : 'no coins moved'}</span><div class="arrow"></div></div>${to ? side(label, to, isContract(k)) : '<div class="end muted">no other address</div>'}</div>
      <ul class="steps">
        <li class="y"><b>Signed</b>ML-DSA-65, ${fmt(t.sig_bytes)} bytes</li>
        ${t.pending ? '<li><b>Waiting</b>for the next block</li><li><b>Not final yet</b></li>'
      : `<li class="y"><b>In block ${blk(t.height)}</b>${esc(utc(t.time))}</li><li class="y"><b>Final</b>${plural(t.confirmations, 'block')} deep, cannot be reversed</li>`}
      </ul></div>`,
    html: `${t.receipt && t.receipt.sent && t.receipt.sent.length ? `<section class="panel"><header><h2>Coins paid by contracts</h2></header>${moveTable(t.receipt.sent, {})}</section>` : ''}${mv.length && !pay ? `<section class="panel"><header><h2>Tokens moved</h2></header>${moveTable(mv, known)}</section>` : ''}${contractTx(t, called && called.about)}
    <section class="panel"><header><h2>Details</h2></header>${kv([
      ['From', `<span class="mono">${esc(t.from)}</span>${copyBtn(t.from)}`],
      to && [label, `<span class="mono">${esc(to)}</span>${copyBtn(to)}`],
      pay && ['Token contract', `<span class="mono"><a href="#/address/${esc(pay.token)}">${esc(pay.token)}</a></span>${copyBtn(pay.token)}`],
      k.type === 'set_commission' && ['New commission', `${(k.amount / 100).toFixed(2)}%`],
      k.height !== undefined && ['Offence in block', `${blk(k.height)}${k.round !== undefined ? ` <span class="muted">round ${k.round}</span>` : ''}`],
      !t.pending && ['Block', `${blk(t.height)} <span class="muted">place ${fmt(t.index + 1)} in it, ${esc(utc(t.time))}</span>`],
      amt !== null && !pay && ['Amount', coins(amt)],
      ['Fee', coins(t.fee)],
      ['Number of the sender\'s transaction', fmt(t.nonce)],
      t.bytes && ['Size', `${fmt(t.bytes)} bytes, ${fmt(t.sig_bytes)} of them the signature`],
      ['For programs', `<a href="/api/tx/${esc(t.id)}" target="_blank" rel="noreferrer">What the node says about it, as JSON</a>`],
      t.carries_pubkey && ['Public key', `<div>This is the sender's first transaction, so it carries the public key.</div>${key ? keyRow(key) : ''}`]])}</section>`};
  },

  async address(q, a) {
    a = String(a).toLowerCase();
    const at = encodeURIComponent(a), or = (path) => api(path).catch(() => null);
    // all at once: on a slow line each round trip is seen
    const [acc, txs, con, ask, held, mv, its, paid, key] = await Promise.all([api('/api/account/' + at), pageOf('/api/account/' + at + '/transactions', {...(q.get('kind') && {kind: q.get('kind')}), ...(q.get('way') && {way: q.get('way')})}, q.get('before')), or('/api/contract/' + at),
      or('/api/token/' + at), or('/api/account/' + at + '/tokens'), or('/api/account/' + at + '/token-transfers'), or('/api/token/' + at + '/transfers'), or('/api/account/' + at + '/contract-payments'), keyOf(a)]);
    const safe = con && MULTISIG.includes(con.code_hash) && await api('/api/view', {method: 'POST', body: JSON.stringify({contract: a, method: 'owners_of'})}).then((r) => (r.ok ? r.return : null)).catch(() => null);
    const tok = con && con.known?.name !== 'collection' && ask && (ask.token.standard || (ask.token.name && ask.token.supply)) ? ask.token : null, own = tok && its;
    const kind = con && con.known ? con.known.name : '', pool = kind === 'exchange' && await poolOf(a).catch(() => null), coll = kind === 'collection' && await collOf(a).catch(() => null);
    const shown = acc.address_checked && acc.address_checked.toLowerCase() === a ? acc.address_checked : a; // with the capitals that show a typing mistake
    const much = (l) => l.length >= 50 ? '50+' : l.length;
    const given = acc.delegations.reduce((x, d) => x + d.amount, 0), back = acc.unbonding.reduce((x, u) => x + u.amount, 0);
    const isVal = !!acc.validator_status;
    const all = acc.balance + acc.stake + given + back;
    const parts = [['Free to spend', acc.balance, 'var(--go)'], ['Own stake', acc.stake, '#1fa396'], ['Delegated', given, '#5aa9e6'], ['On their way back', back, '#a88bd8']].filter((x) => x[1]);
    return {stage: `<div class="stage">${mark(a, 196, !!con)}<div class="grow"><h1>${names[a] ? esc(names[a]) : pool ? 'Pool' : coll ? esc(coll.name) : tok ? esc(tokenName(tok)) : safe ? 'Shared wallet' : con ? 'Contract' : 'Address'} ${isVal ? stateTag(acc.validator_status) : ''}</h1><p class="full mono">${esc(shown)}${copyBtn(shown)}</p>
      ${pool ? `<p>${pool.sides.map(poolSide).join(' and ')}: anybody can change one into the other here.</p>` : coll ? `<p>${esc(coll.symbol)}. Things that exist once. Anyone can give a collection any name: what counts is the address above.</p>` : tok ? `<p>${tok.symbol && tok.name ? esc(tok.name) + '. ' : ''}A token. Anyone can give a token any name: what counts is the address above.</p>` : con && !all ? '<p>It holds no coins.</p>' : `<div class="worth">${money(all)} <span class="muted">${coinWord(all)}</span></div>`}</div></div>`,
    html: `${parts.length > 1 ? `<section class="panel"><header><h2>Where the coins are</h2></header><div class="what" aria-hidden="true">${parts.map(([, x, c]) => `<i style="flex:${x} 1 0;background:${c}"></i>`).join('')}</div><div class="parts">${parts.map(([k, x, c]) => `<div style="--c:${c}"><span>${k}</span><b>${money(x)}</b></div>`).join('')}</div>
      ${acc.delegations.length || acc.unbonding.length ? kv([
        acc.delegations.length && ['Delegated', acc.delegations.map((d) => `<div>${coins(d.amount)} to ${who(d.validator)}</div>`).join('')],
        acc.unbonding.length && ['On their way back', acc.unbonding.map((u) => `<div>${coins(u.amount)}, free ${u.release_ms ? until(u, 'release') : 'at block ' + blk(u.release)}</div>`).join('')]]) : ''}</section>` : ''}
    ${pool ? poolCard(pool, con) : ''}${coll ? collCard(coll, con) : ''}${tok ? tokenCard(tok, pool) : ''}${safe ? safeCard(safe, con) : ''}
    ${beside(con ? '' : `<section class="panel"><header><h2>Details</h2></header>${kv([
      ['Transactions sent', `${fmt(acc.nonce)}${acc.pending ? ` <span class="tag wait">${acc.pending} waiting</span>` : ''}`],
      ['Public key', key ? keyRow(key) : acc.has_pubkey ? 'Known to the chain (ML-DSA-65). Load the page again to see it.' : 'Not known yet. It comes with the first transaction sent.']])}</section>`, held && held.tokens.some((t) => t.balance && t.balance !== '0') ? heldCard(held) : '')}
    ${tabs([
      ['txs', 'Transactions', '', `<section class="panel">${txList(txs, '#/address/' + a, q, '/api/account/' + at + '/transactions', a)}</section>`],
      own && own.transfers.length && ['own', 'Movements of this token', much(own.transfers), `<section class="panel"><header><h2>${own.transfers.length >= 50 ? 'Latest 50 movements' : plural(own.transfers.length, 'movement')} of this token</h2></header>${moveTable(own.transfers, own.tokens)}</section>`],
      mv && mv.transfers.length && ['tokens', 'Tokens in and out', much(mv.transfers), `<section class="panel"><header><h2>Tokens in and out</h2></header>${moveTable(mv.transfers, mv.tokens, a)}</section>`],
      paid && paid.payments.length && ['paid', con ? 'Coins paid and received' : 'Coins from contracts', much(paid.payments), `<section class="panel"><header><h2>${con ? 'Coins it paid or got from contracts' : 'Coins from contracts'}</h2>${paid.from_block > 1 ? `<span class="muted">this node lists them from block ${fmt(paid.from_block)} on</span>` : ''}</header>${moveTable(paid.payments, {}, a)}</section>`],
      con && ['contract', 'Contract', '', contractCard(con)],
    ], q.get('tab') || (q.has('before') || q.has('kind') || q.has('way') ? 'txs' : own && own.transfers.length && !pool ? 'own' : con ? 'contract' : 'txs'))}`, wire: con && (() => wireContract(con))};
  },

  async faucet(q, to = '') {
    if (!status || !status.faucet) return {stage: head('Free test coins', 'This node gives none.'), html: ''};
    return {stage: head('Free test coins', `${money(status.faucet.amount)} coins for trying things out. They have no value. No address yet? <a href="/wallet">Make one in the wallet</a>: the key is made in your browser and stays there.`), html: `<section class="panel"><form class="ask" id="fa" style="grid-template-columns:1fr auto;border-top:0"><input id="fa-a" name="address" placeholder="Your address, 64 characters" value="${/^[0-9a-f]{64}$/.test(to) ? to : ''}" spellcheck="false" autocomplete="off" aria-label="Your address"><button class="btn go">Send me ${money(status.faucet.amount)} coins</button></form><div class="answer" id="fa-out" role="status"></div></section>`};
  },
};

/* ---------- tokens: contracts that keep balances of their own (QTS-1) ---------- */
/** Movements of tokens a receipt tells about: an event `Transfer` of 72 bytes, from, to, amount. */
const movesOf = (r) => (r && r.ok ? r.events : []).filter((e) => e.topic === '5472616e73666572' && e.data.length === 144).map((e) => ({token: e.contract, from: e.data.slice(0, 64), to: e.data.slice(64, 128), amount: BigInt('0x' + e.data.slice(128).match(/../g).reverse().join('')).toString()}));
async function tokensIn(list) {
  const l = [...new Set(list.map((m) => m.token))].slice(0, 8), known = {};
  await Promise.all(l.map(async (a) => { try { known[a] = (await api('/api/token/' + a)).token; } catch {} }));
  return known;
}
const tokenLink = (a, t) => `<a href="#/address/${esc(a)}" title="${esc(a)}">${esc(t && (t.symbol || t.name) ? tokenName(t) : short(a, 6, 4))}</a>`;
function moveTable(list, known, me) {
  const end = (a, none) => a === NOBODY ? `<span class="muted">${none}</span>` : a === me ? '<span class="muted">this address</span>' : who(a);
  const much = (m) => { if (!m.token) return `${me ? (m.from === me ? '−' : '+') : ''}${money(m.amount)}`; const t = known[m.token]; return `${me && m.from !== m.to ? (m.from === me ? '−' : '+') : ''}${units(m.amount, t && t.decimals)} ${tokenLink(m.token, t)}`; };
  const from = 'newly made', to = 'destroyed', when = list[0].time !== undefined;
  if (phone.matches) return `<div class="rows">${list.map((m) => `<div><span class="pair">${mark(m.from === NOBODY ? m.token : m.from, 30, m.from === NOBODY)}${m.to === NOBODY ? '' : mark(m.to, 30)}</span><div class="grow"><div>${much(m)}</div><div class="sub">${m.from === NOBODY ? from : link(m.from, 6, 4)} to ${m.to === NOBODY ? to : link(m.to, 6, 4)}</div></div>${when ? `<div class="amt"><div class="sub"><a href="#/tx/${esc(m.tx)}">${esc(ago(m.time))}</a></div></div>` : ''}</div>`).join('')}</div>`;
  return `<div class="scroll"><table><thead><tr>${when ? '<th scope="col">Transaction</th>' : ''}<th scope="col">From</th><th scope="col">To</th><th scope="col" class="num">${list[0].token ? 'Tokens' : 'Coins'}</th>${when ? '<th scope="col" class="num opt">Block</th><th scope="col" class="num opt">When</th>' : ''}</tr></thead>
  <tbody>${list.map((m) => `<tr>${when ? `<td>${txl(m.tx, 8, 4)}</td>` : ''}<td>${end(m.from, from)}</td><td>${end(m.to, to)}</td><td class="num">${much(m)}</td>${when ? `<td class="num opt">${blk(m.height)}</td><td class="num muted opt">${esc(ago(m.time))}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
/** A shared wallet (contracts/README.md, multisig): the number that must agree, then the owners. */
const safeCard = (h, con) => { const l = h.slice(16).match(/.{64}/g) || [], need = parseInt(h.slice(0, 2), 16); return `<section class="panel"><header><h2>Shared wallet</h2></header>${kv([['Must agree', `${need} of ${plural(l.length, 'owner')}, before anything leaves it`], ['Owners', `<div class="signers">${l.map((x) => who(x)).join('')}</div>`], con.admin && ['Careful', `<span class="tag bad">Not safe</span> ${who(con.admin)} can replace its code and take everything.`]])}</section>`; };
/* ---------- pools and collections: two of the example contracts (contracts/README.md), known by their code ---------- */
async function look(contract, method, input = '') {
  const r = await api('/api/view', {method: 'POST', body: JSON.stringify({contract, method, input})});
  if (!r.ok) throw new Error(r.error);
  return r.return;
}
const leNum = (h) => BigInt('0x' + (h.match(/../g) || ['00']).reverse().join(''));
const poolSide = (s) => s.token ? tokenLink(s.address, s.token) : 'coins';
async function poolOf(a) {
  const h = await look(a, 'pool'), n = h.slice(128).match(/.{16}/g).map(leNum), known = await tokensIn([0, 1].map((i) => ({token: h.slice(64 * i, 64 * i + 64)})).filter((x) => x.token !== NOBODY));
  return {address: a, sides: [0, 1].map((i) => { const t = h.slice(64 * i, 64 * i + 64); return {address: t, token: t === NOBODY ? null : known[t] || {}, has: n[i]}; }), shares: n[2]};
}
const poolMuch = (s) => s.token ? `${units(s.has, s.token.decimals)} ${tokenLink(s.address, s.token)}` : inCoins(s.has);
function poolCard(p, con) {
  const [a, b] = p.sides, dec = (s) => s.token ? s.token.decimals || 0 : MONEY.decimals, r = (x, y) => Number((Number(y.has) / 10 ** dec(y) / (Number(x.has) / 10 ** dec(x))).toPrecision(5)).toLocaleString('en-US', {maximumFractionDigits: 9});
  const one = (x, y) => `<div>1 ${x.token ? esc(tokenName(x.token)) : 'coin'} is about ${r(x, y)} ${y.token ? esc(tokenName(y.token)) : 'coins'}</div>`;
  return `<section class="panel"><header><h2>What is in the pool</h2>${con.admin ? '' : `<a class="btn small" href="/wallet#pool-${esc(p.address)}">Open it in the wallet</a>`}</header>${kv([['One side', poolMuch(a)], ['Other side', poolMuch(b)], ['Price now', p.shares ? one(a, b) + one(b, a) : 'None. The pool is empty, and whoever fills it first sets the price.'], ['Fee', '0.3% of every swap stays in the pool, for those who filled it'], con.admin && ['Careful', `<span class="tag bad">Not safe</span> ${who(con.admin)} can replace its code and take everything.`]])}</section>`;
}
async function collOf(a) {
  const [name, symbol, supply, made, most, owner] = await Promise.all(['name', 'symbol', 'total_supply', 'made', 'most', 'owner'].map((m) => look(a, m)));
  const text = (h) => About.safe(new TextDecoder().decode(Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16)))), n = Number(leNum(made)), ids = Array.from({length: Math.min(n, 12)}, (_, i) => n - 1 - i);
  const items = (await Promise.all(ids.map((id) => look(a, 'item', BigInt(id).toString(16).padStart(16, '0').match(/../g).reverse().join('')).then((h) => ({id, owner: h.slice(0, 64), hash: h.slice(128, 192)})).catch(() => null)))).filter(Boolean);
  return {address: a, name: text(name), symbol: text(symbol), supply: leNum(supply), made: n, most: leNum(most), owner, items};
}
const collCard = (c, con) => `<section class="panel"><header><h2>${c.made > 12 ? 'The latest' : 'All of them'}</h2>${con.admin ? '' : `<a class="btn small" href="/wallet#items-${esc(c.address)}">Open it in the wallet</a>`}</header>
  ${c.items.length ? `<div class="things">${c.items.map((x) => `<div class="thing">${mark(x.hash, 120, true)}<b>${esc(c.symbol)} ${fmt(x.id)}</b><span class="sub">${link(x.owner, 6, 4)}</span></div>`).join('')}</div>` : '<p class="says muted">None has been made yet.</p>'}
  ${kv([['There are', `${fmt(c.supply)}, and never more than ${fmt(c.most)} are made`], ['Who can make new ones', BigInt(c.made) >= c.most ? 'Nobody. All were made.' : c.owner ? who(c.owner) : 'Nobody any more'], con.admin && ['Careful', `<span class="tag bad">Not safe</span> ${who(con.admin)} can replace its code.`]])}</section>`;
const tokenCard = (t, pool) => `<section class="panel"><header><h2>${pool ? 'Its shares, which are a token too' : 'Token'}</h2></header>${kv([
  ['All of them', t.supply === null ? '<span class="muted">the contract does not say</span>' : `${units(t.supply, t.decimals)} ${esc(tokenName(t))}`],
  t.decimals !== null && ['Smallest part', t.decimals ? `${units('1', t.decimals)} ${esc(tokenName(t))}` : 'One whole token'],
  ['Who can make more', t.owner ? who(t.owner) : t.standard ? 'Nobody, as far as the contract says' : '<span class="muted">the contract does not say</span>'],
  ['Standard', t.standard ? esc(t.standard) : 'None. It answers some of the questions a token answers.']])}</section>`;
const heldCard = (h) => `<section class="panel"><header><h2>Tokens</h2></header><div class="rows">${h.tokens.filter((t) => t.balance && t.balance !== '0').map((t) => `<div>${mark(t.address, 38, true)}<div class="grow"><div>${tokenLink(t.address, t)}</div><div class="sub">${t.symbol && t.name ? esc(t.name) + ', ' : ''}<span class="mono">${esc(short(t.address, 6, 4))}</span></div></div><div class="amt"><b>${units(t.balance, t.decimals)}</b></div></div>`).join('')}${h.total > h.tokens.length ? `<div class="muted">and ${fmt(h.total - h.tokens.length)} more that were moved longer ago</div>` : ''}</div></section>`;

/* ---------- contracts ---------- */
const showBytes = (h, text) => !h ? '<span class="muted">nothing</span>'
  : `${h.length === 16 ? `${fmt(BigInt.asUintN(64, BigInt('0x' + h.match(/../g).reverse().join(''))).toString())} ` : ''}${text ? `“${esc(text)}” ` : ''}<span class="mono muted">0x${esc(h)}</span>`;
const how = {link: (a) => who(a), block: (h) => blk(h)};
/** Bytes by name, if the contract says how to read them; else as they are. */
const byName = (fields, hex, text) => {
  const r = fields && fields.length && hex && About.rows(fields, hex, how);
  return r ? `<div class="named">${r.map(([k, v]) => `<span class="muted">${k}</span><span>${v}</span>`).join('')}</div>` : showBytes(hex, text);
};
function contractTx(t, about) {
  const k = t.kind, m = About.method(about, k.type === 'call' ? k.method : '');
  if (k.type === 'set_admin') return `<section class="panel"><header><h2>Contract</h2></header>${kv([['New admin', k.admin ? who(k.admin) : 'Nobody. The code can never change again.']])}</section>`;
  if (!['deploy', 'call', 'upgrade'].includes(k.type)) return '';
  const r = t.receipt;
  const result = !r ? (t.pending ? '<span class="tag wait">Not run yet</span>' : '<span class="muted">This node did not keep the receipt.</span>')
    : r.ok ? '<span class="tag final">Succeeded</span>' : `<span class="tag bad">Failed</span> ${esc(r.error)}. <span class="muted">Nothing changed; only the fee was paid.</span>`;
  return `<section class="panel"><header><h2>What the contract did</h2></header>${kv([
    ['Result', result],
    k.type === 'call' ? ['Method', `<span class="mono">${esc(k.method)}</span>`] : [k.type === 'upgrade' ? 'New code' : 'Code', `${fmt(k.code_bytes)} bytes of WebAssembly <span class="muted mono">${esc(k.code_hash)}</span>`],
    k.type === 'deploy' && ['Upgrades', k.admin ? 'Allowed, by ' + who(k.admin) : 'None. The code can never change.'],
    m && m.text && ['The contract says', esc(m.text)],
    ['Input', byName(m && m.args, k.input)],
    r && r.ok && ['Answer', byName(m && m.returns, r.return, r.return_text)],
    r && r.events.length && ['Events', r.events.map((e) => `<div>${esc(e.topic_text || e.topic)} <span class="mono muted">0x${esc(e.data)}</span></div>`).join('')],
    ['Gas', `${r ? fmt(r.gas_used) + ' used of ' : ''}${fmt(k.gas)} paid for`]])}</section>`;
}
/** What a contract says it can do: reading is free and happens here, changing something needs a key and so the wallet. */
function methodsCard(c) {
  const ms = c.about.methods.filter((m) => m.name !== 'init' && m.name !== 'migrate');
  const one = (m) => {
    const i = ms.indexOf(m), needs = m.args.map((f) => esc(About.plain(f.name).toLowerCase())).join(', ');
    return `<details class="meth" id="m-${esc(m.name)}"><summary><b>${esc(About.plain(m.name))}</b>${m.text ? ` <span class="muted">${esc(m.text)}</span>` : ''}</summary>
    ${m.writes ? `<p>${needs ? `It needs: ${needs}. ` : ''}<a href="/wallet#contract-${esc(c.address)}-${esc(m.name)}">Do it in the wallet</a></p>`
    : `<form data-i="${i}">${About.inputs(m, `m${i}-`)}<button class="btn">Read for free</button></form><div class="answer" id="m${i}-out" role="status"></div>`}</details>`;
  };
  const reads = ms.filter((m) => !m.writes), writes = ms.filter((m) => m.writes);
  return `<section class="panel"><header><h2>What it can do</h2><span class="muted">${c.known ? '' : "in the contract's own words, which nobody has checked"}</span></header>
    ${c.about.text ? `<p class="says">${esc(c.about.text)}</p>` : ''}
    ${reads.length ? `<h3>Look something up</h3>${reads.map(one).join('')}` : ''}${writes.length ? `<h3>Change something</h3>${writes.map(one).join('')}` : ''}</section>`;
}
/** The forms of a contract's page. To be called when they stand in the page, not before: a page may appear with a delay. */
function wireContract(c) {
  const ask = async (out, method, input, show) => {
    try {
      const r = await api('/api/view', {method: 'POST', body: JSON.stringify({contract: c.address, method, input: input()})});
      out.innerHTML = r.ok ? show(r) : `<span class="tag bad">Failed</span> ${esc(r.error)}`;
    } catch (err) { out.innerHTML = `<span class="tag bad">Failed</span> ${esc(err.message)}`; if (err.field) $(err.field).focus(); }
  };
  const raw = $('cv');
  if (raw) raw.onsubmit = (e) => { e.preventDefault(); ask($('cv-out'), $('cv-m').value.trim(), () => $('cv-i').value.trim().replace(/^0x/, ''), (r) => `Answer: ${showBytes(r.return, r.return_text)}`); };
  if (!c.about) return;
  const ms = c.about.methods.filter((m) => m.name !== 'init' && m.name !== 'migrate');
  main.querySelectorAll('.meth form').forEach((f) => {
    const i = f.dataset.i, m = ms[i], out = $(`m${i}-out`);
    f.onsubmit = (e) => { e.preventDefault(); ask(out, m.name, () => About.gather(m, `m${i}-`), (r) => byName(m.returns, r.return, r.return_text)); };
    if (!m.args.length) f.parentElement.addEventListener('toggle', (e) => { if (e.target.open && !out.innerHTML) f.requestSubmit(); }); // nothing to fill in
  });
}
function contractCard(c) {
  return `${c.about ? methodsCard(c) : ''}<section class="panel"><header><h2>Contract</h2></header>${kv([
    ['Public key', 'None. Only the contract\'s own code can move its coins.'],
    ['Made by', `${who(c.deployer)} in block ${blk(c.deployed_at)}`],
    ['Who can change the code', c.admin ? who(c.admin) : 'Nobody'],
    ['Code', `${fmt(c.code_bytes)} bytes of WebAssembly${c.upgraded_at ? `, replaced in block ${blk(c.upgraded_at)}` : ''} <span class="muted mono">${esc(c.code_hash)}</span>`],
    ['Source', c.known ? `The same code as the example <span class="mono">${esc(c.known.name)}</span> in Hilbr ${esc(c.known.version)}, contracts/examples${c.admin ? '. Its admin can replace it' : ''}` : '<span class="muted">Unknown to this node. Whoever made it can publish the source, and anybody can compare: contracts/SOURCE_CHECK.md</span>'],
    ['Storage', c.storage_listed === false ? 'Not listed by this node' : `${plural(c.storage_entries, 'entry', 'entries')}, ${fmt(c.storage_bytes)} bytes${c.deposit ? `. ${inCoins(c.deposit)} of deposits are kept for it` : ''}${c.storage.slice(0, 20).map((x) => `<div class="mono">${esc(x.key_text || x.key)} = ${esc(x.value)}</div>`).join('')}${c.storage_entries > 20 ? `<div class="muted">and ${fmt(c.storage_entries - 20)} more</div>` : ''}`]])}
  ${c.about ? '' : `<form class="ask" id="cv"><input id="cv-m" placeholder="Method, for example name" spellcheck="false" autocomplete="off" aria-label="Method"><input id="cv-i" placeholder="Input as hex, if it needs one" spellcheck="false" autocomplete="off" aria-label="Input"><button class="btn">Read for free</button></form>
  <div class="answer" id="cv-out" role="status"></div>`}</section>`;
}
function stateTag(s) {
  if (s === 'active') return '<span class="tag final">Active</span>';
  if (s === 'JAILED') return '<span class="tag wait" title="It was away too long and must ask to come back">Jailed</span>';
  if (s && s.startsWith('SLASHED')) return '<span class="tag bad" title="It signed two different things and lost its stake">Slashed</span>';
  return `<span class="tag plain">${esc(s)}</span>`;
}

/* ---------- which page ---------- */
let routeToken = 0, shown = null;
let touched = null; // the mark beside the link that was followed: on the next page it grows into the big one
async function route() {
  const token = ++routeToken;
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const name = parts[0] || 'home', moved = shown !== raw;
  const same = moved && shown !== null && shown.split('?')[0] === path; // the same page, asked for something else: stay where the list is
  const page = Object.hasOwn(pages, name) && pages[name];
  if (moved) later = null;
  const asked = $('q').value; // what is typed from here on belongs to the visitor, not to the page that is being fetched
  let got;
  try {
    if (!status) await refreshTop(); // it says how many units a coin has: without it every amount would be wrong
    if (!status) throw new Error('This node does not answer');
    got = page ? await page(new URLSearchParams(qs || ''), parts[1]) : {stage: head('There is no such page', '<a href="#/">Go to the start</a>'), html: ''};
  } catch (e) {
    got = {stage: head('Not found', `${esc(sentence(e.message))} <a href="#/">Go to the start</a>`), html: ''};
  }
  if (token !== routeToken) return;
  const put = () => {
    const at = document.activeElement, held = at && at.closest('#page, #stage') ? at.id : ''; // who works with the keys stays on the button that was pressed
    document.querySelectorAll('#nav a[data-p]').forEach((a) => { const on = a.dataset.p === name; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const home = name === 'home', had = new Set(Array.from(main.querySelectorAll('[data-k]'), (x) => x.dataset.k));
    $('band').classList.toggle('home', home);
    $('tip').setAttribute('aria-level', home ? 1 : 2); // elsewhere the page has its own heading
    if (moved) { $('card').classList.add('hide'); if ($('q').value === asked) $('q').value = ''; }
    const note = !moved || $('q').value ? $('none') : null; // "nothing found" stays until the next page or search
    $('stage').innerHTML = got.stage || '';
    main.innerHTML = got.html;
    if (note) main.prepend(note);
    if (got.wire) got.wire();
    showTab();
    if (held) { const e = document.getElementById(held); if (e && document.activeElement !== e) e.focus({preventScroll: true}); }
    if (got.scene) got.scene(); else if (!home) { Chain.leave(); $('scene').innerHTML = ''; }
    if (same) { const l = $('list') || $('tabs'); if (l && l.getBoundingClientRect().top < 0) l.scrollIntoView({block: 'start'}); } else if (moved) window.scrollTo(0, 0); else if (had.size) main.querySelectorAll('[data-k]').forEach((x) => { if (!had.has(x.dataset.k)) x.classList.add('new'); });
    if (home && moved) refreshTop();
    if (name === 'faucet') wireFaucet();
  };
  const soft = moved && !same && shown !== null && document.startViewTransition && !document.hidden && !got.scene && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  shown = raw;
  if (soft) {
    const from = touched; touched = null;
    if (from && document.contains(from)) from.style.viewTransitionName = 'stone';
    const t = document.startViewTransition(() => {
      if (from) from.style.viewTransitionName = '';
      put();
      const big = from && (parts[0] === 'address' ? $('stage').querySelector('.stage>.mark') : null);
      if (big) { big.style.viewTransitionName = 'stone'; t.finished.finally(() => { big.style.viewTransitionName = ''; }); }
    });
    t.ready.catch(() => {}); t.finished.catch(() => {});
  } else put();
  const title = {blocks: 'Blocks', txs: 'Transactions', tokens: 'Tokens', accounts: 'Addresses', validators: 'Validators', faucet: 'Free test coins', block: 'Block ' + parts[1], tx: 'Transaction ' + short(parts[1]), address: 'Address ' + short(parts[1])}[name];
  document.title = title ? `${title}, Hilbr` : 'Hilbr explorer';
}
const sentence = (t) => { t = String(t); return t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.'); };
document.addEventListener('click', (e) => { const a = e.target.closest('a[href^="#/address/"]'); touched = a && (a.querySelector('.mark') || a.parentElement.closest('.who, .end') && a.parentElement.closest('.who, .end').querySelector('.mark')); }, true);

/* a block under the pointer says what it is */
function card(e) {
  const a = e.target.closest && e.target.closest('.scene a'), c = $('card'), b = a && Chain.block(+a.dataset.i);
  if (!b) return c.classList.add('hide');
  c.innerHTML = `<b>Block ${fmt(b.height)}</b><span>${b.txs ? plural(b.txs, 'transaction') : 'No transactions'}, ${fmt(Math.ceil(b.bytes / 1024))} KB</span><span class="muted">${b.votes} of ${status ? status.validators : b.votes} signed, ${esc(ago(b.time))}</span><span class="who">${mark(b.proposer, 24)}<span>${esc(nameOf(b.proposer))}</span></span>`;
  c.classList.remove('hide');
  const r = a.getBoundingClientRect(), box = $('band').getBoundingClientRect(), w = c.offsetWidth, h = c.offsetHeight;
  const above = r.top - box.top - h - 12;
  c.style.left = Math.max(12, Math.min(box.width - w - 12, r.left - box.left + r.width / 2 - w / 2)) + 'px';
  c.style.top = (above > 8 ? above : Math.min(box.height - h - 8, r.bottom - box.top + 12)) + 'px';
}
if (matchMedia('(hover: hover)').matches) {
  // only when the pointer itself moves: a block that passes under a resting pointer opens nothing
  let on = null;
  $('scene').addEventListener('pointermove', (e) => { const a = e.target.closest('a'), h = a && a.getAttribute('href'); if (h !== on || $('card').classList.contains('hide')) { on = h; card(e); } });
}
$('scene').addEventListener('pointerleave', () => $('card').classList.add('hide'));
$('scene').addEventListener('focusin', card);
$('scene').addEventListener('focusout', () => $('card').classList.add('hide'));

function wireFaucet() {
  const f = $('fa'); if (!f) return;
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const a = $('fa-a').value.trim().toLowerCase();
    $('fa-out').textContent = 'Sending…';
    try {
      const r = await api('/api/faucet', {method: 'POST', body: JSON.stringify({address: a})});
      $('fa-out').innerHTML = `Sent ${coins(r.amount)}. They are final in a few seconds: <a href="#/address/${esc(a)}">see the address</a>.`;
    } catch (e) { $('fa-out').innerHTML = `<span class="tag bad">Not sent</span> ${esc(e.message)}`; }
  };
}
/* what is meant, while it is typed: blocks, names, tokens, and addresses and transactions seen lately */
const Hints = {
  list: [], at: -1, known: null, when: 0,
  async load() { // asked once in a while, and only by whoever searches
    if (this.known && Date.now() - this.when < 30000) return this.known;
    const [t, x, a] = await Promise.all([api('/api/tokens').catch(() => ({tokens: []})), api('/api/transactions?limit=100').catch(() => ({transactions: []})), api('/api/accounts').catch(() => ({accounts: []}))]);
    this.when = Date.now();
    const seen = new Set(a.accounts.map((y) => y.address)); for (const y of x.transactions) { seen.add(y.from); if (toOf(y.kind)) seen.add(toOf(y.kind)); }
    return this.known = {tokens: t.tokens, txs: x.transactions, addresses: [...seen]};
  },
  async find(text) {
    const q = text.trim().toLowerCase().replace(/^#/, ''), out = [];
    if (!q) return out;
    const n = /^\d[\d,]*$/.test(q) ? +q.replace(/,/g, '') : NaN;
    if (status && n <= status.height) out.push({href: `#/block/${n}`, what: 'Block', text: fmt(n)});
    const k = await this.load(), tag = (a) => mark(a, 24);
    for (const [a, name] of Object.entries(names)) if (name.toLowerCase().includes(q)) out.push({href: '#/address/' + a, what: 'Address', text: name, sub: short(a), pic: tag(a)});
    for (const t of k.tokens) if ([t.symbol, t.name].some((x) => x && x.toLowerCase().includes(q))) out.push({href: '#/address/' + t.address, what: 'Token', text: tokenName(t), sub: short(t.address), pic: mark(t.address, 24, true)});
    if (/^[0-9a-f]{3,64}$/.test(q)) {
      for (const a of k.addresses) if (a.startsWith(q)) out.push({href: '#/address/' + a, what: 'Address', text: nameOf(a), sub: names[a] ? short(a) : '', pic: tag(a)});
      for (const t of k.txs) if (t.id.startsWith(q)) out.push({href: '#/tx/' + t.id, what: 'Transaction', text: short(t.id), sub: typeName(t.kind)});
    }
    return out.slice(0, 7);
  },
  draw() {
    const box = $('hints'), q = $('q');
    box.innerHTML = this.list.map((h, i) => `<a role="option" id="hint-${i}" tabindex="-1" aria-selected="${i === this.at}" href="${h.href}">${h.pic || '<span class="nopic"></span>'}<span class="grow">${esc(h.text)}${h.sub ? ` <span class="muted mono">${esc(h.sub)}</span>` : ''}</span><span class="muted">${h.what}</span></a>`).join('');
    box.hidden = !this.list.length;
    q.setAttribute('aria-expanded', !box.hidden);
    if (this.at >= 0) q.setAttribute('aria-activedescendant', 'hint-' + this.at); else q.removeAttribute('aria-activedescendant');
    const r = $('search').getBoundingClientRect();
    Object.assign(box.style, {left: r.left + scrollX + 'px', top: r.bottom + scrollY + 6 + 'px', width: r.width + 'px'});
  },
  close() { this.asked = ''; this.list = []; this.at = -1; this.draw(); },
};
$('q').addEventListener('input', async () => {
  const text = Hints.asked = $('q').value, l = await Hints.find(text).catch(() => []);
  if (Hints.asked === text && document.activeElement === $('q')) { Hints.list = l; Hints.at = -1; Hints.draw(); }
});
$('q').addEventListener('keydown', (e) => {
  const n = Hints.list.length, by = {ArrowDown: 1, ArrowUp: -1}[e.key];
  if (e.key === 'Escape' && n) { e.preventDefault(); Hints.close(); }
  if (by && n) { e.preventDefault(); Hints.at = (Hints.at + by + n + (Hints.at < 0 && by < 0 ? 1 : 0)) % n; Hints.draw(); }
  if (e.key === 'Enter' && Hints.at >= 0) { e.preventDefault(); const to = Hints.list[Hints.at].href; Hints.close(); $('q').value = ''; $('q').blur(); location.hash = to; }
});
$('hints').addEventListener('pointerdown', (e) => e.preventDefault()); // the field keeps the focus until the click is done
$('hints').addEventListener('click', (e) => { if (e.target.closest('a')) { Hints.close(); $('q').value = ''; $('q').blur(); } });
$('q').addEventListener('blur', () => Hints.close());
addEventListener('resize', () => { if (Hints.list.length) Hints.draw(); });
let searches = 0;
$('search').onsubmit = async (ev) => {
  ev.preventDefault();
  const q = $('q').value.trim().replace(/^#/, '');
  Hints.close();
  if (!q) return;
  const mine = ++searches; // the answer to an older search is of no use any more
  try {
    const r = await api('/api/search/' + encodeURIComponent(q));
    if (mine !== searches) return;
    if ($('none')) $('none').remove();
    location.hash = `#/${r.kind}/${r.id}`;
    $('q').blur();
  } catch (e) {
    if (mine !== searches) return;
    const n = document.createElement('div');
    n.className = 'note bad'; n.id = 'none'; n.setAttribute('role', 'alert'); n.textContent = `Nothing found for “${q}”. Try a block number, a whole transaction id or a whole address.`;
    if ($('none')) $('none').remove();
    main.prepend(n); n.scrollIntoView({block: 'nearest'});
  }
};
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('q').focus(); }
  // on a block's page the arrow keys walk along the chain
  const at = /^#\/block\/(\d+)$/.exec(location.hash), by = {ArrowLeft: 1, ArrowRight: -1}[e.key];
  if (at && by && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
    const n = +at[1] + by;
    if (n >= 0 && status && n <= status.height) { e.preventDefault(); location.hash = '#/block/' + n; }
  }
});

window.addEventListener('hashchange', route);
phone.addEventListener('change', () => { if (!Array.from(main.querySelectorAll('input'), (i) => i.value).join('')) route(); }); // turning a phone must not empty a form
$('stage').addEventListener('click', (e) => { if (e.target.id === 'live') { paused = !paused; route(); } });
$('skip').onclick = (e) => { e.preventDefault(); $('main').focus(); $('main').scrollIntoView(); }; // the address after # names a page here
(async () => {
  await Promise.all([refreshTop(), loadNames()]);
  route();
  let ticks = 0;
  let seen = '';
  const state = () => status && tip ? `${tip.height} ${status.mempool}` : '';
  const tick = async () => {
    if (!document.hidden) {
      const before = state();
      await refreshTop();
      if (++ticks % 15 === 0) loadNames();
      const [path, qs] = location.hash.replace(/^#\/?/, '').split('?'), name = path.split('/')[0] || 'home', old = (qs || '').includes('before');
      const list = name === 'home' || (name === 'txs' && !old); // these show what waits, so they also move between blocks
      const live = (list && !(name === 'txs' && paused)) || (name === 'blocks' && !old) || name === 'validators' || (name === 'tx' && $('stage').textContent.includes('Not final yet')) || (name === 'block' && $('stage').textContent.includes('the newest block'));
      const at = document.activeElement, busy = getSelection().toString() || (at.closest('#page, #stage, #scene') && !(at.id && at.tagName === 'BUTTON')); // `put` finds a button with a name again
      const now = state(), news = list ? now !== seen || now !== before : now.split(' ')[0] !== before.split(' ')[0];
      if (live && now && news && !busy) { seen = now; await route(); }
    }
    setTimeout(tick, 1500);
  };
  setTimeout(tick, 1500);
})();
