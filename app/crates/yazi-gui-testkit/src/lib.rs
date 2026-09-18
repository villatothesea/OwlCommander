//! Reusable fakes for engine/application contract tests.

use yazi_gui_engine::Location;
use yazi_gui_platform::{DeleteCapability, LocationCapabilities};

pub struct FixedCapabilities(pub DeleteCapability);

impl LocationCapabilities for FixedCapabilities {
    fn delete_capability(&self, _: &Location) -> DeleteCapability {
        self.0.clone()
    }
}
