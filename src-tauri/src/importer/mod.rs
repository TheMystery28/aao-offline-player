//! Import, export, and plugin setup for cases.
//!
//! Cases arrive as `.aaocase` ZIPs or `aaoffline` directories, and this module
//! brings them in and packages them back into ZIPs for sharing. It also handles
//! installing AAO player plugins and scoping where they apply.

mod shared;
pub use shared::*;

pub(crate) mod aaoffline_helpers;

mod aaoffline;
pub use aaoffline::*;

mod saves;
pub use saves::*;

mod plugins_utils;
pub use plugins_utils::*;

mod plugins_global;
pub use plugins_global::*;

mod plugins_case;
pub use plugins_case::*;

mod case_import;
pub use case_import::*;

mod case_export;
pub use case_export::*;

#[cfg(test)]
mod tests;
