//! The launched token that is its own market, and the list it stands on: known numbers, every refusal, the first minute, long random use compared with a
//! model that counts another way, and that the market can always pay for everything that is out.
use crate::crypto::Address;
use crate::local::{Input, Local};
use crate::vm::Receipt;

const LAUNCH: &[u8] = include_bytes!("../contracts/build/launch.wasm");
const PAD: &[u8] = include_bytes!("../contracts/build/launchpad.wasm");
const COIN: u64 = 1_000_000;
const ALL: u64 = 1_000_000_000_000_000;
const VIRTUAL: u64 = 30_000 * COIN;
const ANY: u64 = u64::MAX;
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nnot really";
const MARKET: Address = *b"the-market-holds-these-tokens---";

fn born(pad: &Address, name: &str, words: &str, picture: &[u8]) -> Input {
    (Input::new().address(pad))
        .u64(name.len() as u64)
        .u64(words.len() as u64)
        .text(name)
        .text(words)
        .bytes(picture)
}
/// A chain with the list and one token on it, made by alice, whose first minute is over.
fn start() -> (Local, Address, Address) {
    let mut c = Local::with_protocol(6);
    let pad = c.deploy("alice", PAD, Input::new()).unwrap();
    let t = (c.deploy("alice", LAUNCH, born(&pad, "CHAI Karak Chai", "Hot.", PNG))).unwrap();
    c.wait(60);
    (c, pad, t)
}
fn n8(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}
fn answer(r: &Receipt) -> u64 {
    assert!(r.ok, "{}", r.error);
    n8(&r.ret, 0)
}
/// coins, owed, earned, trades, volume, tokens in the market
fn market(c: &Local, t: Address) -> [u64; 6] {
    let v = c.view(t, "card", Input::new());
    assert!(v.ok, "{}", v.error);
    [32, 40, 48, 56, 64, 80].map(|at| n8(&v.ret, at))
}
fn has(c: &Local, t: Address, a: &Address) -> u64 {
    c.number(t, "balance_of", Input::new().address(a))
}
fn buy(c: &mut Local, who: &str, t: Address, coins: u64) -> Receipt {
    c.call(who, t, "buy", Input::new().u64(0).u64(ANY), coins)
}
fn sell(c: &mut Local, who: &str, t: Address, n: u64) -> Receipt {
    c.call(who, t, "sell", Input::new().u64(n).u64(0).u64(ANY), 0)
}
fn no(r: Receipt, why: &str) {
    assert!(!r.ok && r.error.contains(why), "{why:?}: {:?}", r.error);
}

