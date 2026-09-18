//! Pure platform interfaces. Windows COM types never cross this boundary.

use yazi_gui_engine::Location;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DeleteCapability {
    Recycle { restore: bool, empty: bool },
    Permanent { supported: bool },
    Unsupported { reason: String },
}

pub trait LocationCapabilities: Send + Sync {
    fn delete_capability(&self, location: &Location) -> DeleteCapability;
}
