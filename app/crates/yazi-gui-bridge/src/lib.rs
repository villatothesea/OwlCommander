//! Application-facing DTO bridge. It owns request generations and rejects
//! stale/cancelled provider events before any UI reducer can observe them.

use std::{collections::BTreeSet, sync::Arc};
use yazi_gui_engine::{
    Entry, FileEngine, ListEvent, ListRequest, Location, LocationRevision, RequestId,
};
use yazi_gui_platform::{DeleteCapability, LocationCapabilities};

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OperationKind {
    Copy,
    Move,
    Delete,
    Rename,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ExecutorKind {
    WindowsShell,
    YaziVfs,
    Plugin,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperationPlan {
    pub kind: OperationKind,
    pub sources: Vec<Location>,
    pub destination: Option<Location>,
    pub executor: ExecutorKind,
    pub delete_capability: Option<DeleteCapability>,
}

pub trait OperationDispatcher: Send + Sync {
    fn dispatch(&self, plan: OperationPlan) -> Result<u64, DispatchError>;
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DispatchError {
    EmptySources,
    DeleteCapabilityRequired,
    UnsupportedDelete(String),
}

pub struct Bridge {
    engine: Arc<dyn FileEngine>,
    capabilities: Arc<dyn LocationCapabilities>,
    next_request: u64,
    active_revision: LocationRevision,
    cancelled: BTreeSet<RequestId>,
}

impl Bridge {
    pub fn new(engine: Arc<dyn FileEngine>, capabilities: Arc<dyn LocationCapabilities>) -> Self {
        Self {
            engine,
            capabilities,
            next_request: 1,
            active_revision: LocationRevision(0),
            cancelled: BTreeSet::new(),
        }
    }

    pub fn begin_list(&mut self, location: Location) -> ListRequest {
        self.active_revision = LocationRevision(self.active_revision.0 + 1);
        let request = ListRequest {
            id: RequestId(self.next_request),
            location,
            revision: self.active_revision,
        };
        self.next_request += 1;
        request
    }

    pub fn cancel(&mut self, request: RequestId) {
        self.cancelled.insert(request);
    }

    pub fn list(&self, request: ListRequest) -> Vec<ListEvent> {
        self.engine
            .list(request)
            .into_iter()
            .filter(|event| self.accepts(event))
            .collect()
    }

    /// Starts a local/remote provider request through the same generation gate
    /// used by every later engine implementation.
    pub fn list_current(&mut self, location: Location) -> Vec<ListEvent> {
        let request = self.begin_list(location);
        self.list(request)
    }

    pub fn build_delete_plan(
        &self,
        sources: Vec<Location>,
    ) -> Result<OperationPlan, DispatchError> {
        let source = sources.first().ok_or(DispatchError::EmptySources)?;
        let capability = self.capabilities.delete_capability(source);
        if let DeleteCapability::Unsupported { reason } = &capability {
            return Err(DispatchError::UnsupportedDelete(reason.clone()));
        }
        Ok(OperationPlan {
            kind: OperationKind::Delete,
            sources,
            destination: None,
            executor: ExecutorKind::YaziVfs,
            delete_capability: Some(capability),
        })
    }

    fn accepts(&self, event: &ListEvent) -> bool {
        let request = match event {
            ListEvent::Started { request }
            | ListEvent::Entries { request, .. }
            | ListEvent::Finished { request }
            | ListEvent::Cancelled { request }
            | ListEvent::Failed { request, .. } => request,
        };
        request.revision == self.active_revision && !self.cancelled.contains(&request.id)
    }
}

pub fn entries(events: &[ListEvent]) -> Vec<Entry> {
    events
        .iter()
        .flat_map(|event| match event {
            ListEvent::Entries { entries, .. } => entries.clone(),
            _ => Vec::new(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use yazi_gui_engine::{MemoryEngine, SharedEngine};

    struct FakeCapabilities;
    impl LocationCapabilities for FakeCapabilities {
        fn delete_capability(&self, _: &Location) -> DeleteCapability {
            DeleteCapability::Recycle {
                restore: true,
                empty: true,
            }
        }
    }

    #[test]
    fn stale_and_cancelled_folder_results_are_discarded() {
        let first = Location::file("C:/first").expect("location");
        let second = Location::file("C:/second").expect("location");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(first.clone(), Vec::new())
                .with_folder(second.clone(), Vec::new()),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let old = bridge.begin_list(first);
        let current = bridge.begin_list(second);
        assert!(
            bridge.list(old.clone()).is_empty(),
            "old revision cannot update current view"
        );
        bridge.cancel(current.id);
        assert!(
            bridge.list(current).is_empty(),
            "cancelled request cannot update current view"
        );
    }

    #[test]
    fn delete_plan_requires_a_provider_capability() {
        let location = Location::file("C:/fixture").expect("location");
        let engine: SharedEngine = Arc::new(MemoryEngine::default());
        let bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let plan = bridge
            .build_delete_plan(vec![location])
            .expect("capability-backed plan");
        assert_eq!(
            plan.delete_capability,
            Some(DeleteCapability::Recycle {
                restore: true,
                empty: true
            })
        );
    }

    #[test]
    fn current_request_is_visible_through_the_bridge() {
        let location = Location::file("C:/fixture").expect("location");
        let engine: SharedEngine =
            Arc::new(MemoryEngine::default().with_folder(location.clone(), Vec::new()));
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        assert!(!bridge.list_current(location).is_empty());
    }
}
