//! UI-free file-engine contracts and deterministic local test implementation.
//!
//! This crate intentionally does not depend on GPUI, Windows, or the Yazi
//! source tree. Provider adapters are added here only after their DTO boundary
//! is covered by contract tests.

use std::{
    collections::BTreeMap,
    fmt, fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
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
        if scheme.eq_ignore_ascii_case("file") {
            return Self::file(remainder);
        }
        Ok(Self(value))
    }

    pub fn file(path: impl AsRef<str>) -> Result<Self, LocationError> {
        let mut path = path.as_ref().replace('\\', "/");
        if !path.starts_with('/') && !path.get(1..2).is_some_and(|value| value == ":") {
            return Err(LocationError::NotAbsolute(path));
        }
        // `D:` means the process-relative directory on drive D in Windows;
        // it is not the root. Normalize both direct paths and file URIs to
        // `D:/` so directory navigation cannot silently target the wrong path.
        if path.len() == 2 && path.get(1..2) == Some(":") {
            path.push('/');
        }
        Ok(Self(format!("file://{path}")))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Converts only `file://` locations into a local engine-internal path.
    /// Other providers remain opaque URLs and never become `PathBuf`s.
    pub fn file_path(&self) -> Result<PathBuf, LocationError> {
        let Some(path) = self.0.strip_prefix("file://") else {
            return Err(LocationError::NotFileLocation(self.0.clone()));
        };
        // The public location remains slash-normalized; the local Windows
        // provider converts it back to a native parsing-name form only here.
        Ok(PathBuf::from(path.replace('/', "\\")))
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LocationError {
    MissingScheme(String),
    Malformed(String),
    NotAbsolute(String),
    NotFileLocation(String),
}

impl fmt::Display for LocationError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingScheme(value) => write!(formatter, "location has no scheme: {value}"),
            Self::Malformed(value) => write!(formatter, "malformed location: {value}"),
            Self::NotAbsolute(value) => write!(formatter, "file location is not absolute: {value}"),
            Self::NotFileLocation(value) => {
                write!(formatter, "location is not a file provider URL: {value}")
            }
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
    /// File size in bytes; None for directories or when unknown.
    pub size_bytes: Option<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ListRequest {
    pub id: RequestId,
    pub location: Location,
    pub revision: LocationRevision,
    pub cancellation: CancellationToken,
}

/// Cloneable request control that providers can check without receiving UI
/// state. The bridge owns cancellation and passes only this token downward.
#[derive(Clone, Debug, Default)]
pub struct CancellationToken(Arc<AtomicBool>);

impl PartialEq for CancellationToken {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl Eq for CancellationToken {}

impl CancellationToken {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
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
        failure: ListFailure,
    },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ListFailure {
    Unavailable,
    Offline,
    AuthenticationExpired,
    ReadOnly,
    Other,
}

/// The stable, UI-free folder-listing contract. Implementors may stream pages
/// on another runtime, but callers must receive the request identity unchanged.
pub trait FileEngine: Send + Sync {
    fn list(&self, request: ListRequest) -> Vec<ListEvent>;
}

/// Provider-owned remote/VFS reader. The engine keeps provider URLs opaque and
/// gives a remote implementation the same request cancellation control as the
/// local adapter.
pub trait VfsProvider: Send + Sync {
    fn read_dir(&self, request: &ListRequest) -> Result<Vec<Vec<Entry>>, VfsProviderError>;
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VfsProviderError {
    Offline,
    AuthenticationExpired,
    ReadOnly,
    Other(String),
}

impl fmt::Display for VfsProviderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Offline => formatter.write_str("remote provider is offline"),
            Self::AuthenticationExpired => {
                formatter.write_str("remote provider authentication expired")
            }
            Self::ReadOnly => formatter.write_str("remote provider is read-only"),
            Self::Other(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for VfsProviderError {}

/// Adapter for one opaque VFS provider. It never converts a provider URL into
/// a local path and stops streaming as soon as the bridge cancellation token
/// is observed.
pub struct ProviderVfsEngine {
    provider: Arc<dyn VfsProvider>,
}

impl ProviderVfsEngine {
    pub fn new(provider: Arc<dyn VfsProvider>) -> Self {
        Self { provider }
    }
}

impl FileEngine for ProviderVfsEngine {
    fn list(&self, request: ListRequest) -> Vec<ListEvent> {
        if request.cancellation.is_cancelled() {
            return vec![ListEvent::Cancelled { request }];
        }
        let pages = match self.provider.read_dir(&request) {
            Ok(pages) => pages,
            Err(error) => return failed_vfs(request, error),
        };
        let mut events = vec![ListEvent::Started {
            request: request.clone(),
        }];
        for entries in pages {
            if request.cancellation.is_cancelled() {
                events.push(ListEvent::Cancelled { request });
                return events;
            }
            events.push(ListEvent::Entries {
                request: request.clone(),
                entries,
            });
        }
        events.push(ListEvent::Finished { request });
        events
    }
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
        if request.cancellation.is_cancelled() {
            return vec![ListEvent::Cancelled { request }];
        }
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
                failure: ListFailure::Unavailable,
            }],
        }
    }
}

pub type SharedEngine = Arc<dyn FileEngine>;

/// Read-only local provider. It converts a `file://` location into a path only
/// inside this engine adapter and returns data-only DTOs to callers.
#[derive(Default)]
pub struct LocalFileEngine;

const LOCAL_LIST_BATCH_SIZE: usize = 128;

impl FileEngine for LocalFileEngine {
    fn list(&self, request: ListRequest) -> Vec<ListEvent> {
        let path = match request.location.file_path() {
            Ok(path) => path,
            Err(error) => return failed(request, error.to_string()),
        };
        let directory = match fs::read_dir(&path) {
            Ok(directory) => directory,
            Err(error) => return failed(request, format!("read {}: {error}", path.display())),
        };

        let mut entries = Vec::new();
        for entry in directory {
            match entry.and_then(local_entry) {
                Ok(entry) => entries.push(entry),
                Err(error) => return failed(request, error.to_string()),
            }
        }
        entries.sort_by(|left, right| {
            right
                .is_directory
                .cmp(&left.is_directory)
                .then_with(|| {
                    left.display_name
                        .to_lowercase()
                        .cmp(&right.display_name.to_lowercase())
                })
                .then_with(|| left.stable_key.cmp(&right.stable_key))
        });
        let mut events = vec![ListEvent::Started {
            request: request.clone(),
        }];
        for entries in entries.chunks(LOCAL_LIST_BATCH_SIZE) {
            if request.cancellation.is_cancelled() {
                events.push(ListEvent::Cancelled { request });
                return events;
            }
            events.push(ListEvent::Entries {
                request: request.clone(),
                entries: entries.to_vec(),
            });
        }
        events.push(ListEvent::Finished { request });
        events
    }
}

/// Provider-safe VFS stream assembled from opaque provider pages. No local
/// path conversion occurs, so remote/archive locations retain identity.
pub struct PagedVfsEngine {
    pages: Mutex<BTreeMap<Location, Vec<Vec<Entry>>>>,
}

impl PagedVfsEngine {
    pub fn with_pages(location: Location, pages: Vec<Vec<Entry>>) -> Self {
        let mut folders = BTreeMap::new();
        folders.insert(location, pages);
        Self {
            pages: Mutex::new(folders),
        }
    }
}

impl FileEngine for PagedVfsEngine {
    fn list(&self, request: ListRequest) -> Vec<ListEvent> {
        if request.cancellation.is_cancelled() {
            return vec![ListEvent::Cancelled { request }];
        }
        let Some(pages) = self
            .pages
            .lock()
            .expect("VFS pages lock")
            .get(&request.location)
            .cloned()
        else {
            return failed(request, "VFS provider did not expose this location".into());
        };
        let mut events = vec![ListEvent::Started {
            request: request.clone(),
        }];
        for entries in pages {
            if request.cancellation.is_cancelled() {
                events.push(ListEvent::Cancelled { request });
                return events;
            }
            events.push(ListEvent::Entries {
                request: request.clone(),
                entries,
            });
        }
        events.push(ListEvent::Finished { request });
        events
    }
}

fn local_entry(entry: fs::DirEntry) -> Result<Entry, std::io::Error> {
    let path = entry.path();
    let metadata = entry.metadata()?;
    let display_name = entry.file_name().to_string_lossy().into_owned();
    let location = file_location_from_path(&path).map_err(std::io::Error::other)?;
    let is_directory = metadata.is_dir();
    Ok(Entry {
        stable_key: path.to_string_lossy().into_owned(),
        location,
        display_name,
        is_directory,
        size_bytes: if is_directory {
            None
        } else {
            Some(metadata.len())
        },
    })
}

fn file_location_from_path(path: &Path) -> Result<Location, LocationError> {
    Location::file(path.to_string_lossy())
}

fn failed(request: ListRequest, message: String) -> Vec<ListEvent> {
    vec![ListEvent::Failed {
        request,
        message,
        failure: ListFailure::Other,
    }]
}

fn failed_vfs(request: ListRequest, error: VfsProviderError) -> Vec<ListEvent> {
    let failure = match error {
        VfsProviderError::Offline => ListFailure::Offline,
        VfsProviderError::AuthenticationExpired => ListFailure::AuthenticationExpired,
        VfsProviderError::ReadOnly => ListFailure::ReadOnly,
        VfsProviderError::Other(_) => ListFailure::Other,
    };
    vec![ListEvent::Failed {
        request,
        message: error.to_string(),
        failure,
    }]
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeRemoteProvider {
        result: Result<Vec<Vec<Entry>>, VfsProviderError>,
    }
    impl VfsProvider for FakeRemoteProvider {
        fn read_dir(&self, _: &ListRequest) -> Result<Vec<Vec<Entry>>, VfsProviderError> {
            self.result.clone()
        }
    }

    #[test]
    fn locations_keep_their_provider_scheme() {
        let remote = Location::parse("remote://server/home/user").expect("valid remote location");
        assert_eq!(remote.as_str(), "remote://server/home/user");
        assert!(Location::parse("C:/folder").is_err());
    }

    #[test]
    fn drive_root_keeps_its_trailing_separator_for_paths_and_file_uris() {
        for value in ["D:\\", "D:/", "file://D:\\", "file://D:/"] {
            let location = if value.contains("://") {
                Location::parse(value)
            } else {
                Location::file(value)
            }
            .expect("drive root");
            assert_eq!(location.as_str(), "file://D:/");
            assert_eq!(
                location.file_path().expect("local path"),
                PathBuf::from("D:\\")
            );
        }
    }

    #[test]
    fn memory_engine_preserves_request_identity_for_every_event() {
        let location = Location::file("C:/fixture").expect("absolute file location");
        let request = ListRequest {
            id: RequestId(7),
            location: location.clone(),
            revision: LocationRevision(3),
            cancellation: CancellationToken::default(),
        };
        let engine = MemoryEngine::default().with_folder(
            location.clone(),
            vec![Entry {
                stable_key: "fixture-a".into(),
                location,
                display_name: "a.txt".into(),
                is_directory: false,
                size_bytes: None,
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

    #[test]
    fn local_engine_lists_real_files_without_leaking_paths_from_its_dto() {
        let fixture = std::env::temp_dir().join(format!("yazi-gui-engine-{}", std::process::id()));
        fs::create_dir_all(fixture.join("directory")).expect("create directory fixture");
        fs::write(fixture.join("zeta.txt"), "fixture").expect("write file fixture");
        let location = file_location_from_path(&fixture).expect("fixture location");
        let request = ListRequest {
            id: RequestId(1),
            location,
            revision: LocationRevision(1),
            cancellation: CancellationToken::default(),
        };
        let events = LocalFileEngine.list(request);
        let listed = events
            .into_iter()
            .find_map(|event| match event {
                ListEvent::Entries { entries, .. } => Some(entries),
                _ => None,
            })
            .expect("entries event");
        assert_eq!(
            listed
                .iter()
                .map(|entry| entry.display_name.as_str())
                .collect::<Vec<_>>(),
            ["directory", "zeta.txt"]
        );
        assert!(
            listed
                .iter()
                .all(|entry| entry.location.as_str().starts_with("file://"))
        );
        fs::remove_dir_all(fixture).expect("remove fixture");
    }

    #[test]
    fn local_engine_rejects_non_file_locations() {
        let request = ListRequest {
            id: RequestId(2),
            location: Location::parse("remote://server/home").expect("remote location"),
            revision: LocationRevision(1),
            cancellation: CancellationToken::default(),
        };
        assert!(matches!(
            LocalFileEngine.list(request).as_slice(),
            [ListEvent::Failed { .. }]
        ));
    }

    #[test]
    fn provider_vfs_streams_opaque_remote_pages_and_preserves_request_identity() {
        let location = Location::parse("remote://server/home").expect("remote");
        let request = ListRequest {
            id: RequestId(8),
            location: location.clone(),
            revision: LocationRevision(2),
            cancellation: CancellationToken::default(),
        };
        let engine = ProviderVfsEngine::new(Arc::new(FakeRemoteProvider {
            result: Ok(vec![vec![Entry {
                stable_key: "remote-key".into(),
                location: Location::parse("remote://server/home/item").expect("item"),
                display_name: "item".into(),
                is_directory: false,
                size_bytes: None,
            }]]),
        }));
        let events = engine.list(request.clone());
        assert!(
            matches!(events.as_slice(), [ListEvent::Started { .. }, ListEvent::Entries { entries, .. }, ListEvent::Finished { .. }] if entries[0].location.as_str() == "remote://server/home/item")
        );
        for event in events {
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

    #[test]
    fn provider_vfs_surfaces_auth_and_connectivity_failures() {
        let request = ListRequest {
            id: RequestId(9),
            location: Location::parse("remote://server/home").expect("remote"),
            revision: LocationRevision(1),
            cancellation: CancellationToken::default(),
        };
        for (error, expected_failure) in [
            (VfsProviderError::Offline, ListFailure::Offline),
            (
                VfsProviderError::AuthenticationExpired,
                ListFailure::AuthenticationExpired,
            ),
        ] {
            let engine =
                ProviderVfsEngine::new(Arc::new(FakeRemoteProvider { result: Err(error) }));
            assert!(
                matches!(engine.list(request.clone()).as_slice(), [ListEvent::Failed { message, failure, .. }] if message.contains("remote provider") && failure == &expected_failure)
            );
        }
    }

    #[test]
    fn local_engine_emits_bounded_entry_batches() {
        let fixture = std::env::temp_dir().join(format!("yazi-gui-batches-{}", std::process::id()));
        fs::create_dir_all(&fixture).expect("create fixture");
        for index in 0..(LOCAL_LIST_BATCH_SIZE + 1) {
            fs::write(fixture.join(format!("{index:03}.txt")), "fixture").expect("write fixture");
        }
        let events = LocalFileEngine.list(ListRequest {
            id: RequestId(3),
            location: file_location_from_path(&fixture).expect("fixture location"),
            revision: LocationRevision(1),
            cancellation: CancellationToken::default(),
        });
        let batches = events
            .iter()
            .filter_map(|event| match event {
                ListEvent::Entries { entries, .. } => Some(entries.len()),
                _ => None,
            })
            .collect::<Vec<_>>();
        assert_eq!(batches, [LOCAL_LIST_BATCH_SIZE, 1]);
        fs::remove_dir_all(fixture).expect("remove fixture");
    }

    #[test]
    fn paged_vfs_keeps_remote_locations_and_returns_provider_pages() {
        let location = Location::parse("remote://server/home").expect("remote location");
        let entry = Entry {
            stable_key: "remote-a".into(),
            location: Location::parse("remote://server/home/a").expect("entry"),
            display_name: "a".into(),
            is_directory: false,
            size_bytes: None,
        };
        let engine =
            PagedVfsEngine::with_pages(location.clone(), vec![vec![entry.clone()], vec![]]);
        let events = engine.list(ListRequest {
            id: RequestId(4),
            location,
            revision: LocationRevision(1),
            cancellation: CancellationToken::default(),
        });
        let listed = events
            .iter()
            .filter_map(|event| match event {
                ListEvent::Entries { entries, .. } => Some(entries.clone()),
                _ => None,
            })
            .flatten()
            .collect::<Vec<_>>();
        assert_eq!(listed, vec![entry]);
        assert!(listed[0].location.as_str().starts_with("remote://"));
    }

    #[test]
    fn cancelled_vfs_request_stops_before_the_first_page() {
        let location = Location::parse("remote://server/home").expect("remote location");
        let token = CancellationToken::default();
        token.cancel();
        let engine = PagedVfsEngine::with_pages(location.clone(), vec![Vec::new()]);
        assert!(matches!(
            engine
                .list(ListRequest {
                    id: RequestId(5),
                    location,
                    revision: LocationRevision(1),
                    cancellation: token,
                })
                .as_slice(),
            [ListEvent::Cancelled { .. }]
        ));
    }
}
