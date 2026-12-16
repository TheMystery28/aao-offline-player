//! De-duplicating assets and optimizing storage.
//!
//! This module offers content-based de-duplication: it keeps an index of
//! asset hashes to spot identical files across cases and promote them into
//! a shared `defaults/shared/` directory.

mod helpers;
pub use helpers::*;

mod index;
pub use index::*;

mod operations;
pub use operations::*;

mod optimize;
pub use optimize::*;

#[cfg(test)]
mod tests;
