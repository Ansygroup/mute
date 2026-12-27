//! Bounded cache: TTL + source fingerprint + byte ceiling + value-density
//! eviction. A stale fingerprint is a miss, never a wrong hit.

use std::collections::HashMap;

pub struct Entry {
    pub value: String,
    pub fingerprint: u64,
    pub inserted_at: u64,
    pub ttl_secs: u64,
    pub hits: u64,
}

pub struct Cache {
    map: HashMap<String, Entry>,
    pub byte_ceiling: usize,
    pub bytes: usize,
}

impl Cache {
    pub fn new(byte_ceiling: usize) -> Self {
        Self {
            map: HashMap::new(),
            byte_ceiling,
            bytes: 0,
        }
    }

    pub fn get(&mut self, key: &str, fingerprint: u64, now: u64) -> Option<String> {
        let stale = match self.map.get(key) {
            None => return None,
            Some(e) => e.fingerprint != fingerprint || now > e.inserted_at + e.ttl_secs,
        };
        if stale {
            let e = self.map.remove(key).unwrap();
            self.bytes -= e.value.len();
            return None;
        }
        let e = self.map.get_mut(key).unwrap();
        e.hits += 1;
        Some(e.value.clone())
    }

    pub fn put(&mut self, key: String, value: String, fingerprint: u64, now: u64, ttl_secs: u64) {
        if value.len() > self.byte_ceiling {
            return; // never admit an entry that alone busts the ceiling
        }
        if let Some(previous) = self.map.remove(&key) {
            self.bytes -= previous.value.len();
        }
        while self.bytes + value.len() > self.byte_ceiling {
            // Evict lowest value density: fewest hits per byte, earliest first.
            let victim = self
                .map
                .iter()
                .min_by(|a, b| {
                    let da = (a.1.hits as f64 + 1.0) / a.1.value.len().max(1) as f64;
                    let db = (b.1.hits as f64 + 1.0) / b.1.value.len().max(1) as f64;
                    da.partial_cmp(&db).unwrap()
                })
                .map(|(k, _)| k.clone());
            match victim {
                Some(k) => {
                    let e = self.map.remove(&k).unwrap();
                    self.bytes -= e.value.len();
                }
                None => break,
            }
        }
        self.bytes += value.len();
        self.map.insert(
            key,
            Entry {
                value,
                fingerprint,
                inserted_at: now,
                ttl_secs,
                hits: 0,
            },
        );
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }
}

/// FNV-1a fingerprint of source bytes; changes when the source changes.
pub fn fingerprint(data: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in data {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}
