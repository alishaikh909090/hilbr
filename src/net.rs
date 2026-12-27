//! Connections to other nodes: who may come in and how often, whom this node calls, and what is read for the node's one thread (`inbox`).
//! Nothing here is trusted before a handshake has proved a key, and a key alone proves nothing but that it is the same one again: anybody can
//! make a new one. So what counts for limits is the address a connection comes from, and whether the key is an active validator's.
use crate::api::limit_key;
use crate::crypto::{Address, Keypair, address_of};
use crate::inbox::{Door, Flow};
use crate::node::Ev;
use crate::outbox::outbox;
use crate::p2p::{self, Msg};
use crate::peers::{self, Book, Group, MAX_OUTBOUND, group};
use rand_core::{OsRng, RngCore};
use std::collections::HashMap;
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const MAX_INBOUND: usize = 128;
/// Inbound connections (including ones still in the handshake) one IP address may hold, so a
/// single host cannot take every inbound slot or make the node do many handshakes in parallel.
const MAX_INBOUND_PER_IP: usize = 8;
/// Inbound handshakes allowed per IP: a burst of HS_BURST, then one per HS_REFILL. The responder
/// does an ML-KEM encapsulation and an ML-DSA signature (~0.3 ms) for every valid first message, so
/// without a rate one host could keep a node busy signing. Loopback is exempt.
const HS_BURST: f64 = 6.0;
const HS_REFILL: Duration = Duration::from_secs(2);
/// At most this many inbound handshakes in progress at once, from all addresses together.
const MAX_CONCURRENT_HANDSHAKES: usize = 32;
/// One that takes longer than this has to go when somebody else comes and there is no room. On a good line it takes a few hundredths of a second.
const HS_USUAL: Duration = Duration::from_secs(1);
/// Between the handshakes of two strangers. Each costs about a millisecond of work.
const HS_APART: Duration = Duration::from_millis(10);
const BAN_TIME: Duration = Duration::from_secs(60);
/// So many banned identities from one address in STRIKES_IN, and the address is banned for that time.
const STRIKES: u32 = 3;
const STRIKES_IN: Duration = Duration::from_secs(600);
/// Large messages of strangers that are read at the same time: each takes up to 16 MB.
const BIG_AT_ONCE: usize = 4;

/// How many connections of each kind this process may hold, from the number of files it may have open.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limits {
    pub inbound: usize,
    handshakes: usize,
    pub http: usize,
}
/// Files a node needs for itself: the database, block log, state, output.
const OWN_FILES: usize = 48;
/// What all the connections and this node's own files need.
const WANTED_FILES: usize = 1024;

pub fn limits(files: usize) -> Limits {
    let left = files.saturating_sub(OWN_FILES + MAX_OUTBOUND);
    let handshakes = (left / 8).clamp(4, MAX_CONCURRENT_HANDSHAKES);
    let left = left.saturating_sub(handshakes);
    Limits {
        inbound: (left / 2).clamp(4, MAX_INBOUND),
        handshakes,
        http: (left / 2).clamp(4, crate::http::MAX_CONNECTIONS),
    }
}

/// The number of files this process may have open, raised to what a node wants if the system lets it.
#[cfg(unix)]
pub fn files() -> usize {
    let mut l = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: `l` is a valid `rlimit` that lives through both calls; they read or write nothing else
    unsafe {
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut l) != 0 {
            return 256;
        }
        if (l.rlim_cur as usize) < WANTED_FILES {
            let more = libc::rlimit {
                rlim_cur: (WANTED_FILES as libc::rlim_t).min(l.rlim_max),
                rlim_max: l.rlim_max,
            };
            if libc::setrlimit(libc::RLIMIT_NOFILE, &more) == 0 {
                l = more;
            }
        }
    }
    usize::try_from(l.rlim_cur).unwrap_or(usize::MAX)
}
/// Windows has no such limit for sockets.
#[cfg(not(unix))]
pub fn files() -> usize {
    WANTED_FILES
}

