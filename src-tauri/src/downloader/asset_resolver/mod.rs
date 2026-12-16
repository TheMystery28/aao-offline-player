//! Extracting asset URLs from AAO trial data.
//!
//! This module scans the `trial_data` JSON for fields that hold URLs to
//! images, audio, and other external assets.

mod helpers;
mod defaults;
mod extractors;
mod rewriter;

#[cfg(test)]
use helpers::*;
use extractors::*;
pub use defaults::{extract_default_sprite_assets, extract_default_place_assets};
pub use rewriter::rewrite_external_urls;

use serde_json::Value;
use std::collections::HashSet;

use super::default_data::DefaultData;
use super::{AssetRef, SitePaths};

/// Pull every asset URL out of the given trial data.
///
/// This is the main entry point for asset discovery. Dedicated extractors
/// look through the different sections of the trial data for URLs.
pub fn extract_asset_urls(
    trial_data: &Value,
    site_paths: &SitePaths,
    default_data: &DefaultData,
) -> Vec<AssetRef> {
    let mut assets: Vec<AssetRef> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    extract_profiles(&mut assets, &mut seen, trial_data, site_paths);
    extract_evidence(&mut assets, &mut seen, trial_data, site_paths);
    extract_places(&mut assets, &mut seen, trial_data, site_paths);
    extract_music(&mut assets, &mut seen, trial_data, site_paths);
    extract_sounds(&mut assets, &mut seen, trial_data, site_paths);
    extract_popups(&mut assets, &mut seen, trial_data, site_paths);
    extract_sprites_from_frames(&mut assets, &mut seen, trial_data, site_paths, default_data);
    extract_voices(&mut assets, &mut seen, site_paths);
    extract_psyche_locks(&mut assets, &mut seen, trial_data, site_paths);

    assets
}

/// Split assets into case-specific and shared/default groups.
///
/// - Case-specific assets go in `{case_dir}/assets/`.
/// - Shared/default assets go in the global `defaults/` cache.
pub fn classify_assets(assets: Vec<AssetRef>) -> (Vec<AssetRef>, Vec<AssetRef>) {
    let mut case_specific = Vec::new();
    let mut shared = Vec::new();

    for asset in assets {
        if asset.is_default {
            shared.push(asset);
        } else {
            case_specific.push(asset);
        }
    }

    (case_specific, shared)
}

#[cfg(test)]
mod tests;
