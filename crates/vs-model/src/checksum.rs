//! FNV-1a 64-bit checksum of the colony state.

use crate::colony::Colony;

pub fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xCBF2_9CE4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01B3);
    }
    h
}

/// Checksum over the canonical JSON of the colony, as 16 hex digits.
pub fn colony_checksum(c: &Colony) -> String {
    format!("{:016x}", fnv1a64(c.to_json().to_json_string().as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::colony::DEFAULT_SEED;

    #[test]
    fn fnv_reference_values() {
        assert_eq!(fnv1a64(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fnv1a64(b"a"), 0xaf63_dc4c_8601_ec8c);
        assert_eq!(fnv1a64(b"foobar"), 0x8594_4171_f739_67e8);
    }

    #[test]
    fn same_seed_same_checksum() {
        for seed in [0, 1, DEFAULT_SEED, 42, u64::MAX] {
            let a = colony_checksum(&Colony::generate(seed));
            let b = colony_checksum(&Colony::generate(seed));
            assert_eq!(a, b);
        }
    }

    #[test]
    fn different_seeds_differ() {
        let a = colony_checksum(&Colony::generate(1));
        let b = colony_checksum(&Colony::generate(2));
        assert_ne!(a, b);
    }

    #[test]
    fn same_actions_same_checksum() {
        let run = || {
            let mut c = Colony::generate(DEFAULT_SEED);
            c.advance(17);
            c.build_line("S2", "S5", 128.0).unwrap();
            c.advance(300);
            c.upgrade_line("L7").unwrap();
            colony_checksum(&c)
        };
        assert_eq!(run(), run());
    }
}
