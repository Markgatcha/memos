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

pub mod accuracy;
pub mod capture;
pub mod compare;
pub mod context_pack;
pub mod db;
pub mod easter_eggs;
pub mod export;
pub mod harness;
pub mod health;
pub mod model;
pub mod recall_audit;
pub mod recall_lab;
pub mod settings;
#[cfg(any(feature = "gui", test))]
pub(crate) mod similar;
pub mod single_instance;
pub mod startup_prefetch;
pub mod store_cache;
pub mod store_init;
pub mod store_optimize;
pub mod update_check;
pub mod write_bridge;
