//! Entry point for the AAO Offline Player backend.
//!
//! The crate carries the Tauri backend logic: case downloads, asset
//! management, and the local HTTP server that serves the player engine.

// Stops Windows release builds from opening an extra console window. DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Standard Rust entry point.
/// Hands all execution to `run` in the library crate.
fn main() {
    aao_offline_player_lib::run()
}