#[test]
fn launch_known_numbers() {
    let (mut c, pad, t) = start();
    let (alice, bob) = (c.address("alice"), c.address("bob"));
    // the maker has none; all of it lies in the market, and there is no way to make more
    assert_eq!(has(&c, t, &alice), 0);
    assert_eq!(has(&c, t, &MARKET), ALL);
    assert_eq!(c.number(t, "total_supply", Input::new()), ALL);
    assert_eq!(market(&c, t), [0, 0, 0, 0, 0, ALL]);
    // 1,000 coins: 10 are the fee, 990 buy: 10^15 * 990 / 30,990
    let quote = c.number(t, "quote", Input::new().u64(0).u64(1_000 * COIN));
    let before = c.balance(&bob);
    let r = buy(&mut c, "bob", t, 1_000 * COIN);
    let got = answer(&r);
    assert_eq!(got, (ALL as u128 * 990 / 30_990) as u64);
    assert_eq!((got, has(&c, t, &bob)), (quote, quote));
    assert_eq!(
        market(&c, t),
        [995 * COIN, 5 * COIN, 5 * COIN, 1, 1_000 * COIN, ALL - got]
    );
    assert_eq!(c.balance(&t), 1_000 * COIN);
    assert!(before - c.balance(&bob) >= 1_000 * COIN);
    let topics: Vec<_> = r.events.iter().map(|e| e.topic.as_slice()).collect();
    assert_eq!(topics, [&b"Transfer"[..], b"Trade"]);
    // the same with the next one costs more
    assert!(answer(&buy(&mut c, "carol", t, 1_000 * COIN)) < got);
    // back again: less than was paid
    let quote = c.number(t, "quote", Input::new().u64(1).u64(got));
    let back = answer(&sell(&mut c, "bob", t, got));
    assert_eq!(back, quote);
    assert!(back > 1_000 * COIN && back < 1_060 * COIN, "{back}"); // carol made it dearer meanwhile
    assert_eq!(has(&c, t, &bob), 0);
    // half of the fees is alice's, and it goes to her whoever asks
    let owed = market(&c, t)[1];
    let was = c.balance(&alice);
    assert_eq!(
        answer(&c.call("carol", t, "collect", Input::new(), 0)),
        owed
    );
    assert_eq!(c.balance(&alice), was + owed);
    no(
        c.call("carol", t, "collect", Input::new(), 0),
        "nothing to collect",
    );
    assert_eq!(c.balance(&t), market(&c, t)[0]);
    // the newest trades
    let v = c.view(t, "trades", Input::new()).ret;
    assert_eq!(v.len(), 3 * 73);
    assert_eq!((v[0], v[73], v[146], &v[1..33]), (0, 0, 1, &bob[..]));
    assert_eq!((n8(&v, 41), n8(&v, 146 + 41)), (1_000 * COIN, back));
    // the list has its card
    let p = c.view(pad, "page", Input::new().u64(ANY).u64(10)).ret;
    assert_eq!((n8(&p, 0), n8(&p, 8), &p[16..48]), (1, 1, &t[..]));
    let card = c.view(pad, "card", Input::new().address(&t)).ret;
    assert_eq!(&p[56..], &card[..]);
    assert_eq!(&card[..88], &c.view(t, "card", Input::new()).ret[..]);
    assert_eq!(
        (&card[..32], &card[112..]),
        (&alice[..], &b"CHAIKarak ChaiHot."[..])
    );
    assert_eq!(
        [88, 96, 104].map(|at| n8(&card, at)),
        [PNG.len() as u64, 4, 10]
    );
    let asked = |what: &str, a: &Address| c.view(pad, what, Input::new().address(a)).ret;
    assert_eq!(asked("picture", &t), PNG);
    for a in [&bob, &pad] {
        assert!(asked("card", a).is_empty() && asked("picture", a).is_empty());
    }
    // the token knows its names itself, as every token does
    for (what, is) in [("symbol", &b"CHAI"[..]), ("name", b"Karak Chai")] {
        assert_eq!(c.view(t, what, Input::new()).ret, is);
    }
    assert_eq!(c.view(t, "decimals", Input::new()).ret, [6]);
}

#[test]
fn launch_first_minute_costs_more() {
    let mut c = Local::with_protocol(6);
    let pad = c.deploy("alice", PAD, Input::new()).unwrap();
    let t = (c.deploy("alice", LAUNCH, born(&pad, "FAST Fast", "", b""))).unwrap();
    let since = n8(&c.view(t, "card", Input::new()).ret, 72);
    let ask = |c: &Local| c.number(t, "quote", Input::new().u64(0).u64(100 * COIN));
    let mut last = 0;
    for age in 0..64 {
        c.wait((since + age).saturating_sub(c.time()));
        // of 100 coins 1 is the fee, and 50 less a sixtieth of it for each second are kept
        let more = (100 * COIN * 60u64.saturating_sub(c.time() - since) * 50).div_ceil(6_000);
        let net = 99 * COIN - more;
        let want = (ALL as u128 * net as u128 / (VIRTUAL + net) as u128) as u64;
        assert_eq!(ask(&c), want, "after {age} s");
        assert!(want >= last);
        last = want;
    }
    // a program that buys at once and sells everything at once has lost its half, and the coins it lost are the market's
    let t = (c.deploy("alice", LAUNCH, self::born(&pad, "BOT Bot", "", b""))).unwrap();
    let n = answer(&buy(&mut c, "bob", t, 1_000 * COIN));
    let back = answer(&sell(&mut c, "bob", t, n));
    assert!(back < 530 * COIN, "{back}");
    assert_eq!(market(&c, t)[0] + market(&c, t)[1] + back, 1_000 * COIN);
}

