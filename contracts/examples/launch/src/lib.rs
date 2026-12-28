//! Launch: a token that is its own market. From its first block anybody can buy it from this contract with coins, and sell it back.
//!
//! - There are 1,000,000,000 of it, never more. All of them lie in the market at the start: its maker gets none, and buys like everybody else.
//! - The price is what lies in the market, as at `exchange`: coins times tokens never gets smaller. The market counts 30,000 coins that are not
//!   there (`NOT_THERE`), so that there is a price before the first purchase. They can never be paid out: everything ever sold, given back at once, is worth
//!   at most the coins that came in.
//! - Nobody can take the market's coins or tokens out: there is no method for it, no owner and no switch.
//! - 1 % of the coins of each trade is the fee: half is for the maker (`collect`), half stays in the market, for all who hold the token.
//! - A purchase in the first minute pays more, 50 % at the start and less each second. That stays in the market, too. It takes the gain from programs that buy
//!   everything before a person has read the name.
//!
//! What it cannot protect from:
//! - a token that nobody wants. The first buyers can sell to the later ones, and the last ones lose. The price is only what others pay.
//! - one person with many addresses, who buys much and sells it at once.
//! - the price moving between asking and buying. So every order says the least it accepts, and until which block it is good.
//! - copies: anybody can take the same name and picture. Only the address tells them apart.
//!
//! Do not send coins here with an ordinary payment: they would belong to nobody. Needs a chain of protocol 6 (it asks for the time).
#![no_std]
qchain_sdk::setup!();
qchain_sdk::about!("../about.txt");
qchain_token::standard_token!();
extern crate alloc;
use alloc::vec::Vec;
use qchain_sdk::{
    Address, Reader, abort, call, caller, emit, get, height, require, ret, set, time,
    transfer as pay, value,
};
use qchain_token as token;

const COIN: u64 = 1_000_000;
const DECIMALS: u64 = 6;
const SUPPLY: u64 = 1_000_000_000 * 1_000_000;
/// Coins the price counts that nobody ever paid in.
const NOT_THERE: u64 = 30_000 * COIN;
/// Holds what nobody has bought. An address is the hash of a public key, and nobody can find a key whose hash is this text.
const MARKET: Address = *b"the-market-holds-these-tokens---";
/// How long a purchase pays more, in seconds, and how much at the very start, in hundredths.
const EARLY: u64 = 60;
const EARLY_MOST: u64 = 50;
const MOST_WORDS: usize = 280;
const MOST_PICTURE: usize = 4_096;
/// The newest trades are kept for pages to draw.
const KEPT: u64 = 100;

