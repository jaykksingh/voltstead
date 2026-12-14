//! Voltstead model: colony and grid state, the deterministic sample colony
//! generator, the data behind each screen, and a stable JSON writer.
//!
//! Status: the grid numbers are sample values from a fixed flow pattern. The
//! AC power-flow, dispatch and frequency solvers are planned work.

pub mod build;
pub mod checksum;
pub mod colony;
pub mod curves;
pub mod history;
pub mod json;
pub mod rng;
pub mod screens;

pub use checksum::colony_checksum;
pub use colony::{Colony, DEFAULT_SEED};
pub use json::Json;
pub use rng::SplitMix64;