#[test]
fn launch_refuses_what_makes_no_sense() {
    let (mut c, pad, t) = start();
    let bob = c.address("bob");
    let i = Input::new;
    no(
        c.call("bob", t, "buy", i().u64(0).u64(ANY), 0),
        "send the coins",
    );
    no(
        c.call("bob", t, "buy", i().u64(0).u64(ANY), 1),
        "fewer tokens",
    ); // all of it is the fee
    no(
        c.call("bob", t, "buy", i().u64(ALL).u64(ANY), COIN),
        "fewer tokens",
    );
    let h = c.height();
    no(
        c.call("bob", t, "buy", i().u64(0).u64(h - 1), COIN),
        "too late",
    );
    no(c.call("bob", t, "buy", i().u64(0), COIN), "too short");
    no(
        c.call("bob", t, "buy", i().u64(0).u64(ANY).u64(0), COIN),
        "extra input",
    );
    let n = answer(&buy(&mut c, "bob", t, 10 * COIN));
    no(sell(&mut c, "bob", t, n + 1), "insufficient token balance");
    no(
        sell(&mut c, "carol", t, 1_000 * COIN),
        "insufficient token balance",
    );
    no(sell(&mut c, "bob", t, 0), "above zero");
    no(sell(&mut c, "bob", t, 1), "fewer coins"); // worth less than the smallest part of a coin
    no(sell(&mut c, "bob", t, ANY), "too large");
    let sold = i().u64(n);
    no(
        c.call("bob", t, "sell", sold.clone().u64(11 * COIN).u64(ANY), 0),
        "fewer coins",
    );
    no(
        c.call("bob", t, "sell", sold.clone().u64(0).u64(3), 0),
        "too late",
    );
    no(
        c.call("bob", t, "sell", sold.u64(0).u64(ANY), 1),
        "takes no coins",
    );
    for m in ["init", "mint", "burn", "set_owner", "withdraw"] {
        assert!(!c.call("alice", t, m, i(), 0).ok, "{m}");
    }
    // nobody can move what is the market's
    let steal = i().address(&MARKET).address(&bob).u64(1);
    no(
        c.call("bob", t, "transfer_from", steal, 0),
        "more than the allowance",
    );
    // a person is not a token, and a token is listed once, by itself
    no(c.call("bob", pad, "register", i(), 0), "only a contract");
    assert_eq!(c.number(pad, "count", i()), 1);
    // making one
    let mut make = |name: &str, words: &str, picture: &[u8], pad: &Address| {
        c.deploy("bob", LAUNCH, born(pad, name, words, picture))
            .unwrap_err()
    };
    let long = "é".repeat(141);
    for (name, words, picture, why) in [
        ("CHAI", "", PNG, "a space and the name"),
        ("chai Chai", "", PNG, "A-Z and 0-9"),
        ("CHAI ", "", PNG, "1-32 bytes"),
        ("CHAI a\u{202e}b", "", PNG, "1-32 bytes"),
        ("CHAI Chai", long.as_str(), PNG, "280 bytes"),
        ("CHAI Chai", "", b"<svg onload=1>", "PNG, JPEG or WebP"),
        ("CHAI Chai", "", b"RIFFxxxxWAVE", "PNG, JPEG or WebP"),
    ] {
        let e = make(name, words, picture, &pad);
        assert!(e.contains(why), "{why:?}: {e}");
    }
    assert!(make("CHAI Chai", "", &[PNG, &[0; 4_096]].concat(), &pad).contains("too large"));
    assert!(make("CHAI Chai", "", PNG, &bob).contains("no launchpad at this address"));
    assert!(!make("CHAI Chai", "", PNG, &t).is_empty()); // a contract, but not a launchpad
    let half = born(&pad, "CHAI Chai", "", b"").0[..50].to_vec();
    assert!(
        c.deploy("bob", LAUNCH, i().bytes(&half))
            .unwrap_err()
            .contains("too short")
    );
    let bad = born(&pad, "CHAI Chai", "", b"").0;
    let mut bad: Vec<u8> = bad[..48].to_vec();
    bad[40] = 1;
    bad.extend_from_slice(b"CHAI Chai\xff");
    assert!(
        c.deploy("bob", LAUNCH, i().bytes(&bad))
            .unwrap_err()
            .contains("not text")
    );
    assert_eq!(c.number(pad, "count", i()), 1); // none of them is on the list
}

