//! Commands that create and manage custom case collections.
//!
//! Collections group downloaded cases into logical units such as
//! "Fan-made Turnabouts" or "Justice For All Alternate Universe". They are
//! stored in their own JSON file inside the app data directory.

use tauri::State;

use crate::app_state::AppPaths;
use crate::collections as coll;
use crate::error::AppError;

/// List every defined collection.
///
/// Loads the collections store and returns all entries.
#[tauri::command]
pub fn list_collections(paths: State<'_, AppPaths>) -> Result<Vec<coll::Collection>, AppError> {
    let data_dir = &paths.data_dir;
    let data = coll::load_collections(data_dir);
    Ok(data.collections)
}

/// Create a fresh collection.
///
/// # Arguments
///
/// * `title` - Display title for the new collection.
/// * `items` - Initial case items to include.
///
/// # Returns
///
/// The new `Collection` object, with a generated unique ID.
#[tauri::command]
pub fn create_collection(
    paths: State<'_, AppPaths>,
    title: String,
    items: Vec<coll::CollectionItem>,
) -> Result<coll::Collection, AppError> {
    let data_dir = &paths.data_dir;
    let mut data = coll::load_collections(data_dir);
    let collection = coll::Collection {
        id: coll::generate_id(),
        title,
        items,
        created_date: coll::now_iso8601(),
    };
    data.collections.push(collection.clone());
    coll::save_collections(data_dir, &data)?;
    Ok(collection)
}

/// Update properties on an existing collection.
///
/// Only optional fields that were supplied get changed.
///
/// # Arguments
///
/// * `id` - Unique ID of the collection to update.
/// * `title` - Optional new title for the collection.
/// * `items` - Optional replacement for the entire items list.
///
/// # Returns
///
/// The collection after the update.
#[tauri::command]
pub fn update_collection(
    paths: State<'_, AppPaths>,
    id: String,
    title: Option<String>,
    items: Option<Vec<coll::CollectionItem>>,
) -> Result<coll::Collection, AppError> {
    let data_dir = &paths.data_dir;
    let mut data = coll::load_collections(data_dir);
    let coll = data
        .collections
        .iter_mut()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("Collection {} not found", id))?;
    if let Some(t) = title {
        coll.title = t;
    }
    if let Some(i) = items {
        coll.items = i;
    }
    let result = coll.clone();
    coll::save_collections(data_dir, &data)?;
    Ok(result)
}

/// Permanently delete a collection by ID.
///
/// This deletes only the collection record. Downloaded case files on disk
/// stay untouched.
///
/// # Errors
///
/// Returns an error when no collection has the given ID.
#[tauri::command]
pub fn delete_collection(
    paths: State<'_, AppPaths>,
    id: String,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    let mut data = coll::load_collections(data_dir);
    let len_before = data.collections.len();
    data.collections.retain(|c| c.id != id);
    if data.collections.len() == len_before {
        return Err(format!("Collection {} not found", id).into());
    }
    coll::save_collections(data_dir, &data)?;
    Ok(())
}

/// Fetch one collection by its ID.
///
/// # Errors
///
/// Returns an error when the collection isn't found.
#[tauri::command]
pub fn get_collection(
    paths: State<'_, AppPaths>,
    id: String,
) -> Result<coll::Collection, AppError> {
    let data_dir = &paths.data_dir;
    let data = coll::load_collections(data_dir);
    Ok(data.collections
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("Collection {} not found", id))?)
}

/// Append items to the end of an existing collection.
///
/// `update_collection` replaces the whole list, while this function keeps
/// the current items and adds the new ones after them.
///
/// # Returns
///
/// The collection after the update.
#[tauri::command]
pub fn add_to_collection(
    paths: State<'_, AppPaths>,
    id: String,
    items: Vec<coll::CollectionItem>,
) -> Result<coll::Collection, AppError> {
    let data_dir = &paths.data_dir;
    let mut data = coll::load_collections(data_dir);
    let coll = data
        .collections
        .iter_mut()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("Collection {} not found", id))?;
    coll.items.extend(items);
    let result = coll.clone();
    coll::save_collections(data_dir, &data)?;
    Ok(result)
}
