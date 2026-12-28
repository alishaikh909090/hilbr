//! Launchpad: the list of the tokens that were launched (`launch`). It holds no coins and has no owner; it only remembers addresses.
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
    CallError, Reader, abort, call, caller, emit, get, get_u64, require, ret, set, set_u64, value,
};

/// Gas for the card of one token, so that one that is slow on purpose cannot keep the others off the page.
const CARD_GAS: u64 = 750_000;
const MOST_CARD: usize = 1_000;

fn key(n: u64) -> [u8; 9] {
    let mut k = [b't'; 9];
    k[1..].copy_from_slice(&n.to_be_bytes());
    k
}

#[unsafe(no_mangle)]
pub extern "C" fn init() {
    require(value() == 0, "this call takes no coins");
}

/// A contract calls this while it is being made. Returns its number.
#[unsafe(no_mangle)]
pub extern "C" fn register() {
    require(value() == 0, "this call takes no coins");
    Reader::new().done();
    let who = caller();
    // a contract that is calling cannot be called back, and the chain says so; a person's address is no contract at all
    require(
        call(&who, "card", &[], 0, 0) == Err(CallError::Reentrant),
        "only a contract can put itself on the list",
    );
    let mine = [&b"n"[..], &who].concat();
    require(get(&mine).is_none(), "it is on the list already");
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
        let card = call(&who, "card", &[], 0, CARD_GAS)
            .ok()
            .filter(|c| c.len() <= MOST_CARD)
            .unwrap_or_default();
        out.extend_from_slice(&n.to_le_bytes());
        out.extend_from_slice(&who);
        out.extend_from_slice(&(card.len() as u64).to_le_bytes());
        out.extend_from_slice(&card);
    }
    out[..8].copy_from_slice(&n.to_le_bytes());
    ret(&out);
}