/// Contracts that are not ours on the list: one that puts itself there twice, one whose card never ends, one with a card that is much too large.
#[test]
fn launchpad_bears_bad_guests() {
    let (mut c, pad, _) = start();
    let guest = |card: &str, twice: bool| {
        let p: String = pad.iter().map(|b| format!("\\{b:02x}")).collect();
        let once = "(drop (call $call (i32.const 0) (i32.const 40) (i32.const 8) (i32.const 56) (i32.const 19) (i64.const 0) (i64.const 0)))";
        let check = "(if (call $call (i32.const 0) (i32.const 40) (i32.const 8) (i32.const 56) (i32.const 19) (i64.const 0) (i64.const 0)) (then (return)))";
        let again = if twice { once } else { "" };
        wat::parse_str(format!(
            r#"(module (import "env" "call" (func $call (param i32 i32 i32 i32 i32 i64 i64) (result i32)))
            (import "env" "set_return" (func $ret (param i32 i32)))
            (memory (export "memory") 1) (data (i32.const 0) "{p}") (data (i32.const 40) "register") (data (i32.const 56) "\03\00\00\00\00\00\00\00\00\00\00\00\00\00\00\00A B")
            (func (export "init") {check} {again}) (func (export "card") {card}))"#
        ))
        .unwrap()
    };
    let numbers = "(call $ret (i32.const 0) (i32.const 88))"; // as many as a token gives
    for (card, twice) in [
        (numbers, true),
        ("(loop (br 0))", false),
        ("(call $ret (i32.const 0) (i32.const 89))", false),
        ("unreachable", false),
    ] {
        c.deploy("bob", &guest(card, twice), Input::new()).unwrap();
    }
    assert_eq!(c.number(pad, "count", Input::new()), 5);
    let v = c.view(pad, "page", Input::new().u64(ANY).u64(10));
    assert!(v.ok, "{}", v.error);
    let (mut at, mut lens) = (8, vec![]);
    while at < v.ret.len() {
        let len = n8(&v.ret, at + 40);
        lens.push((n8(&v.ret, at), len));
        at += 48 + len as usize;
    }
    assert_eq!(&lens[..4], [(5, 0), (4, 0), (3, 0), (2, 88 + 24 + 2)]);
    assert!(lens[4].0 == 1 && lens[4].1 > 100); // the honest one is still there
}

/// The longest texts and the greatest numbers still fit into a card, six cards into a page, and a page into the gas of one question.
#[test]
fn launchpad_page_with_full_cards() {
    let mut c = Local::with_protocol(6);
    let pad = c.deploy("alice", PAD, Input::new()).unwrap();
    let (name, words) = (format!("ABCDEFGHIJ {}", "n".repeat(32)), "w".repeat(280));
    let picture = [PNG, &vec![7; 4_096 - PNG.len()][..]].concat();
    for _ in 0..8 {
        let input = born(&pad, &name, &words, &picture);
        let r = c.deploy_for("alice", LAUNCH, input, 4_000_000);
        println!(
            "launched with the longest of everything: {} gas",
            r.gas_used
        );
        assert!(r.ok, "{}", r.error);
        // what the wallet buys for it (`launchFor` in wallet-page.js), which has to leave something over
        let wallet = 2_100_000 + 125 * (name.len() + words.len() + picture.len()) as u64;
        assert!(r.gas_used + 200_000 < wallet);
        c.wait(60);
        buy(&mut c, "bob", r.contract.unwrap(), 100 * COIN);
    }
    let v = c.view(pad, "page", Input::new().u64(ANY).u64(ANY));
    assert!(v.ok, "{}", v.error);
    println!(
        "a page of six full cards: {} gas, {} bytes",
        v.gas_used,
        v.ret.len()
    );
    assert_eq!(
        (n8(&v.ret, 0), v.ret.len()),
        (3, 8 + 6 * (48 + 112 + 10 + 32 + 280))
    );
    let v = c.view(pad, "page", Input::new().u64(3).u64(10));
    assert_eq!(
        (n8(&v.ret, 0), v.ret.len()),
        (1, 8 + 2 * (48 + 112 + 10 + 32 + 280))
    );
}

