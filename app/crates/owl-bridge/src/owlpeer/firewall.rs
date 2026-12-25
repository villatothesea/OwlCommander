//! Windows Firewall awareness for the OwlPeer direct listener (ADR 0079
//! addendum). Detection never prompts and never blocks host start; adding a
//! rule only happens on an explicit user action through UAC.
//!
//! Detection reads the policy through `INetFwPolicy2` (COM), not `netsh`
//! text, so it is independent of the Windows display language. The COM
//! objects live and die on one short-lived MTA thread; no interface pointer
//! leaves it.

use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::path::Path;
use std::time::Duration;

/// Overall verdict for "can another PC reach `exe` on TCP `port`".
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FirewallState {
    Allowed,
    Blocked,
    Unknown,
}

impl FirewallState {
    pub fn as_str(self) -> &'static str {
        match self {
            FirewallState::Allowed => "allowed",
            FirewallState::Blocked => "blocked",
            FirewallState::Unknown => "unknown",
        }
    }
}

/// Result of one check, as exposed by `peer.host.status`.
#[derive(Clone, Debug)]
pub struct FirewallReport {
    pub state: FirewallState,
    pub detail: String,
    pub program: String,
    pub port: u16,
    pub checked_at: u64,
    /// A check is running in the background.
    pub checking: bool,
}

impl FirewallReport {
    pub fn unknown(detail: impl Into<String>) -> Self {
        Self {
            state: FirewallState::Unknown,
            detail: detail.into(),
            program: String::new(),
            port: 0,
            checked_at: 0,
            checking: false,
        }
    }

    pub fn to_json(&self) -> Value {
        json!({
            "state": self.state.as_str(),
            "detail": self.detail,
            "program": self.program,
            "port": self.port,
            "checkedAt": self.checked_at,
            "checking": self.checking,
        })
    }
}

/// One active network profile (`NET_FW_PROFILE_TYPE2` bit).
#[derive(Clone, Debug)]
pub(crate) struct FwProfile {
    pub kind: i32,
    pub enabled: bool,
    pub default_inbound_allow: bool,
}

/// The fields of an `INetFwRule` that decide inbound TCP reachability.
#[derive(Clone, Debug, Default)]
pub(crate) struct FwRule {
    pub name: String,
    pub enabled: bool,
    pub inbound: bool,
    pub allow: bool,
    pub profiles: i32,
    /// Empty = any program.
    pub program: String,
    /// IANA number; 256 = any.
    pub protocol: i32,
    /// `"*"`, empty, or `"80,443,1000-2000"` (keywords never match).
    pub local_ports: String,
    /// Rule scoped to a Windows service (never our process).
    pub service: String,
    /// Rule scoped to a Store app package SID (never a desktop exe).
    pub package: String,
    /// Per-user AppContainer capability rule owner (Store apps' "any
    /// program" rules); never applies to a desktop exe.
    pub owner: String,
}

pub(crate) fn profile_name(kind: i32) -> &'static str {
    match kind {
        1 => "Domain",
        2 => "Private",
        4 => "Public",
        _ => "Unknown",
    }
}

