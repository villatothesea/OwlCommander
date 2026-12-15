//! Headless NDJSON JSON-RPC backend bridge (`owl-bridge.exe`) for OwlCommander NSH.
//!
//! Reads one JSON request per line from stdin, writes JSON responses and push
//! events (`watch.changed`, `task.update`, `shell.output`) to stdout. All logic
//! lives in the `owl_bridge` library; this binary only selects the transport.
//!
//! `owl-bridge.exe --elevated-worker --elev-parent=PID --elev-pipe=NAME` is
//! the hidden UAC worker of decision 0064: it serves read-only volume
//! handles to the verified parent process and nothing else.
//!
//! `owl-bridge.exe --host [--port=19427] [--relay=wss://…] [--relay-token=…]
//! [--config-dir=DIR] [--share-root=DIR] [--advertise=ip:port,…]
//! [--print-offer]` runs a headless OwlPeer host (ADR 0079) until the process
//! is stopped. No relay is built in: without `--relay` it is direct-only.
//!
//! `owl-bridge.exe --peer <pair|hosts|connect|ls|put|get|mkdir|rm|probe|unpair>
//! …` is the headless OwlPeer client; each command prints one JSON document
//! (see `owlpeer::cli::USAGE`).

fn main() -> anyhow::Result<()> {
    owl_bridge::crash_log::install();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == owl_bridge::elevate::WORKER_FLAG) {
        let code = match owl_bridge::elevate::parse_worker_args(args) {
            Some(worker) => owl_bridge::elevate::run_worker(&worker),
            None => 2,
        };
        std::process::exit(code);
    }
    if args.iter().any(|a| a == "--host") {
        return owl_bridge::owlpeer::run_headless_host(&args);
    }
    if args.iter().any(|a| a == "--peer") {
        match owl_bridge::owlpeer::cli::run(&args) {
            Ok(v) => {
                println!("{}", serde_json::to_string_pretty(&v)?);
                return Ok(());
            }
            Err(e) => {
                eprintln!("error: {e:#}");
                std::process::exit(1);
            }
        }
    }
    owl_bridge::run_stdio()
}
