#!/usr/bin/env python3
"""Connections from thousands of addresses, nearly all in /16 groups of their own (AUDIT_PREP "Thousands of addresses"). Root, Linux, two
CPU cores: the nodes run on the first, the attacker (examples/floodpool, at full speed) on the second, so that he takes no time from them, as
if he had a computer of his own. No node talks over 127.0.0.1, which is never limited and never sent away.

  L1. Handshakes from MANY addresses to all four validators. At least half of the usual blocks must come, memory stay below 400 MB.
  L2. Meanwhile a validator is stopped and started again: the others must take it back, and it must sign.
  L3. Meanwhile a new node comes from an address nobody knows. How long it takes to get in and to catch up is printed; it must within JOIN s.
  L4. The new node's only seed is real, and up to 1,500 strangers name 1,000 invented nodes each: it must catch up, and keep none of them.

usage: cargo build --release --examples && sudo python3 tests/many_peers.py
[MANY=1500] [WORKERS=500] [MODE=hold|churn] [JOIN=120] [ONLY=1 stops after L3] [B=<binary>] [I= and FLOOD=<the two examples>]"""
import os, re, subprocess, time
import livenet
from livenet import Net, ROOT, P, ok, finish

E = lambda n, d: os.environ.get(n, d)
I, FLOOD = E("I", ROOT + "/target/release/examples/intruder"), E("FLOOD", ROOT + "/target/release/examples/floodpool")
MANY, WORKERS, MODE, JOIN = int(E("MANY", "1500")), int(E("WORKERS", "500")), E("MODE", "hold"), int(E("JOIN", "120"))
os.sched_setaffinity(0, {0})  # and with it every node started below
SECS = 75 + JOIN
VAL, NEW = [f"223.{i}.0.1" for i in range(4)], "222.7.0.1"  # 222 and 223 are not among the attacker's
ADDRS = [f"{11 + i // 250}.{i % 250}.0.1" for i in range(MANY)]
have = set(re.findall(r"inet ([\d.]+)/", subprocess.run(["ip", "-4", "addr", "show", "dev", "lo"], capture_output=True, text=True).stdout))
subprocess.run(["ip", "-batch", "-"], input="".join(f"addr add {a}/32 dev lo\n" for a in [*VAL, NEW, *ADDRS] if a not in have), text=True, check=True)
# a call must not take one of the nodes' ports as its own
subprocess.run(["sysctl", "-w", "net.ipv4.ip_local_port_range=20000 65000"], stdout=subprocess.DEVNULL)


def attack(*cmd):
    p = subprocess.Popen(["taskset", "-c", "1", *map(str, cmd)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    livenet.running.add(p)
    return p


def mb(pid):
    try:
        return int(re.search(r"VmRSS:\s+(\d+)", open(f"/proc/{pid}/status").read())[1]) / 1024
    except (OSError, TypeError):
        return 0


def cpu(pid):
    f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()
    return (int(f[11]) + int(f[12])) / os.sysconf("SC_CLK_TCK")


def network(name):
    n = Net(name, "alice,faucet,w")
    n.go = lambda i: n.start(i, listen=f"0.0.0.0:{P+i}", external=f"{VAL[i]}:{P+i}", seeds=",".join(f"{VAL[j]}:{P+j}" for j in range(4) if j != i))
    for i in range(4):
        n.go(i)
    assert n.wait("first blocks", lambda: min(n.h(0), n.h(3)) >= 3), "no first blocks"
    return n


def rate(n, secs):
    h, t, c, top = n.h(0), time.time(), [cpu(n.p[i].pid) for i in range(4)], 0
    while time.time() < t + secs:
        top = max(top, *(mb(n.p[i].pid) for i in range(4)))
        time.sleep(0.5)
    d = time.time() - t
    return (n.h(0) - h) / d, top, sum(cpu(n.p[i].pid) - c[i] for i in range(4)) / d


def join(n, seed, secs):
    "seconds until the new node has a block, and until it has them all"
    t, first = time.time(), None
    n.start(50, key="w", listen=f"0.0.0.0:{P+50}", external=f"{NEW}:{P+50}", seeds=seed)
    while time.time() < t + secs:
        h = n.h(50)
        first = first or (time.time() - t if h > 0 else None)
        if h > 0 and h >= n.h(0) - 2:
            return first, time.time() - t
        time.sleep(0.5)
    return first, None


n = network("many")
calm, m0, c0 = rate(n, 20)
print(f"without an attack: {calm:.2f} blocks/s, {m0:.0f} MB, the four nodes use {100*c0:.0f}% of their core", flush=True)
f = attack(FLOOD, 7777, SECS, WORKERS, ",".join(str(P + i) for i in range(4)), MANY, MODE)
time.sleep(5)
got, top, c1 = rate(n, 30)
ok(got > calm / 2, f"L1 {MANY} addresses, {MODE}: {got:.2f} blocks/s, the nodes use {100*c1:.0f}% of their core")
ok(top < 400, f"L1 at most {top:.0f} MB")
n.stop(3)
time.sleep(3)
n.go(3)
back = n.wait("validator back", lambda: n.h(3) >= n.h(0) - 2 > 0, 30)
ok(back, "L2 a validator that starts again is taken back")
first, all_ = join(n, f"{NEW}:{P}", JOIN)
said = lambda x: "never" if x is None else f"after {x:.0f} s"
ok(all_ is not None, f"L3 a new node from an unknown address: first block {said(first)}, all of them {said(all_)}")
ok(all(n.p[i].poll() is None for i in range(4)), "all validators still run")
f.kill()
print("  the attacker did not end by himself" if f.returncode is None else "", flush=True)
for i in list(n.p):
    n.stop(i)
if E("ONLY", ""):
    finish("MANY PEERS")

m = network("many-book")
few = ADDRS[:1500]
m.start(50, key="w", listen=f"0.0.0.0:{P+50}", external=f"{NEW}:{P+50}", seeds=f"{NEW}:{P}")
time.sleep(1)
f = attack(I, "addresses", 7777, 50, 1, ",".join(f"{a}:{P+50}" for a in few))
ok(m.wait("caught up", lambda: m.h(50) >= m.h(0) - 2 > 0, 45), f"L4 the new node catches up though {len(few)} strangers name invented nodes")
f.wait()
book = [l for l in open(f"{m.d}/node-w/peers.txt").read().splitlines() if l and l[0] != "#"]
bad = [a for a in book if a.split(":")[0] not in [*VAL, NEW]]
ok(not bad, f"L4 no invented node in its address book ({len(bad)} of {len(book)})")
for i in list(m.p):
    m.stop(i)
finish("MANY PEERS")