/// Expands `%VAR%`, strips `\\?\`, unifies slashes and case.
pub(crate) fn normalize_program(p: &str) -> String {
    let mut out = String::with_capacity(p.len());
    let mut rest = p.trim().trim_matches('"');
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('%') {
            Some(end) => {
                let var = &after[..end];
                match std::env::var(var) {
                    Ok(v) if !var.is_empty() => out.push_str(&v),
                    _ => {
                        out.push('%');
                        out.push_str(var);
                        out.push('%');
                    }
                }
                rest = &after[end + 1..];
            }
            None => {
                out.push('%');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    let out = out.replace('/', "\\");
    out.strip_prefix(r"\\?\").unwrap_or(&out).to_lowercase()
}

pub(crate) fn ports_match(spec: &str, port: u16) -> bool {
    let spec = spec.trim();
    if spec.is_empty() || spec == "*" {
        return true;
    }
    spec.split(',').map(str::trim).any(|tok| {
        if let Some((a, b)) = tok.split_once('-') {
            matches!((a.trim().parse::<u16>(), b.trim().parse::<u16>()), (Ok(a), Ok(b)) if a <= port && port <= b)
        } else {
            tok.parse::<u16>() == Ok(port)
        }
    })
}

fn rule_matches(r: &FwRule, kind: i32, exe_norm: &str, port: u16) -> bool {
    let scoped_elsewhere = !r.service.trim().is_empty()
        || (!r.package.trim().is_empty() && r.package.trim() != "*")
        || !r.owner.trim().is_empty();
    !scoped_elsewhere
        && r.enabled
        && r.inbound
        && r.profiles & kind != 0
        && (r.protocol == 6 || r.protocol == 256)
        && (r.program.trim().is_empty() || normalize_program(&r.program) == exe_norm)
        && ports_match(&r.local_ports, port)
}

/// Windows Firewall semantics: per active profile, an enabled firewall
/// lets the connection in only if no block rule and at least one allow rule
/// (or an "allow" default) matches. Block rules win.
pub(crate) fn evaluate(
    profiles: &[FwProfile],
    rules: &[FwRule],
    exe: &Path,
    port: u16,
) -> (FirewallState, String) {
    if profiles.is_empty() {
        return (
            FirewallState::Unknown,
            "No active Windows Firewall profile reported".into(),
        );
    }
    let exe_norm = normalize_program(&exe.to_string_lossy());
    let exe_name = exe
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| exe.display().to_string());
    let mut blocked: Vec<String> = Vec::new();
    let mut allowed: Vec<String> = Vec::new();
    for p in profiles {
        let pname = profile_name(p.kind);
        if !p.enabled {
            allowed.push(format!("firewall is off for the {pname} profile"));
            continue;
        }
        let m = |allow: bool| {
            rules
                .iter()
                .find(|r| r.allow == allow && rule_matches(r, p.kind, &exe_norm, port))
        };
        if let Some(b) = m(false) {
            blocked.push(format!(
                "block rule '{}' ({pname} profile) stops inbound TCP {port} to {exe_name}",
                b.name
            ));
        } else if let Some(a) = m(true) {
            allowed.push(format!("allowed by rule '{}' ({pname})", a.name));
        } else if p.default_inbound_allow {
            allowed.push(format!("{pname} profile allows inbound by default"));
        } else {
            blocked.push(format!(
                "no inbound allow rule for {exe_name} TCP {port} ({pname} profile)"
            ));
        }
    }
    if blocked.is_empty() {
        (FirewallState::Allowed, allowed.join("; "))
    } else {
        (
            FirewallState::Blocked,
            format!("Windows Firewall: {}", blocked.join("; ")),
        )
    }
}

/// The executable whose inbound traffic matters (this process).
pub fn current_program() -> String {
    std::env::current_exe()
        .map(|p| {
            let s = p.to_string_lossy().into_owned();
            s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
        })
        .unwrap_or_default()
}

/// Checks the live policy (Windows) for `exe` + TCP `port`.
pub fn check(exe: &Path, port: u16) -> FirewallReport {
    let (state, detail) = match read_policy() {
        Ok((profiles, rules)) => evaluate(&profiles, &rules, exe, port),
        Err(e) => (
            FirewallState::Unknown,
            format!("Could not read the Windows Firewall policy: {e:#}"),
        ),
    };
    FirewallReport {
        state,
        detail,
        program: exe.display().to_string(),
        port,
        checked_at: super::now_secs(),
        checking: false,
    }
}

#[cfg(windows)]
#[allow(unsafe_code)]
fn read_policy() -> Result<(Vec<FwProfile>, Vec<FwRule>)> {
    std::thread::Builder::new()
        .name("owlpeer-firewall".into())
        .spawn(|| {
            use windows::Win32::System::Com::{
                COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize,
            };
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr.is_err() {
                bail!("COM init failed: {hr:?}");
            }
            let out = read_policy_com();
            unsafe { CoUninitialize() };
            out
        })
        .map_err(|e| anyhow::anyhow!("spawn firewall thread: {e}"))?
        .join()
        .map_err(|_| anyhow::anyhow!("firewall thread panicked"))?
}

/// Runs inside the MTA thread above; every COM object is dropped before
/// `CoUninitialize`.
#[cfg(windows)]
#[allow(unsafe_code)]
fn read_policy_com() -> Result<(Vec<FwProfile>, Vec<FwRule>)> {
    use windows::Win32::NetworkManagement::WindowsFirewall::{
        INetFwPolicy2, INetFwRule, INetFwRule3, NET_FW_ACTION_ALLOW, NET_FW_PROFILE_TYPE2,
        NET_FW_RULE_DIR_IN, NetFwPolicy2,
    };
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, IDispatch};
    use windows::Win32::System::Ole::IEnumVARIANT;
    use windows::Win32::System::Variant::{VARIANT, VT_DISPATCH, VariantClear};
    use windows_core::Interface as _;

    unsafe {
        let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
        let current = policy.CurrentProfileTypes()?;
        let mut profiles = Vec::new();
        for kind in [1i32, 2, 4] {
            if current & kind == 0 {
                continue;
            }
            let p = NET_FW_PROFILE_TYPE2(kind);
            profiles.push(FwProfile {
                kind,
                enabled: policy.get_FirewallEnabled(p)?.0 != 0,
                default_inbound_allow: policy.get_DefaultInboundAction(p)? == NET_FW_ACTION_ALLOW,
            });
        }
        let en: IEnumVARIANT = policy.Rules()?._NewEnum()?.cast()?;
        let mut rules = Vec::new();
        loop {
            let mut v = [VARIANT::default()];
            let mut fetched = 0u32;
            let hr = en.Next(&mut v, &mut fetched);
            if hr.is_err() || fetched == 0 {
                break;
            }
            let inner = &v[0].Anonymous.Anonymous;
            let rule: Option<INetFwRule> = if inner.vt == VT_DISPATCH {
                let disp: &Option<IDispatch> = &inner.Anonymous.pdispVal;
                disp.as_ref().and_then(|d| d.cast::<INetFwRule>().ok())
            } else {
                None
            };
            if let Some(r) = rule {
                let inbound = r.Direction().is_ok_and(|d| d == NET_FW_RULE_DIR_IN);
                let enabled = r.Enabled().is_ok_and(|e| e.0 != 0);
                // Only enabled inbound rules can matter; skip the rest cheaply.
                if inbound && enabled {
                    let r3 = r.cast::<INetFwRule3>().ok();
                    rules.push(FwRule {
                        name: r.Name().map(|b| b.to_string()).unwrap_or_default(),
                        enabled,
                        inbound,
                        allow: r.Action().is_ok_and(|a| a == NET_FW_ACTION_ALLOW),
                        profiles: r.Profiles().unwrap_or(0x7fff_ffff),
                        program: r
                            .ApplicationName()
                            .map(|b| b.to_string())
                            .unwrap_or_default(),
                        protocol: r.Protocol().unwrap_or(256),
                        local_ports: r.LocalPorts().map(|b| b.to_string()).unwrap_or_default(),
                        service: r.ServiceName().map(|b| b.to_string()).unwrap_or_default(),
                        package: r3
                            .as_ref()
                            .and_then(|r3| r3.LocalAppPackageId().ok())
                            .map(|b| b.to_string())
                            .unwrap_or_default(),
                        owner: r3
                            .as_ref()
                            .and_then(|r3| r3.LocalUserOwner().ok())
                            .map(|b| b.to_string())
                            .unwrap_or_default(),
                    });
                }
            }
            let _ = VariantClear(&mut v[0]);
        }
        Ok((profiles, rules))
    }
}

#[cfg(not(windows))]
fn read_policy() -> Result<(Vec<FwProfile>, Vec<FwRule>)> {
    bail!("Windows Firewall is only checked on Windows")
}

/// Display name of the rule OwlCommander adds.
pub(crate) fn rule_name(port: u16) -> String {
    format!("OwlCommander OwlPeer Direct (TCP {port})")
}

/// PowerShell run elevated by [`allow`]: drops this program's inbound
/// *block* rules (left behind when a first-listen prompt was dismissed) and
/// any older OwlPeer rule for it, then adds one inbound allow rule for
/// exactly this program and TCP port on every profile. Enum comparisons and
/// cmdlet names are locale-independent.
pub(crate) fn allow_script(exe: &str, port: u16) -> String {
    let q = exe.replace('\'', "''");
    let name = rule_name(port);
    let udp_port = super::host::DISCOVERY_UDP_PORT;
    let udp_name = format!("OwlCommander OwlPeer Discovery (UDP {udp_port})");
    format!(
        "$ErrorActionPreference = 'Stop'\n\
         try {{\n\
         \x20 $exe = '{q}'\n\
         \x20 Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue |\n\
         \x20   Where-Object {{ $_.Program -eq $exe }} |\n\
         \x20   Get-NetFirewallRule -ErrorAction SilentlyContinue |\n\
         \x20   Where-Object {{ $_.Direction -eq 'Inbound' -and ($_.Action -eq 'Block' -or $_.DisplayName -like 'OwlCommander OwlPeer Direct*' -or $_.DisplayName -like 'OwlCommander OwlPeer Discovery*') }} |\n\
         \x20   Remove-NetFirewallRule -ErrorAction SilentlyContinue\n\
         \x20 New-NetFirewallRule -DisplayName '{name}' -Group 'OwlCommander' \
         -Description 'OwlPeer direct transfers (paired devices only, end-to-end encrypted)' \
         -Direction Inbound -Action Allow -Program $exe -Protocol TCP -LocalPort {port} \
         -Profile Any -Enabled True | Out-Null\n\
         \x20 New-NetFirewallRule -DisplayName '{udp_name}' -Group 'OwlCommander' \
         -Description 'OwlPeer LAN auto-discovery (public identity only, no secrets)' \
         -Direction Inbound -Action Allow -Program $exe -Protocol UDP -LocalPort {udp_port} \
         -Profile Any -Enabled True | Out-Null\n\
         \x20 exit 0\n\
         }} catch {{ exit 3 }}\n"
    )
}

/// Adds the allow rule through UAC (explicit user action only).
#[cfg(windows)]
pub fn allow(exe: &str, port: u16) -> Result<()> {
    if exe.trim().is_empty() {
        bail!("Unknown program path; cannot add a firewall rule");
    }
    let ps = std::env::var("SystemRoot")
        .map(|r| format!(r"{r}\System32\WindowsPowerShell\v1.0\powershell.exe"))
        .unwrap_or_else(|_| r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".into());
    let params = format!(
        "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand {}",
        crate::elevate::encode_ps_command(&allow_script(exe, port))
    );
    let code = crate::elevate::runas_and_wait(Path::new(&ps), &params, Duration::from_secs(120))?;
    if code != 0 {
        bail!("Adding the Windows Firewall rule failed (PowerShell exit code {code})");
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn allow(_exe: &str, _port: u16) -> Result<()> {
    let _ = Duration::ZERO;
    bail!("Windows Firewall rules can only be added on Windows")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(name: &str, allow: bool, program: &str, ports: &str) -> FwRule {
        FwRule {
            name: name.into(),
            enabled: true,
            inbound: true,
            allow,
            profiles: 0x7fff_ffff,
            program: program.into(),
            protocol: 6,
            local_ports: ports.into(),
            service: String::new(),
            package: String::new(),
            owner: String::new(),
        }
    }

    fn on(kind: i32) -> FwProfile {
        FwProfile {
            kind,
            enabled: true,
            default_inbound_allow: false,
        }
    }

    const EXE: &str = r"D:\Programs\OwlCommander\OwlCommander.exe";

    #[test]
    fn port_specs_match_numbers_ranges_and_wildcards() {
        assert!(ports_match("", 19427));
        assert!(ports_match("*", 19427));
        assert!(ports_match("80, 19427", 19427));
        assert!(ports_match("19000-20000", 19427));
        assert!(!ports_match("19428", 19427));
        assert!(!ports_match("RPC,IPHTTPS", 19427));
        assert!(!ports_match("20000-19000", 19427));
    }

    #[test]
    fn program_paths_normalize_env_case_and_prefix() {
        assert_eq!(
            normalize_program(r"\\?\D:/Programs/OwlCommander/OwlCommander.EXE"),
            normalize_program(EXE)
        );
        let sys = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        assert_eq!(
            normalize_program(r"%SystemRoot%\system32\svchost.exe"),
            format!(r"{}\system32\svchost.exe", sys.to_lowercase())
        );
        assert_eq!(normalize_program("%NOPE_OWL%\\x"), "%nope_owl%\\x");
    }

    #[test]
    fn verdict_table() {
        let exe = Path::new(EXE);
        let other = rule("Other", true, r"C:\Other\app.exe", "*");
        // No rule at all → blocked with the profile named (the user's PC).
        let (s, d) = evaluate(&[on(4)], std::slice::from_ref(&other), exe, 19427);
        assert_eq!(s, FirewallState::Blocked);
        assert!(
            d.contains("Public") && d.contains("OwlCommander.exe"),
            "{d}"
        );
        // Our rule → allowed.
        let ours = rule(
            "OwlCommander OwlPeer Direct (TCP 19427)",
            true,
            EXE,
            "19427",
        );
        assert_eq!(
            evaluate(&[on(2)], std::slice::from_ref(&ours), exe, 19427).0,
            FirewallState::Allowed
        );
        // Wrong port / UDP / disabled / outbound / other profile → still blocked.
        let mut udp = ours.clone();
        udp.protocol = 17;
        let mut off = ours.clone();
        off.enabled = false;
        let mut out = ours.clone();
        out.inbound = false;
        let mut private_only = ours.clone();
        private_only.profiles = 2;
        for (r, why) in [
            (rule("p", true, EXE, "19428"), "port"),
            (udp, "udp"),
            (off, "disabled"),
            (out, "outbound"),
            (private_only.clone(), "profile"),
        ] {
            assert_eq!(
                evaluate(&[on(4)], &[r], exe, 19427).0,
                FirewallState::Blocked,
                "{why}"
            );
        }
        assert_eq!(
            evaluate(&[on(2)], &[private_only], exe, 19427).0,
            FirewallState::Allowed
        );
        // Any-program port rule and any-protocol rules allow.
        let mut any_proto = rule("anyproto", true, "", "19427");
        any_proto.protocol = 256;
        assert_eq!(
            evaluate(&[on(1)], &[any_proto], exe, 19427).0,
            FirewallState::Allowed
        );
        // Store-app (package) and service-scoped rules with no program path
        // do not apply to a desktop exe (the live false positive).
        let mut store = rule("Microsoft Store", true, "", "");
        store.package = "S-1-15-2-1234".into();
        let mut svc = rule("svc", true, "", "");
        svc.service = "Dnscache".into();
        let mut capability = rule("Microsoft Store", true, "", "");
        capability.owner = "S-1-5-21-1-2-3-1001".into();
        assert_eq!(
            evaluate(&[on(4)], &[store, svc, capability], exe, 19427).0,
            FirewallState::Blocked
        );
        // A block rule for the program (dismissed prompt) wins over an allow.
        let block = rule("owlcommander.exe", false, EXE, "");
        let (s, d) = evaluate(&[on(2)], &[ours.clone(), block], exe, 19427);
        assert_eq!(s, FirewallState::Blocked);
        assert!(d.contains("block rule"), "{d}");
        // Firewall off, or default-allow → allowed; no profile → unknown.
        let mut disabled = on(4);
        disabled.enabled = false;
        assert_eq!(
            evaluate(&[disabled], &[], exe, 19427).0,
            FirewallState::Allowed
        );
        let mut default_allow = on(2);
        default_allow.default_inbound_allow = true;
        assert_eq!(
            evaluate(&[default_allow], &[], exe, 19427).0,
            FirewallState::Allowed
        );
        assert_eq!(evaluate(&[], &[], exe, 19427).0, FirewallState::Unknown);
        // Two active profiles: blocked if either blocks.
        assert_eq!(
            evaluate(
                &[on(2), on(4)],
                &[rule("x", true, EXE, "19427")],
                exe,
                19427
            )
            .0,
            FirewallState::Allowed
        );
        let mut priv_rule = rule("x", true, EXE, "19427");
        priv_rule.profiles = 2;
        assert_eq!(
            evaluate(&[on(2), on(4)], &[priv_rule], exe, 19427).0,
            FirewallState::Blocked
        );
    }

    #[test]
    fn allow_script_quotes_the_path_and_scopes_the_rule() {
        let s = allow_script(r"D:\O'Neil\OwlCommander.exe", 19427);
        assert!(s.contains(r"$exe = 'D:\O''Neil\OwlCommander.exe'"), "{s}");
        assert!(s.contains("-Program $exe -Protocol TCP -LocalPort 19427"));
        assert!(s.contains("-Program $exe -Protocol UDP -LocalPort 19428"));
        assert!(s.contains("-Direction Inbound -Action Allow"));
        assert!(s.contains("'OwlCommander OwlPeer Direct (TCP 19427)'"));
        assert!(s.contains("'OwlCommander OwlPeer Discovery (UDP 19428)'"));
        assert!(s.contains("$_.Action -eq 'Block'"));
        // Round-trips through the UTF-16LE base64 used for -EncodedCommand.
        assert!(!crate::elevate::encode_ps_command(&s).is_empty());
    }

    /// Reads the real policy of this PC (no change). Run with `--ignored`.
    #[test]
    #[ignore = "reads this machine's firewall policy"]
    fn live_firewall_check_prints_verdict() {
        // `OWL_FW_EXE` checks another program (e.g. the installed app).
        let exe = std::env::var("OWL_FW_EXE").unwrap_or_else(|_| current_program());
        let t0 = std::time::Instant::now();
        let r = check(Path::new(&exe), 19427);
        eprintln!("{} ({:?})", r.to_json(), t0.elapsed());
        assert!(!r.detail.is_empty());
    }
}
