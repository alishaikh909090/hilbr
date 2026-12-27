//! Every contract test under the rules of protocol 6, and what only protocol 6 has.
pub const P: u32 = 6;
#[path = "contract_tests.rs"]
mod contract_tests;
#[path = "protocol6_tests.rs"]
mod protocol6_tests;