/// A crash must not write this process's memory, and with it the node's key, to a file.
#[cfg(unix)]
pub fn no_memory_file() {
    let none = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: `none` is a valid `rlimit` that lives through the call, which only reads it
    if unsafe { libc::setrlimit(libc::RLIMIT_CORE, &none) } != 0 {
        eprintln!("a crash may write this node's memory to a file: that limit could not be set");
    }
}
#[cfg(not(unix))]
pub fn no_memory_file() {}

/// Token bucket per IP for inbound handshakes.
#[derive(Default)]
struct HsLimiter {
    buckets: HashMap<IpAddr, (f64, Instant)>,
}
impl HsLimiter {
    fn allow(&mut self, ip: IpAddr, now: Instant) -> bool {
        if ip.is_loopback() {
            return true;
        }
        if self.buckets.len() > 50_000 {
            // forget hosts whose bucket has refilled anyway
            let full = HS_REFILL.mul_f64(HS_BURST);
            self.buckets
                .retain(|_, (_, t)| now.duration_since(*t) < full);
        }
        let (tokens, last) = self.buckets.entry(ip).or_insert((HS_BURST, now));
        let refill = now.duration_since(*last).as_secs_f64() / HS_REFILL.as_secs_f64();
        *tokens = (*tokens + refill).min(HS_BURST);
        *last = now;
        if *tokens >= 1.0 {
            *tokens -= 1.0;
            true
        } else {
            false
        }
    }
    /// There was no room, so nothing was done for this one: it may ask again. Without this, whoever comes from one address gets fewer chances in a
    /// crowd than the crowd does.
    fn give_back(&mut self, ip: IpAddr) {
        if let Some((tokens, _)) = self.buckets.get_mut(&ip) {
            *tokens = (*tokens + 1.0).min(HS_BURST);
        }
    }
}

/// Who may not come back for a while.
#[derive(Default)]
struct Bans {
    ids: HashMap<Address, Instant>,
    /// banned identities from an address, since when, and until when the address itself is banned
    ips: HashMap<IpAddr, (u32, Instant, Option<Instant>)>,
}
impl Bans {
    fn add(&mut self, id: Address, ip: IpAddr, now: Instant) {
        self.ids.retain(|_, until| *until > now);
        self.ids.insert(id, now + BAN_TIME);
        // a tunnel or proxy on this computer brings many people from one address
        if ip.is_loopback() {
            return;
        }
        (self.ips)
            .retain(|_, (_, at, until)| *at + STRIKES_IN > now || until.is_some_and(|u| u > now));
        let (n, at, until) = self.ips.entry(ip).or_insert((0, now, None));
        *n += 1;
        if *n >= STRIKES {
            (*n, *at, *until) = (0, now, Some(now + STRIKES_IN));
        }
    }
    fn id(&self, a: &Address, now: Instant) -> bool {
        self.ids.get(a).is_some_and(|t| *t > now)
    }
    fn ip(&self, ip: &IpAddr, now: Instant) -> bool {
        self.ips
            .get(ip)
            .is_some_and(|(_, _, u)| u.is_some_and(|u| u > now))
    }
}

/// Who comes in, best first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Trust {
    /// from this computer, from where an active validator was connected, or an address the operator named
    Known,
    /// a node has answered there
    Good,
    Stranger,
}
/// The lowest goes first. Of those that are trusted alike, whoever's group had no turn yet, then the one whose last turn was longest ago.
type Rank = (Trust, Option<Instant>);

