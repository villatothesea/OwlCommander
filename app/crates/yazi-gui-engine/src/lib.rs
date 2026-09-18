//! UI-free file-engine contracts and deterministic local test implementation.
//!
//! This crate intentionally does not depend on GPUI, Windows, or the Yazi
//! source tree. Provider adapters are added here only after their DTO boundary
//! is covered by contract tests.

use std::{
    collections::BTreeMap,
    fmt,
    sync::{Arc, Mutex},
};

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd, Hash)]
pub struct Location(String);

impl Location {
    pub fn parse(value: impl Into<String>) -> Result<Self, LocationError> {
        let value = value.into();
        let Some((scheme, remainder)) = value.split_once("://") else {
            return Err(LocationError::MissingScheme(value));
        };
        if scheme.is_empty() || remainder.is_empty() {
            return Err(LocationError::Malformed(value));
        }
        Ok(Self(value))
    }

    pub fn file(path: impl AsRef<str>) -> Result<Self, LocationError> {
        let path = path.as_ref().replace('\\', "/");
        if !path.starts_with('/') && !path.get(1..2).is_some_and(|value| value == ":") {
            return Err(LocationError::NotAbsolute(path));
        }
        Self::parse(format!("file://{path}"))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LocationError {
    MissingScheme(String),
    Malformed(String),
    NotAbsolute(String),
}

impl fmt::Display for LocationError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingScheme(value) => write!(formatter, "location has no scheme: {value}"),
            Self::Malformed(value) => write!(formatter, "malformed location: {value}"),
            Self::NotAbsolute(value) => write!(formatter, "file location is not absolute: {value}"),
        }
    }
}

impl std::error::Error for LocationError {}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub struct RequestId(pub u64);

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub struct LocationRevision(pub u64);

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Entry {
    pub stable_key: String,
    pub location: Location,
    pub display_name: String,
    pub is_directory: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ListRequest {
    pub id: RequestId,
    pub location: Location,
    pub revision: LocationRevision,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ListEvent {
    Started {
        request: ListRequest,
    },
    Entries {
        request: ListRequest,
        entries: Vec<Entry>,
    },
    Finished {
        request: ListRequest,
    },
    Cancelled {
        request: ListRequest,
    },
    Failed {
        request: ListRequest,
        message: String,
    },
}

/// The stable, UI-free folder-listing contract. Implementors may stream pages
/// on another runtime, but callers must receive the request identity unchanged.
pub trait FileEngine: Send + Sync {
    fn list(&self, request: ListRequest) -> Vec<ListEvent>;
}

#[derive(Default)]
pub struct MemoryEngine {
    folders: Mutex<BTreeMap<Location, Vec<Entry>>>,
}

impl MemoryEngine {
    pub fn with_folder(self, location: Location, entries: Vec<Entry>) -> Self {
        self.folders
            .lock()
            .expect("memory engine lock")
            .insert(location, entries);
        self
    }
}

impl FileEngine for MemoryEngine {
    fn list(&self, request: ListRequest) -> Vec<ListEvent> {
        let entries = self
            .folders
            .lock()
            .expect("memory engine lock")
            .get(&request.location)
            .cloned();
        match entries {
            Some(entries) => vec![
                ListEvent::Started {
                    request: request.clone(),
                },
                ListEvent::Entries {
                    request: request.clone(),
                    entries,
                },
                ListEvent::Finished { request },
            ],
            None => vec![ListEvent::Failed {
                request,
                message: "location is not available from this provider".into(),
            }],
        }
    }
}

pub type SharedEngine = Arc<dyn FileEngine>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locations_keep_their_provider_scheme() {
        let remote = Location::parse("remote://server/home/user").expect("valid remote location");
        assert_eq!(remote.as_str(), "remote://server/home/user");
        assert!(Location::parse("C:/folder").is_err());
    }

    #[test]
    fn memory_engine_preserves_request_identity_for_every_event() {
        let location = Location::file("C:/fixture").expect("absolute file location");
        let request = ListRequest {
            id: RequestId(7),
            location: location.clone(),
            revision: LocationRevision(3),
        };
        let engine = MemoryEngine::default().with_folder(
            location.clone(),
            vec![Entry {
                stable_key: "fixture-a".into(),
                location,
                display_name: "a.txt".into(),
                is_directory: false,
            }],
        );
        for event in engine.list(request.clone()) {
            let observed = match event {
                ListEvent::Started { request }
                | ListEvent::Entries { request, .. }
                | ListEvent::Finished { request }
                | ListEvent::Cancelled { request }
                | ListEvent::Failed { request, .. } => request,
            };
            assert_eq!(observed, request);
        }
    }
}
