//! Reusable fakes for engine/application contract tests.

use yazi_gui_engine::Location;
use yazi_gui_platform::{
    DeleteCapability, LocalShellCapability, LocationCapabilities, OperationCapabilities,
};

pub struct FixedCapabilities(pub DeleteCapability);

impl LocationCapabilities for FixedCapabilities {
    fn delete_capability(&self, _: &Location) -> DeleteCapability {
        self.0.clone()
    }
}

pub struct FixedOperationCapabilities {
    pub delete: DeleteCapability,
    pub shell: LocalShellCapability,
}

impl LocationCapabilities for FixedOperationCapabilities {
    fn delete_capability(&self, _: &Location) -> DeleteCapability {
        self.delete.clone()
    }
}

impl OperationCapabilities for FixedOperationCapabilities {
    fn local_shell_capability(&self, _: &Location) -> LocalShellCapability {
        self.shell
    }
}