/// A handshake in progress.
struct Coming {
    n: u64,
    begun: Instant,
    s: Arc<TcpStream>,
    group: Group,
    rank: Rank,
    /// it waits for its turn
    call: Option<Sender<()>>,
}
#[derive(Default)]
struct Hall {
    l: Vec<Coming>,
    /// when a group had its last turn
    turns: HashMap<Group, Instant>,
}
/// Handshakes in progress. The work for strangers is done for one after the other, `HS_APART`, so that no number of them takes more than a small part
/// of one processor or comes all at the same moment: with a thread for each at once, blocks stopped for up to three seconds (AUDIT_PREP F76).
#[derive(Default)]
struct Handshakes(Mutex<Hall>, Condvar);
impl Handshakes {
    /// Take a place, if need be that of a stranger that has tried too long or that ranks behind this one. False: there is none.
    /// A few places are only for those that are known.
    fn begin(&self, n: u64, s: &Arc<TcpStream>, ip: IpAddr, trust: Trust, most: usize) -> bool {
        let mut h = self.0.lock().unwrap();
        let group = group(ip);
        let rank = (trust, h.turns.get(&group).copied());
        let strangers = h.l.iter().filter(|x| x.rank.0 != Trust::Known).count();
        let room = match trust {
            Trust::Known => h.l.len() < most,
            _ => strangers < most - kept(most),
        };
        if !room {
            let others = || (h.l.iter().enumerate()).filter(|(_, x)| x.rank.0 != Trust::Known);
            // the first is the oldest
            let slow = others().find(|(_, x)| x.begun.elapsed() >= HS_USUAL);
            let last = || others().filter(|(_, x)| x.call.is_some() && x.rank > rank);
            let gone = slow.or_else(|| last().max_by_key(|(_, x)| x.rank));
            let Some(i) = gone.map(|(i, _)| i) else {
                return false;
            };
            // its thread ends when `call` is gone or the connection is
            let _ = h.l.remove(i).s.shutdown(Shutdown::Both);
        }
        h.l.push(Coming {
            n,
            begun: Instant::now(),
            s: s.clone(),
            group,
            rank,
            call: None,
        });
        true
    }
    /// Wait until it is this one's turn. False: it had to give its place to another.
    fn turn(&self, n: u64) -> bool {
        let (tx, rx) = channel();
        {
            let mut h = self.0.lock().unwrap();
            let Some(x) = h.l.iter_mut().find(|x| x.n == n) else {
                return false;
            };
            if x.rank.0 == Trust::Known {
                return true;
            }
            x.call = Some(tx);
        }
        self.1.notify_one();
        rx.recv().is_ok()
    }
    /// Call the one that ranks first, when there is one.
    fn call(&self) {
        let none = |h: &mut Hall| h.l.iter().all(|x| x.call.is_none());
        let mut h = self.1.wait_while(self.0.lock().unwrap(), none).unwrap();
        let next = h.l.iter_mut().filter(|x| x.call.is_some());
        let x = next.min_by_key(|x| x.rank).expect("one waits");
        let (call, group) = (x.call.take(), x.group);
        let _ = call.expect("it waits").send(());
        let now = Instant::now();
        h.turns.insert(group, now);
        if h.turns.len() > 50_000 {
            h.turns
                .retain(|_, t| now.duration_since(*t) < Duration::from_secs(600));
        }
    }
    fn end(&self, n: u64) {
        self.0.lock().unwrap().l.retain(|x| x.n != n);
    }
}
/// Of so many places for handshakes, or for connections beyond `Limits::inbound`, the ones that only the known get.
fn kept(handshakes: usize) -> usize {
    (handshakes / 4).max(1)
}

/// A number of places; whoever finds none waits.
struct Places(Mutex<usize>, Condvar);
struct Place<'a>(&'a Places);
impl Places {
    fn take(&self) -> Place<'_> {
        let mut n = self.0.lock().unwrap();
        while *n == 0 {
            n = self.1.wait(n).unwrap();
        }
        *n -= 1;
        Place(self)
    }
}
impl Drop for Place<'_> {
    fn drop(&mut self) {
        *self.0.0.lock().unwrap() += 1;
        self.0.1.notify_one();
    }
}

static NEXT_PID: AtomicU64 = AtomicU64::new(1);

/// Networking state shared between the node loop and connection threads.
pub struct Net {
    /// Who this node says it is to its peers: its key, but a key made for the occasion while it holds back after a restore.
    /// Peers keep one connection per identity. If the old machine still ran with this node's key, the two would push
    /// each other out, and this one would see too little of what the other signs.
    pub id: Mutex<Arc<Keypair>>,
    chain_id: u32,
    ev: Door<Ev>,
    /// keys of the peers the node has, and how many connections each has just now (kept by the node loop)
    pub online: Mutex<HashMap<Address, usize>>,
    pub book: Mutex<Book>,
    /// where active validators are or were connected from (kept by the node loop)
    pub homes: Mutex<HashMap<Address, IpAddr>>,
    bans: Mutex<Bans>,
    pub limits: Limits,
    inbound: Mutex<HashMap<IpAddr, usize>>,
    hs_limiter: Mutex<HsLimiter>,
    handshakes: Handshakes,
    big: Places,
    peers_txt: PathBuf,
}

