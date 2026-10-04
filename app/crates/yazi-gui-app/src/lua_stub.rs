//! Minimal Lua host skeleton (no mlua yet).
//! Offline policy: do not add mlua until Cargo.lock + vendor decision.

#[derive(Debug, Default, Clone)]
pub struct LuaHostStub {
    pub last_eval: Option<String>,
    pub log: Vec<String>,
}

impl LuaHostStub {
    pub fn eval_string(&mut self, source: &str) -> Result<String, String> {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            return Err("empty script".into());
        }
        // Placeholder: echo + log. Real mlua eval is frozen pending deps.
        let msg = format!(
            "lua-stub: accepted {} bytes (mlua not linked)",
            trimmed.len()
        );
        self.last_eval = Some(trimmed.to_string());
        self.log.push(msg.clone());
        Ok(msg)
    }

    pub fn status_line(&self) -> String {
        match &self.last_eval {
            Some(s) => format!("Lua stub · last {} chars", s.len()),
            None => "Lua stub · idle (mlua deferred)".into(),
        }
    }
}
