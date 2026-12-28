//! A notice board: anybody writes, and tips go straight to the writer. The first app outside Hilbr's own pages (see README.md beside this).
//!
//! Storage: `n` how many posts there ever were; `p` and the number (8 bytes, big-endian): writer 32, time 8, tips 8, how often tipped 8, text.
#![no_std]
qchain_sdk::setup!();
qchain_sdk::about!("../about.txt");
extern crate alloc;
use alloc::vec::Vec;
use qchain_sdk::{
    Reader, abort, caller, emit, get, get_u64, remove as erase, require, ret, set, set_u64, time,
    transfer, value,
};

const MOST_BYTES: usize = 500;
/// Writer, time, tips, how often: what stands before the text.
const HEAD: usize = 56;

fn key(n: u64) -> [u8; 9] {
    let mut k = [b'p'; 9];
    k[1..].copy_from_slice(&n.to_be_bytes());
    k
}
fn number(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap_or_default())
}
/// A post that is there, or the end of the call.
fn find(n: u64) -> Vec<u8> {
    get(&key(n)).unwrap_or_else(|| abort("there is no such post"))
}

#[unsafe(no_mangle)]
pub extern "C" fn init() {
    require(value() == 0, "this call takes no coins");
}

#[unsafe(no_mangle)]
pub extern "C" fn post() {
    require(value() == 0, "this call takes no coins");
    let mut input = Reader::new();
    let text = input.rest();
    require(!text.is_empty(), "write something");
    require(text.len() <= MOST_BYTES, "at most 500 bytes");
    require(core::str::from_utf8(text).is_ok(), "this is not text");
    let n = get_u64(b"n") + 1;
    set_u64(b"n", n);
    let mut p = Vec::with_capacity(HEAD + text.len());
    p.extend_from_slice(&caller());
    p.extend_from_slice(&time().to_le_bytes());
    p.extend_from_slice(&[0; 16]);
    p.extend_from_slice(text);
    set(&key(n), &p);
    emit(b"Post", &[&n.to_le_bytes()[..], &caller()].concat());
    ret(&n.to_le_bytes());
}

#[unsafe(no_mangle)]
pub extern "C" fn tip() {
    let mut input = Reader::new();
    let n = input.u64();
    input.done();
    let coins = value();
    require(coins > 0, "send some coins along");
    let mut p = find(n);
    let writer: [u8; 32] = p[..32].try_into().unwrap_or_default();
    require(writer != caller(), "this post is your own");
    let (tips, times) = (number(&p, 40) + coins, number(&p, 48) + 1);
    p[40..48].copy_from_slice(&tips.to_le_bytes());
    p[48..56].copy_from_slice(&times.to_le_bytes());
    set(&key(n), &p); // all is written before any coin leaves
    require(transfer(&writer, coins), "the coins did not move");
    let event = [&n.to_le_bytes()[..], &caller(), &coins.to_le_bytes()].concat();
    emit(b"Tip", &event);
}

#[unsafe(no_mangle)]
pub extern "C" fn remove() {
    require(value() == 0, "this call takes no coins");
    let mut input = Reader::new();
    let n = input.u64();
    input.done();
    require(find(n)[..32] == caller(), "only its writer can do this");
    erase(&key(n));
    emit(b"Removed", &n.to_le_bytes());
}

#[unsafe(no_mangle)]
pub extern "C" fn count() {
    ret(&get_u64(b"n").to_le_bytes());
}

/// First the number where it stopped (8): the next page is the one before it, and at 1 or less there is none. Then for each post: number 8, length of what follows 8, then the post as it is stored. The newest first; at most 20, and only whole ones.
#[unsafe(no_mangle)]
pub extern "C" fn page() {
    let mut input = Reader::new();
    let (before, most) = (input.u64(), input.u64().min(20));
    input.done();
    let mut n = before.min(get_u64(b"n") + 1);
    let mut out = Vec::from([0; 8]);
    let (mut found, mut looked) = (0, 0);
    while n > 1 && found < most && looked < 40 {
        n -= 1;
        looked += 1;
        if let Some(p) = get(&key(n)) {
            out.extend_from_slice(&n.to_le_bytes());
            out.extend_from_slice(&(p.len() as u64).to_le_bytes());
            out.extend_from_slice(&p);
            found += 1;
        }
    }
    out[..8].copy_from_slice(&n.to_le_bytes());
    ret(&out);
}
