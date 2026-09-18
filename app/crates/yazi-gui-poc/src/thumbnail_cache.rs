//! Bounded thumbnail residency policy for the 5k-image phase-A probe.
//!
//! Texture allocation itself stays in GPUI. This model owns only opaque tokens
//! so it can prove capacity and directory-generation invalidation without
//! requiring a GPU in a unit test.

use std::collections::{HashMap, VecDeque};

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ThumbnailKey(pub u32);

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextureToken(pub u64);

#[allow(dead_code)]
#[derive(Debug)]
pub struct ThumbnailCache {
    capacity: usize,
    generation: u64,
    entries: HashMap<ThumbnailKey, TextureToken>,
    least_recent: VecDeque<ThumbnailKey>,
}

#[allow(dead_code)]
impl ThumbnailCache {
    pub fn new(capacity: usize) -> Self {
        assert!(capacity > 0, "thumbnail cache needs positive capacity");
        Self {
            capacity,
            generation: 0,
            entries: HashMap::new(),
            least_recent: VecDeque::new(),
        }
    }

    pub fn insert(&mut self, key: ThumbnailKey, texture: TextureToken) {
        if self.entries.contains_key(&key) {
            self.least_recent.retain(|existing| *existing != key);
        }
        self.entries.insert(key, texture);
        self.least_recent.push_back(key);
        while self.entries.len() > self.capacity {
            let stale = self
                .least_recent
                .pop_front()
                .expect("entry has recency key");
            self.entries.remove(&stale);
        }
    }

    pub fn leave_directory(&mut self) -> u64 {
        self.generation += 1;
        self.entries.clear();
        self.least_recent.clear();
        self.generation
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }
}

#[cfg(test)]
mod tests {
    use super::{TextureToken, ThumbnailCache, ThumbnailKey};

    #[test]
    fn five_thousand_images_never_exceed_texture_budget() {
        let mut cache = ThumbnailCache::new(128);
        for image in 0..5_000 {
            cache.insert(ThumbnailKey(image), TextureToken(image.into()));
            assert!(cache.len() <= 128);
        }
        assert_eq!(cache.len(), 128);
    }

    #[test]
    fn directory_switch_releases_all_resident_texture_tokens() {
        let mut cache = ThumbnailCache::new(8);
        for image in 0..8 {
            cache.insert(ThumbnailKey(image), TextureToken(image.into()));
        }
        let generation = cache.leave_directory();
        assert_eq!(generation, 1);
        assert_eq!(cache.len(), 0);
    }
}