/// What changes with a trade; one entry, so that a trade writes it once.
struct Now {
    /// coins of the market, all of which were paid in; NOT what the contract holds, so nobody can move the price by sending something
    coins: u64,
    /// the maker's part of the fees: not collected yet, and all of it since the start
    owed: u64,
    earned: u64,
    trades: u64,
    /// all coins that went in and out in trades
    volume: u64,
    /// when it was made; never changes, and stands here so that a trade reads one entry less
    born: u64,
}
fn number(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap_or_default())
}
impl Now {
    fn load() -> Now {
        let v = get(b"now").unwrap_or_else(|| abort("no market"));
        let n = |i: usize| number(&v, i * 8);
        Now {
            coins: n(0),
            owed: n(1),
            earned: n(2),
            trades: n(3),
            volume: n(4),
            born: n(5),
        }
    }
    fn bytes(&self) -> Vec<u8> {
        [
            self.coins,
            self.owed,
            self.earned,
            self.trades,
            self.volume,
            self.born,
        ]
        .map(u64::to_le_bytes)
        .concat()
    }
}
/// `a * b / c`, rounded down; aborts if it does not fit.
fn part(a: u64, b: u64, c: u64) -> u64 {
    match u64::try_from(a as u128 * b as u128 / c as u128) {
        Ok(n) => n,
        Err(_) => abort("the numbers are too large"),
    }
}
/// One in a hundred, rounded up, and the maker's half of it, rounded down.
fn fee(coins: u64) -> (u64, u64) {
    let all = coins.div_ceil(100);
    (all, all / 2)
}
/// What a purchase pays more now, for each hundred coins times `EARLY`.
fn early(now: &Now) -> u64 {
    let age = time().saturating_sub(now.born);
    EARLY.saturating_sub(age) * EARLY_MOST
}
/// Tokens for so many coins, and the maker's part. `left` is what the market has.
fn buying(now: &Now, left: u64, coins: u64) -> (u64, u64) {
    let (fee, maker) = fee(coins);
    let more = (coins as u128 * early(now) as u128).div_ceil(EARLY as u128 * 100) as u64;
    let Some(net) = coins.checked_sub(fee + more) else {
        return (0, 0);
    };
    (part(left, net, NOT_THERE + now.coins + net), maker)
}
/// Coins for so many tokens, and the maker's part.
fn selling(now: &Now, left: u64, tokens: u64) -> (u64, u64) {
    let Some(after) = left.checked_add(tokens) else {
        abort("the numbers are too large")
    };
    let all = part(NOT_THERE + now.coins, tokens, after);
    let (fee, maker) = fee(all);
    (all - fee, maker)
}
fn in_time(until: u64) {
    require(
        height() <= until,
        "too late: the order was only good until an earlier block",
    );
}
/// Writes the trade down: the state, the list of the newest, an event. `side` 0: bought, 1: sold.
fn done(mut now: Now, side: u8, coins: u64, tokens: u64, left: u64, maker: u64) {
    now.owed += maker;
    now.earned += maker;
    now.volume = now.volume.saturating_add(coins);
    let slot = [b'h', (now.trades % KEPT) as u8];
    now.trades += 1;
    set(b"now", &now.bytes());
    let mut t = Vec::with_capacity(73);
    t.push(side);
    t.extend_from_slice(&caller());
    // the last two are what the market has after it: with them a page can draw the price
    for n in [time(), coins, tokens, now.coins, left] {
        t.extend_from_slice(&n.to_le_bytes());
    }
    set(&slot, &t);
    emit(b"Trade", &t);
}

/// Deploy input: the launchpad it is listed at (32 bytes), how many bytes the symbol and name have and how many the words (u64 each), then these:
/// the symbol, a space, the name; the words; and all that is left is the picture (PNG, JPEG or WebP).
#[unsafe(no_mangle)]
pub extern "C" fn init() {
    token::no_coins();
    let mut r = Reader::new();
    let (pad, name, words) = (r.address(), r.u64() as usize, r.u64() as usize);
    let text = r.bytes(name).to_vec();
    let Some(gap) = text.iter().position(|c| *c == b' ') else {
        abort("give the symbol, a space and the name")
    };
    token::create(&text[..gap], &text[gap + 1..], DECIMALS);
    let words = r.bytes(words).to_vec();
    require(words.len() <= MOST_WORDS, "at most 280 bytes of words");
    require(
        core::str::from_utf8(&words).is_ok(),
        "the words are not text",
    );
    let picture = r.rest();
    require(picture.len() <= MOST_PICTURE, "the picture is too large");
    require(
        picture.is_empty()
            || picture.starts_with(b"\x89PNG\r\n\x1a\n")
            || picture.starts_with(b"\xff\xd8\xff")
            || (picture.starts_with(b"RIFF") && picture.get(8..12) == Some(b"WEBP")),
        "the picture must be PNG, JPEG or WebP",
    );
    if !picture.is_empty() {
        set(b"picture", picture);
    }
    set(b"words", &words);
    set(b"maker", &caller());
    let now = Now {
        coins: 0,
        owed: 0,
        earned: 0,
        trades: 0,
        volume: 0,
        born: time(),
    };
    set(b"now", &now.bytes());
    token::mint(&MARKET, SUPPLY);
    if call(&pad, "register", &[], 0, 0).is_err() {
        abort("the launchpad did not take it")
    }
}

/// Input: the fewest tokens, the last block (u64 each). The coins to spend come with the call. Returns the tokens.
#[unsafe(no_mangle)]
pub extern "C" fn buy() {
    let mut r = Reader::new();
    let (least, until) = (r.u64(), r.u64());
    r.done();
    in_time(until);
    let (coins, mut now, left) = (value(), Now::load(), token::balance(&MARKET));
    require(coins > 0, "send the coins you want to spend with the call");
    let (out, maker) = buying(&now, left, coins);
    require(out > 0 && out >= least, "fewer tokens than you asked for");
    let Some(n) = now.coins.checked_add(coins - maker) else {
        abort("the numbers are too large")
    };
    now.coins = n;
    token::move_tokens(&MARKET, &caller(), out);
    done(now, 0, coins, out, left - out, maker);
    ret(&out.to_le_bytes());
}