/// Long random use against a model that never multiplies the way the contract does: it looks for the smallest amount that may stay in the market so that
/// coins times tokens does not get smaller. After every step the market could pay for everything that is out.
#[test]
fn launch_random_use_matches_the_model() {
    let mut x = 77_123u64;
    let mut pick = move |n: u64| {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        x % n
    };
    let (mut c, _, t) = start();
    let people = ["alice", "bob", "carol"];
    let mut have = [0u64; 3];
    let (mut coins, mut left, mut owed, mut volume, mut done, mut no) =
        (0u64, ALL, 0u64, 0u64, 0u64, 0);
    for step in 0..700 {
        let u = pick(3) as usize;
        match pick(10) {
            0..=4 => {
                let size = 10u64.pow(1 + pick(10) as u32);
                let give = 1 + pick(size);
                let fee = give.div_ceil(100);
                let net = give - fee;
                let k = (VIRTUAL + coins) as u128 * left as u128;
                let stay = k.div_ceil((VIRTUAL + coins + net) as u128) as u64;
                let out = left - stay;
                let least = out + (pick(8) == 0) as u64;
                let r = c.call(people[u], t, "buy", Input::new().u64(least).u64(ANY), give);
                assert_eq!(r.ok, out > 0 && least == out, "step {step}: {}", r.error);
                if r.ok {
                    assert_eq!(answer(&r), out, "step {step}");
                    have[u] += out;
                    left = stay;
                    coins += give - fee / 2;
                    owed += fee / 2;
                    volume += give;
                    done += 1;
                }
                no += !r.ok as u32;
            }
            5..=7 => {
                let give = match pick(4) {
                    0 => have[u],
                    1 => have[u] + 1,
                    _ => pick(have[u] + 2),
                };
                let k = (VIRTUAL + coins) as u128 * left as u128;
                let all = VIRTUAL + coins - k.div_ceil((left + give) as u128) as u64;
                let fee = all.div_ceil(100);
                let out = all - fee;
                let r = sell(&mut c, people[u], t, give);
                assert_eq!(
                    r.ok,
                    give > 0 && give <= have[u] && out > 0,
                    "step {step}: {}",
                    r.error
                );
                if r.ok {
                    assert_eq!(answer(&r), out, "step {step}");
                    have[u] -= give;
                    left += give;
                    coins -= out + fee / 2;
                    owed += fee / 2;
                    volume += out;
                    done += 1;
                }
                no += !r.ok as u32;
            }
            8 => {
                let r = c.call(people[u], t, "collect", Input::new(), 0);
                assert_eq!(r.ok, owed > 0, "step {step}");
                owed = 0;
            }
            _ => {
                // giving some away, sometimes to the market, which only makes the rest worth more
                let (n, to) = (pick(have[u] / 9 + 2), pick(3) as usize);
                let a = if pick(4) == 0 {
                    MARKET
                } else {
                    c.address(people[to])
                };
                let r = c.call(people[u], t, "transfer", Input::new().address(&a).u64(n), 0);
                if r.ok {
                    have[u] -= n;
                    if a == MARKET {
                        left += n
                    } else {
                        have[to] += n
                    }
                }
            }
        }
        let m = market(&c, t);
        assert_eq!(
            [m[0], m[1], m[3], m[4], m[5]],
            [coins, owed, done, volume, left],
            "step {step}"
        );
        assert_eq!(c.balance(&t), coins + owed, "step {step}");
        for (i, p) in people.iter().enumerate() {
            assert_eq!(has(&c, t, &c.address(p)), have[i], "step {step}: {p}");
        }
        assert_eq!(have.iter().sum::<u64>() + left, ALL);
        // everything that is out, given back at once
        let out: u64 = have.iter().sum();
        let worth = (VIRTUAL + coins) as u128 * out as u128 / ALL as u128;
        assert!(worth <= coins as u128, "step {step}: {worth} for {coins}");
    }
    assert!(done > 250 && no > 40, "{done} done, {no} refused");
    // and really: all sell all, one after the other
    for (i, p) in people.iter().enumerate() {
        if have[i] > 0 {
            answer(&sell(&mut c, p, t, have[i]));
        }
    }
    let m = market(&c, t);
    assert_eq!(m[5], ALL);
    println!(
        "{done} trades, {no} refused; all sold back, {} coins are left over",
        m[0] as f64 / 1e6
    );
    assert_eq!(c.view(t, "trades", Input::new()).ret.len(), 7_300);
}

/// One person with as many coins as there can be, up and down again.
#[test]
fn launch_with_huge_numbers() {
    let (mut c, _, t) = start();
    let n = answer(&buy(&mut c, "bob", t, 990_000 * COIN));
    assert!(n > ALL / 100 * 96 && n < ALL);
    let m = answer(&buy(&mut c, "carol", t, 990_000 * COIN));
    assert!(m > 0 && n + m < ALL);
    let back = answer(&sell(&mut c, "bob", t, n)) + answer(&sell(&mut c, "carol", t, m));
    assert!(back < 1_980_000 * COIN && back > 1_920_000 * COIN, "{back}");
    let huge = c.view(t, "quote", Input::new().u64(0).u64(1 << 60));
    assert!(huge.ok && n8(&huge.ret, 0) < ALL, "{}", huge.error);
}

#[test]
fn launch_what_it_costs() {
    let (mut c, _, t) = start();
    let show = |what: &str, r: Receipt| {
        assert!(r.ok, "{what}: {}", r.error);
        println!("{what}: {} gas", r.gas_used);
        assert!(r.gas_used < 1_000_000, "{what}");
        r
    };
    show("first purchase", buy(&mut c, "bob", t, 50 * COIN));
    let r = show("purchase", buy(&mut c, "bob", t, 50 * COIN));
    show("sale", sell(&mut c, "bob", t, answer(&r)));
    show("collect", c.call("bob", t, "collect", Input::new(), 0));
    for (name, code) in [("launch", LAUNCH), ("launchpad", PAD)] {
        assert_eq!(crate::about::check(code), Vec::<String>::new(), "{name}");
    }
}
