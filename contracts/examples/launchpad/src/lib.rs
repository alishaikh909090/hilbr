//! Launchpad: the list of the tokens that were launched (`launch`). It holds no coins and has no owner; it remembers addresses, names and pictures.
//!
//! A contract puts itself on the list, in its own `init`. The list cannot see what code such a contract has: anybody can write one that says the same
//! and does something else. So **a page has to compare the code** (`/api/contract/<address>`, `code_hash`) with the one it knows before it shows a token
//! as one of these, and see that nobody can replace it (`admin`). `apps/launchpad` does both.
#![no_std]
qchain_sdk::setup!();
qchain_sdk::about!("../about.txt");
extern crate alloc;
use alloc::vec::Vec;
use qchain_sdk::{
    Address, CallError, Reader, abort, call, caller, emit, get, get_u64, require, ret, set,
    set_u64, value,
};

/// Gas for the card of one token, so that one that is slow on purpose cannot keep the others off the page.
const CARD_GAS: u64 = 750_000;
/// The numbers of a token: see `card` in `launch`.
const CARD: usize = 88;
const MOST_WORDS: usize = 280;
const MOST_PICTURE: usize = 4_096;

fn key(n: u64) -> [u8; 9] {
    let mut k = [b't'; 9];
    k[1..].copy_from_slice(&n.to_be_bytes());
    k
}

#[unsafe(no_mangle)]
pub extern "C" fn init() {
    require(value() == 0, "this call takes no coins");
}

/// Under one letter for each kind.
fn of(kind: u8, who: &Address) -> [u8; 33] {
    let mut k = [kind; 33];
    k[1..].copy_from_slice(who);
    k
}

/// A contract calls this while it is being made. Input: how many bytes the symbol and name have and how many the words (u64 each), then the symbol, a space,
/// the name, the words, and the picture (PNG, JPEG or WebP, or nothing). They are kept here and can never be changed. Returns its number.
#[unsafe(no_mangle)]
pub extern "C" fn register() {
    require(value() == 0, "this call takes no coins");
    let who = caller();
    // a contract that is calling cannot be called back, and the chain says so; a person's address is no contract at all
    require(
        call(&who, "card", &[], 0, 0) == Err(CallError::Reentrant),
        "only a contract can put itself on the list",
    );
    let mine = of(b'n', &who);
    require(get(&mine).is_none(), "it is on the list already");
    let mut r = Reader::new();
    let (name, words) = (r.u64() as usize, r.u64() as usize);
    let text = r.bytes(name).to_vec();
    let Some(gap) = text.iter().position(|c| *c == b' ') else {
        abort("give the symbol, a space and the name")
    };
    let (symbol, title) = (&text[..gap], &text[gap + 1..]);
    // the same rules as in `create` of the token library
    require(
        (1..=10).contains(&symbol.len())
            && symbol
                .iter()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()),
        "symbol must be 1-10 of A-Z and 0-9",
    );
    require(
        (1..=32).contains(&title.len())
            && core::str::from_utf8(title).is_ok_and(|s| !s.chars().any(qchain_token::hidden)),
        "name must be 1-32 bytes of printable text",
    );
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
        set(&of(b'p', &who), picture);
    }
    // the bytes of the picture, of the symbol, of the name (8 each), then symbol, name and words: the second half of a card
    let mut about = Vec::with_capacity(24 + name + words.len());
    for n in [picture.len(), gap, name - gap - 1] {
        about.extend_from_slice(&(n as u64).to_le_bytes());
    }
    for t in [symbol, title, &words] {
        about.extend_from_slice(t);
    }
    set(&of(b'a', &who), &about);
    let n = get_u64(b"count") + 1;
    set_u64(b"count", n);
    set_u64(&mine, n);
    set(&key(n), &who);
    emit(b"Launched", &[&who[..], &n.to_le_bytes()].concat());
    ret(&n.to_le_bytes());
}

#[unsafe(no_mangle)]
pub extern "C" fn count() {
    ret(&get_u64(b"count").to_le_bytes());
}

/// Everything a page shows of a token on the list: its numbers (88 bytes, see `card` in `launch`), the bytes of the picture, of the symbol, of the name (8 each),
/// then symbol, name and words. Nothing if the token does not give its numbers.
fn whole(who: &Address) -> Vec<u8> {
    let numbers = call(who, "card", &[], 0, CARD_GAS).unwrap_or_default();
    match get(&of(b'a', who)) {
        Some(about) if numbers.len() == CARD => [numbers, about].concat(),
        _ => Vec::new(),
    }
}
fn asked() -> Address {
    let mut r = Reader::new();
    let who = r.address();
    r.done();
    who
}

/// Input: the token (32 bytes).
#[unsafe(no_mangle)]
pub extern "C" fn card() {
    ret(&whole(&asked()));
}

/// Input: the token (32 bytes).
#[unsafe(no_mangle)]
pub extern "C" fn picture() {
    ret(&get(&of(b'p', &asked())).unwrap_or_default());
}

/// Input: a number, how many (u64 each). First the number where it stopped (8): the next page is the one before it, and at 1 or less there is none. Then for
/// each token: its number (8), its address (32), the length of its card (8), the card (0 bytes if it did not give one). The newest first, at most 6: a question to a node may use 5 million gas.
#[unsafe(no_mangle)]
pub extern "C" fn page() {
    let mut r = Reader::new();
    let (before, most) = (r.u64(), r.u64().min(6));
    r.done();
    let mut n = before.min(get_u64(b"count") + 1);
    let mut out = Vec::from([0; 8]);
    for _ in 0..most {
        if n <= 1 {
            break;
        }
        n -= 1;
        let who = get(&key(n))
            .and_then(|v| v.try_into().ok())
            .unwrap_or_else(|| abort("a number without a token"));
        let card = whole(&who);
        out.extend_from_slice(&n.to_le_bytes());
        out.extend_from_slice(&who);
        out.extend_from_slice(&(card.len() as u64).to_le_bytes());
        out.extend_from_slice(&card);
    }
    out[..8].copy_from_slice(&n.to_le_bytes());
    ret(&out);
}