impl Net {
    pub fn new(
        id: Arc<Keypair>,
        chain_id: u32,
        ev: Door<Ev>,
        book: Book,
        peers_txt: PathBuf,
        limits: Limits,
    ) -> Arc<Net> {
        Arc::new(Net {
            id: Mutex::new(id),
            chain_id,
            ev,
            online: Mutex::default(),
            book: Mutex::new(book),
            homes: Mutex::default(),
            bans: Mutex::default(),
            limits,
            inbound: Mutex::default(),
            hs_limiter: Mutex::default(),
            handshakes: Handshakes::default(),
            big: Places(Mutex::new(BIG_AT_ONCE), Condvar::new()),
            peers_txt,
        })
    }
    pub fn id(&self) -> Arc<Keypair> {
        self.id.lock().unwrap().clone()
    }
    pub fn ban(&self, id: Address, ip: IpAddr) -> Duration {
        (self.bans.lock().unwrap()).add(id, limit_key(ip), Instant::now());
        BAN_TIME
    }
    pub fn learn(&self, addr: &str, from: IpAddr) {
        (self.book.lock().unwrap()).learn(addr, from, OsRng.next_u64(), Instant::now());
    }
    pub fn share(&self, n: usize) -> Vec<String> {
        self.book.lock().unwrap().share(n, || OsRng.next_u64())
    }

    /// Take connections for as long as the program runs.
    pub fn listen(self: &Arc<Self>, l: TcpListener) {
        let net = self.clone();
        thread::spawn(move || {
            loop {
                net.handshakes.call();
                thread::sleep(HS_APART);
            }
        });
        let net = self.clone();
        thread::spawn(move || {
            for s in l.incoming() {
                let Ok(s) = s else {
                    // too many open files, mostly: it gets better when others leave, not by asking again at once
                    thread::sleep(Duration::from_millis(100));
                    continue;
                };
                net.come_in(s);
            }
        });
    }
    fn trust(&self, ip: IpAddr) -> Trust {
        if ip.is_loopback() || self.homes.lock().unwrap().values().any(|i| *i == ip) {
            return Trust::Known;
        }
        match self.book.lock().unwrap().at(ip) {
            Some(true) => Trust::Known,
            Some(false) => Trust::Good,
            None => Trust::Stranger,
        }
    }
    fn come_in(self: &Arc<Self>, s: TcpStream) {
        let Ok(from) = s.peer_addr() else { return };
        let (ip, now) = (limit_key(from.ip()), Instant::now());
        if self.bans.lock().unwrap().ip(&ip, now) || !self.hs_limiter.lock().unwrap().allow(ip, now)
        {
            return; // too many handshakes from this address lately
        }
        let trust = self.trust(ip);
        {
            // reserve the place HERE, before the thread begins: counting inside the new thread let a burst
            // of connections all pass the check before any of them was counted
            let mut m = self.inbound.lock().unwrap();
            // the node loop sends one away for each that is too many (`peers::who_goes`), so there are a few more for a moment
            let kept = match trust {
                Trust::Known => 0,
                _ => kept(self.limits.handshakes),
            };
            if m.values().sum::<usize>() + kept >= self.limits.inbound + self.limits.handshakes {
                return;
            }
            let n = m.entry(ip).or_insert(0);
            // local tools and local test networks; not reachable remotely
            if !ip.is_loopback() && *n >= MAX_INBOUND_PER_IP {
                return;
            }
            *n += 1;
        }
        let net = self.clone();
        let ran = thread::Builder::new().spawn(move || {
            net.serve(s, from, trust);
            net.left(ip);
        });
        if ran.is_err() {
            self.left(ip); // no more threads
        }
    }
    fn left(&self, ip: IpAddr) {
        let mut m = self.inbound.lock().unwrap();
        if let Some(n) = m.get_mut(&ip) {
            *n -= 1;
            if *n == 0 {
                m.remove(&ip);
            }
        }
    }
    fn serve(self: &Arc<Self>, s: TcpStream, from: SocketAddr, trust: Trust) {
        let (s, n) = (Arc::new(s), NEXT_PID.fetch_add(1, Ordering::Relaxed));
        let (ip, most) = (limit_key(from.ip()), self.limits.handshakes);
        if !self.handshakes.begin(n, &s, ip, trust, most) {
            // busy: drop the connection before doing any work for it
            return self.hs_limiter.lock().unwrap().give_back(ip);
        }
        let id = self.id();
        let turn = || {
            let yes = self.handshakes.turn(n);
            if !yes {
                self.hs_limiter.lock().unwrap().give_back(ip);
            }
            yes
        };
        let r = p2p::accept_when(s, &id, self.chain_id, turn);
        self.handshakes.end(n);
        match r {
            Ok((r, w, pk)) => {
                if address_of(&pk) != id.address() {
                    self.run(r, w, pk, from.ip(), None);
                }
            }
            // whoever has seen who this is and goes again (`connect_if`) did nothing wrong
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => {}
            Err(e) => println!("  handshake rejected: {e}"),
        }
    }

