//! Minimal lifecycle probe for the future Windows Shell/OLE broker.
//!
//! The broker owns its STA.  Only serializable requests and replies cross the
//! channel; no COM interface is ever sent to the GPUI or Tokio side.
#![allow(unsafe_code)] // Windows COM and its message pump are inherently FFI.

use std::{
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread::{self, JoinHandle},
    time::Duration,
};
use windows::Win32::{
    System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
    UI::WindowsAndMessaging::{DispatchMessageW, MSG, PM_REMOVE, PeekMessageW, TranslateMessage},
};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(5);
const PUMP_INTERVAL: Duration = Duration::from_millis(16);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BrokerReply {
    Pong,
}

#[derive(Debug)]
enum BrokerRequest {
    Ping(Sender<BrokerReply>),
    Shutdown,
}

/// A dedicated STA that can later own IFileOperation, Shell dialogs and OLE.
pub struct WindowsComBroker {
    requests: Sender<BrokerRequest>,
    worker: Option<JoinHandle<()>>,
}

impl WindowsComBroker {
    pub fn start() -> anyhow::Result<Self> {
        let (requests, receiver) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("yazi-windows-com-broker".into())
            .spawn(move || broker_main(receiver, ready_tx))?;

        match ready_rx.recv_timeout(STARTUP_TIMEOUT) {
            Ok(Ok(())) => Ok(Self {
                requests,
                worker: Some(worker),
            }),
            Ok(Err(error)) => {
                let _ = worker.join();
                anyhow::bail!("Windows COM broker failed to initialize: {error}")
            }
            Err(error) => {
                let _ = worker.join();
                anyhow::bail!("Windows COM broker did not become ready: {error}")
            }
        }
    }

    pub fn ping(&self) -> anyhow::Result<()> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.requests.send(BrokerRequest::Ping(reply_tx))?;
        match reply_rx.recv_timeout(STARTUP_TIMEOUT)? {
            BrokerReply::Pong => Ok(()),
        }
    }

    pub fn shutdown(mut self) -> anyhow::Result<()> {
        self.stop()
    }

    fn stop(&mut self) -> anyhow::Result<()> {
        if let Some(worker) = self.worker.take() {
            // The receiver may already have gone away after an unexpected COM
            // failure. Joining still makes lifecycle completion deterministic.
            let _ = self.requests.send(BrokerRequest::Shutdown);
            worker
                .join()
                .map_err(|_| anyhow::anyhow!("Windows COM broker panicked"))?;
        }
        Ok(())
    }
}

impl Drop for WindowsComBroker {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn broker_main(requests: Receiver<BrokerRequest>, ready: mpsc::SyncSender<anyhow::Result<()>>) {
    // SAFETY: this thread owns the COM apartment for its whole lifetime.
    let initialized = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if let Err(error) = initialized.ok() {
        let _ = ready.send(Err(anyhow::anyhow!(error)));
        return;
    }
    let _ = ready.send(Ok(()));

    loop {
        pump_messages();
        match requests.recv_timeout(PUMP_INTERVAL) {
            Ok(BrokerRequest::Ping(reply)) => {
                let _ = reply.send(BrokerReply::Pong);
            }
            Ok(BrokerRequest::Shutdown) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }

    // SAFETY: CoInitializeEx succeeded on this same thread above.
    unsafe { CoUninitialize() };
}

fn pump_messages() {
    // SAFETY: MSG is initialized before each PeekMessageW call and this STA
    // owns the dispatch loop. The POC has no window-specific message handling.
    unsafe {
        let mut message = MSG::default();
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::WindowsComBroker;

    #[test]
    fn sta_broker_starts_answers_and_stops() {
        let broker = WindowsComBroker::start().expect("STA broker starts");
        broker
            .ping()
            .expect("STA broker answers while pumping messages");
        broker.shutdown().expect("STA broker shuts down cleanly");
    }
}