/// Input: tokens, the fewest coins, the last block (u64 each). No `approve` is needed. Returns the coins, which are paid at once.
#[unsafe(no_mangle)]
pub extern "C" fn sell() {
    token::no_coins();
    let mut r = Reader::new();
    let (tokens, least, until) = (r.u64(), r.u64(), r.u64());
    r.done();
    in_time(until);
    require(tokens > 0, "amount must be above zero");
    let (me, mut now, had) = (caller(), Now::load(), token::balance(&MARKET));
    let (out, maker) = selling(&now, had, tokens);
    require(out > 0 && out >= least, "fewer coins than you asked for");
    // never too few: see NOT_THERE above. If this were wrong, the call ends here and nothing has moved.
    let Some(left) = now.coins.checked_sub(out + maker) else {
        abort("the market has too few coins")
    };
    now.coins = left;
    token::move_tokens(&me, &MARKET, tokens);
    done(now, 1, out, tokens, had + tokens, maker);
    require(pay(&me, out), "the coins did not move");
    ret(&out.to_le_bytes());
}

/// Pays the maker's part of the fees to the maker. Anybody may call it; it can go nowhere else. Returns the coins.
#[unsafe(no_mangle)]
pub extern "C" fn collect() {
    token::no_coins();
    Reader::new().done();
    let mut now = Now::load();
    let owed = now.owed;
    require(owed > 0, "there is nothing to collect");
    now.owed = 0;
    set(b"now", &now.bytes());
    let maker: Address = maker();
    require(pay(&maker, owed), "the coins did not move");
    emit(b"Collected", &owed.to_le_bytes());
    ret(&owed.to_le_bytes());
}
fn maker() -> Address {
    get(b"maker")
        .and_then(|v| v.try_into().ok())
        .unwrap_or_else(|| abort("no market"))
}

/// Input: side (u64: 0 buys for coins, 1 sells tokens), amount (u64). Returns what it would pay out now.
#[unsafe(no_mangle)]
pub extern "C" fn quote() {
    let mut r = Reader::new();
    let (side, amount) = (r.u64(), r.u64());
    r.done();
    require(side <= 1, "the side must be 0 or 1");
    let (now, left) = (Now::load(), token::balance(&MARKET));
    let out = if side == 0 {
        buying(&now, left, amount).0
    } else {
        selling(&now, left, amount).0
    };
    ret(&out.to_le_bytes());
}

/// Everything a page shows of it: the maker (32), coins in the market, fees not collected, all fees, trades, volume, when it began, tokens in the market
/// (8 each), the bytes of the picture, of the symbol, of the name (8 each), then symbol, name and words.
#[unsafe(no_mangle)]
pub extern "C" fn card() {
    let mut v = maker().to_vec();
    v.extend_from_slice(&Now::load().bytes());
    v.extend_from_slice(&token::balance(&MARKET).to_le_bytes());
    let [symbol, name, words, picture] =
        [&b"symbol"[..], b"name", b"words", b"picture"].map(|k| get(k).unwrap_or_default());
    for n in [picture.len(), symbol.len(), name.len()] {
        v.extend_from_slice(&(n as u64).to_le_bytes());
    }
    for t in [symbol, name, words] {
        v.extend_from_slice(&t);
    }
    ret(&v);
}

#[unsafe(no_mangle)]
pub extern "C" fn picture() {
    ret(&get(b"picture").unwrap_or_default());
}

/// The newest trades, at most 100, the oldest of them first. 73 bytes each: 0 bought or 1 sold, who (32), then when, coins, tokens, and what the market had
/// after it of coins and of tokens (8 each).
#[unsafe(no_mangle)]
pub extern "C" fn trades() {
    let n = Now::load().trades;
    let mut v = Vec::with_capacity(73 * KEPT as usize);
    for i in n.saturating_sub(KEPT)..n {
        v.extend_from_slice(&get(&[b'h', (i % KEPT) as u8]).unwrap_or_default());
    }
    ret(&v);
}