    /// Call the nodes of the address book for as long as the program runs.
    pub fn dial(self: &Arc<Self>) {
        let net = self.clone();
        thread::spawn(move || {
            let mut kept = Instant::now();
            loop {
                let due = {
                    let on = net.online.lock().unwrap();
                    (net.book.lock().unwrap()).due(
                        Instant::now(),
                        |a| on.contains_key(a),
                        || OsRng.next_u64(),
                    )
                };
                for a in due {
                    let (net2, a2) = (net.clone(), a.clone());
                    if thread::Builder::new()
                        .spawn(move || net2.call(&a2))
                        .is_err()
                    {
                        net.book.lock().unwrap().ended(&a, Instant::now());
                    }
                }
                if kept.elapsed() > Duration::from_secs(2) {
                    kept = Instant::now();
                    let lines = net.book.lock().unwrap().lines();
                    if let Some(l) = lines {
                        let _ = std::fs::write(&net.peers_txt, l); // only a help for the next start
                    }
                }
                thread::sleep(Duration::from_millis(250));
            }
        });
    }
    /// One call, and the connection if it becomes one.
    fn call(self: &Arc<Self>, addr: &str) {
        let at: SocketAddr = peers::valid(addr).expect("from the address book");
        let id = self.id();
        let (mut itself, mut who) = (false, None);
        let r = TcpStream::connect_timeout(&at, Duration::from_secs(5)).and_then(|s| {
            p2p::connect_if(s, &id, self.chain_id, |pk| {
                let a = address_of(pk);
                itself = a == id.address();
                who = Some(a);
                !itself && !self.online.lock().unwrap().contains_key(&a)
            })
        });
        let now = Instant::now;
        if itself {
            return self.book.lock().unwrap().myself(addr);
        }
        let banned = |a: &Address| self.bans.lock().unwrap().id(a, now());
        match (r, who) {
            (Ok(c), Some(who)) if !banned(&who) => {
                self.book.lock().unwrap().answered(addr, who, now());
                if let Some((r, w, pk)) = c {
                    self.run(r, w, pk, at.ip(), Some(addr));
                }
                self.book.lock().unwrap().ended(addr, now());
            }
            (r, _) => {
                // say when a protocol check failed (bad signature, bad KEM ciphertext, ...), not when nobody was there
                if let Err(e) = r
                    && e.kind() == std::io::ErrorKind::InvalidData
                {
                    println!("  handshake rejected (dialing {addr}): {e}");
                }
                let alone = self.online.lock().unwrap().is_empty();
                self.book.lock().unwrap().failed(addr, alone, now());
            }
        }
    }

