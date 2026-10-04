//! In-process DDS-like pubsub skeleton (cross-instance deferred).

use std::collections::HashMap;

#[derive(Debug, Default)]
pub struct InProcessBus {
    subs: HashMap<String, Vec<String>>,
    inbox: Vec<(String, String)>,
}

impl InProcessBus {
    pub fn publish(&mut self, topic: &str, payload: impl Into<String>) {
        let payload = payload.into();
        self.inbox.push((topic.to_string(), payload.clone()));
        if let Some(names) = self.subs.get(topic) {
            let _ = names; // subscribers recorded by name for diagnostics
        }
    }

    pub fn subscribe(&mut self, topic: &str, name: impl Into<String>) {
        self.subs
            .entry(topic.to_string())
            .or_default()
            .push(name.into());
    }

    #[allow(dead_code)]
    pub fn drain(&mut self) -> Vec<(String, String)> {
        std::mem::take(&mut self.inbox)
    }

    pub fn status_line(&self) -> String {
        format!(
            "DDS in-process · topics={} pending={}",
            self.subs.len(),
            self.inbox.len()
        )
    }
}
