//! Cancelling individual operations with a generation counter.
//!
//! Each operation takes a snapshot of the current generation when it starts
//! and checks `is_cancelled(snapshot)` between units of work. `cancel()`
//! bumps the generation, which invalidates the snapshot held by every
//! in-flight operation: no shared reset is needed, and cancelling one
//! operation never touches another that started after the bump.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone)]
pub struct Cancellation {
    gen: Arc<AtomicU64>,
}

impl Cancellation {
    pub fn new() -> Self {
        Self { gen: Arc::new(AtomicU64::new(0)) }
    }

    /// Clone the handle; both copies share one generation counter.
    pub fn share(&self) -> Cancellation {
        Cancellation { gen: Arc::clone(&self.gen) }
    }

    /// Read the current generation to start an operation with.
    pub fn snapshot(&self) -> u64 {
        self.gen.load(Ordering::Relaxed)
    }

    /// Cancel every operation whose snapshot predates this call.
    pub fn cancel(&self) {
        self.gen.fetch_add(1, Ordering::Relaxed);
    }

    /// True when the operation holding `snapshot` should stop.
    pub fn is_cancelled(&self, snapshot: u64) -> bool {
        self.gen.load(Ordering::Relaxed) != snapshot
    }
}

impl Default for Cancellation {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_snapshot_unchanged_until_cancel() {
        let c = Cancellation::new();
        let s = c.snapshot();
        assert!(!c.is_cancelled(s));
        c.cancel();
        assert!(c.is_cancelled(s));
        // An operation started after the bump stays uncancelled
        let s2 = c.snapshot();
        assert!(!c.is_cancelled(s2));
    }

    #[test]
    fn test_share_sees_cancels() {
        let c = Cancellation::new();
        let shared = c.share();
        let s = c.snapshot();
        shared.cancel();
        assert!(c.is_cancelled(s));
    }
}