    /// A connection from the end of its handshake to its own end.
    fn run(
        &self,
        mut r: p2p::Reader,
        mut w: p2p::Writer,
        pk: Vec<u8>,
        ip: IpAddr,
        called: Option<&str>,
    ) {
        if self
            .bans
            .lock()
            .unwrap()
            .id(&address_of(&pk), Instant::now())
        {
            return;
        }
        let seed = called.is_some_and(|a| self.book.lock().unwrap().is_seed(a));
        let pid = NEXT_PID.fetch_add(1, Ordering::Relaxed);
        let flow = Arc::new(Flow::default());
        flow.set_first(seed);
        let (tx, rx) = outbox();
        let up = Ev::Up {
            pid,
            tx,
            pk,
            dial: called.is_some(),
            seed,
            ip,
            flow: flow.clone(),
        };
        if self.ev.send_first(up).is_err() {
            return;
        }
        let writes = thread::Builder::new().spawn(move || {
            for m in rx {
                let sealed = w.seal(&m);
                drop(m); // old blocks take megabytes, and the other side may read slowly
                if sealed.and_then(|f| w.put(f)).is_err() {
                    break;
                }
            }
            w.close();
        });
        if writes.is_ok() {
            let mut node = false;
            loop {
                let first = flow.is_first();
                let most = if node || first {
                    usize::MAX
                } else {
                    p2p::MAX_CLIENT_FRAME
                };
                let Ok((msg, len)) = r.recv_max(most, |_| (!first).then(|| self.big.take())) else {
                    break;
                };
                node |= matches!(msg, Msg::Hello { .. });
                let t = flow.enter(len);
                if self
                    .ev
                    .send(Ev::In { pid, msg, len }, &flow, Some(t))
                    .is_err()
                {
                    break;
                }
            }
        }
        // after what it sent, which may be a last transaction
        let _ = self.ev.send(Ev::Down { pid }, &flow, None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handshake_rate_limit_per_ip() {
        let mut l = HsLimiter::default();
        let a: IpAddr = "203.0.113.7".parse().unwrap();
        let b: IpAddr = "203.0.113.8".parse().unwrap();
        let t0 = Instant::now();
        let n = (0..20).filter(|_| l.allow(a, t0)).count();
        assert_eq!(n, HS_BURST as usize, "burst only");
        assert!(l.allow(b, t0), "other addresses unaffected");
        assert!(!l.allow(a, t0 + HS_REFILL / 2));
        assert!(l.allow(a, t0 + HS_REFILL * 2));
        // two were due by then; and one that found no room does not count
        assert!(l.allow(a, t0 + HS_REFILL * 2) && !l.allow(a, t0 + HS_REFILL * 2));
        l.give_back(a);
        assert!(l.allow(a, t0 + HS_REFILL * 2) && !l.allow(a, t0 + HS_REFILL * 2));
        assert!((0..100).all(|_| l.allow("127.0.0.1".parse().unwrap(), t0)));
    }

    #[test]
    fn connections_fit_the_files() {
        assert_eq!(
            limits(WANTED_FILES),
            Limits {
                inbound: MAX_INBOUND,
                handshakes: MAX_CONCURRENT_HANDSHAKES,
                http: crate::http::MAX_CONNECTIONS
            }
        );
        for files in [150, 200, 256, 500, 900, 5000] {
            let l = limits(files);
            let all = OWN_FILES + MAX_OUTBOUND + l.inbound + l.handshakes + l.http;
            assert!(all <= files, "{files}: {l:?}");
            assert!(
                l.inbound >= 16 && l.handshakes >= 8 && l.http >= 16,
                "{files}: {l:?}"
            );
        }
    }

    #[test]
    fn bans() {
        let (t, mut b) = (Instant::now(), Bans::default());
        let (a, home): (IpAddr, IpAddr) =
            ("203.0.113.7".parse().unwrap(), "127.0.0.1".parse().unwrap());
        for k in 1..=5u8 {
            b.add([k; 32], home, t);
        }
        assert!(b.id(&[1; 32], t) && !b.id(&[9; 32], t) && !b.ip(&home, t));
        assert!(!b.id(&[1; 32], t + BAN_TIME));
        // a new key each time does not help for long
        b.add([10; 32], a, t);
        b.add([11; 32], a, t);
        assert!(!b.ip(&a, t));
        b.add([12; 32], a, t);
        assert!(b.ip(&a, t) && !b.ip(&a, t + STRIKES_IN));
        assert!(b.ids.len() == 8);
        b.add([13; 32], a, t + STRIKES_IN);
        assert!(b.ids.len() == 1 && !b.ip(&a, t + STRIKES_IN));
        // three in half an hour are no habit
        let mut b = Bans::default();
        for k in 0..6 {
            b.add([k; 32], a, t + STRIKES_IN * k as u32);
            assert!(!b.ip(&a, t + STRIKES_IN * k as u32));
        }
    }

    /// Handshakes that do nothing give their place to somebody else.
    #[test]
    fn the_longest_handshake_gives_way() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let open = || {
            let c = TcpStream::connect(l.local_addr().unwrap()).unwrap();
            (Arc::new(l.accept().unwrap().0), c)
        };
        let h = Handshakes::default();
        let from = |n: u8| IpAddr::from([20 + n, 0, 0, 1]);
        let s: Vec<_> = (0..5).map(|_| open()).collect();
        let begin = |n: usize, t| h.begin(n as u64, &s[n].0, from(n as u8), t, 4);
        for n in 0..3 {
            assert!(begin(n, Trust::Stranger));
        }
        assert!(!begin(3, Trust::Stranger), "they have just begun");
        // there is still a place for a validator, and it stays however long it takes
        assert!(begin(4, Trust::Known) && h.turn(4));
        thread::sleep(HS_USUAL);
        assert!(begin(3, Trust::Stranger));
        let mut b = [0];
        assert_eq!(
            std::io::Read::read(&mut &s[0].1, &mut b).unwrap(),
            0,
            "the first was closed"
        );
        h.end(1);
        let left: Vec<u64> = h.0.lock().unwrap().l.iter().map(|x| x.n).collect();
        assert_eq!(left, [2, 4, 3]);
        // the validator's is the oldest by now, and still no stranger gets its place
        h.end(2);
        assert!(begin(0, Trust::Stranger) && begin(1, Trust::Stranger));
        assert!(!begin(2, Trust::Good));
    }

    /// One after the other, and whoever keeps coming back does not go before somebody new.
    #[test]
    fn handshakes_take_turns() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let c = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let h = Arc::new(Handshakes::default());
        let (s, (tx, rx)) = (Arc::new(c), channel());
        let come = |n: u64, ip: [u8; 4], t| {
            if !h.begin(n, &s, ip.into(), t, 4) {
                return false;
            }
            let (h2, tx) = (h.clone(), tx.clone());
            thread::spawn(move || tx.send((n, h2.turn(n))).unwrap());
            let waits = |x: &Coming| x.n == n && x.call.is_some();
            while !h.0.lock().unwrap().l.iter().any(waits) {
                thread::yield_now();
            }
            true
        };
        let next = || {
            h.call();
            let (n, yes) = rx.recv().unwrap();
            h.end(n);
            (n, yes)
        };
        assert!(come(1, [20, 1, 0, 1], Trust::Stranger));
        assert_eq!(next(), (1, true));
        // the same network again, then two others and a node that has answered before
        assert!(come(2, [20, 1, 9, 9], Trust::Stranger));
        assert!(come(3, [20, 2, 0, 1], Trust::Stranger));
        assert!(come(4, [20, 1, 0, 1], Trust::Good));
        // all three places are taken: the one that has just had a turn gives way to somebody new, not to one like itself
        assert!(!come(5, [20, 1, 0, 1], Trust::Stranger));
        assert!(come(6, [20, 3, 0, 1], Trust::Stranger));
        assert_eq!(rx.recv().unwrap(), (2, false));
        assert_eq!([next(), next(), next()], [(4, true), (3, true), (6, true)]);
        assert!(!h.turn(77), "one that has no place");
    }
}
