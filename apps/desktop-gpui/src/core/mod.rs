#[cfg(feature = "gui")]
#[macro_export]
macro_rules! core_info {
    ($($t:tt)*) => {
        tracing::info!($($t)*)
    };
}

#[cfg(not(feature = "gui"))]
#[macro_export]
macro_rules! core_info {
    ($($t:tt)*) => {};
}

#[cfg(feature = "gui")]
#[macro_export]
macro_rules! core_debug {
    ($($t:tt)*) => {
        tracing::debug!($($t)*)
    };
}

#[cfg(not(feature = "gui"))]
#[macro_export]
macro_rules! core_debug {
    ($($t:tt)*) => {};
}

#[cfg(feature = "gui")]
#[macro_export]
macro_rules! core_warn {
    ($($t:tt)*) => {
        tracing::warn!($($t)*)
    };
}

#[cfg(not(feature = "gui"))]
#[macro_export]
macro_rules! core_warn {
    ($($t:tt)*) => {};
}

pub mod breadcrumbs;
pub mod capture;
pub mod compare;
pub mod context_pack;
pub mod db;
pub mod easter_eggs;
pub mod harness;
pub mod health;
pub mod integrity;
pub mod model;
pub mod session_marker;
pub mod settings;
pub mod store_cache;
pub mod store_init;
pub mod store_optimize;
pub mod timetravel;
pub mod write_bridge;
