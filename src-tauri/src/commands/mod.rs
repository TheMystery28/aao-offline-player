//! Tauri commands available to the frontend.
//!
//! This module is the entry point for frontend-to-backend communication.
//! Commands live in submodules grouped by function (case management,
//! downloading, settings, and so on).
//!
//! Every command marked with `#[tauri::command]` is registered in `lib.rs`
//! and invoked from the frontend through `window.__TAURI__.core.invoke`.

pub mod game;
pub mod download;
pub mod cases;
pub mod saves;
pub mod collections;
pub mod settings;
pub mod dialogs;
pub mod import;
pub mod export;
pub mod library;
pub mod plugins;
