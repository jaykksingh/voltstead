//! `voltstead` command line: run the local server or print a checksum.

use std::net::TcpListener;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};

use vs_model::colony::{Colony, DEFAULT_SEED};
use vs_server::App;

const USAGE: &str = "Voltstead - colony builder with a real power grid (UI prototype)

Usage:
  voltstead serve [--port N] [--seed S] [--web DIR]
      Serve the game at http://127.0.0.1:N/ (default port 8080, seed 7).
  voltstead checksum [--seed S]
      Print the checksum of the sample colony for a seed.
  voltstead help
";

struct Options {
    port: u16,
    seed: u64,
    web: Option<PathBuf>,
}

fn parse(args: &[String]) -> Result<Options, String> {
    let mut o = Options {
        port: 8080,
        seed: DEFAULT_SEED,
        web: None,
    };
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{a} needs a value"));
        match a.as_str() {
            "--port" => {
                o.port = value()?
                    .parse()
                    .map_err(|_| "--port must be 1-65535".to_string())?
            }
            "--seed" => {
                o.seed = value()?
                    .parse()
                    .map_err(|_| "--seed must be a whole number".to_string())?
            }
            "--web" => o.web = Some(PathBuf::from(value()?)),
            other => return Err(format!("unknown option {other}")),
        }
    }
    Ok(o)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first() else {
        eprint!("{USAGE}");
        return ExitCode::from(2);
    };
    let opts = match parse(&args[1..]) {
        Ok(o) => o,
        Err(e) => {
            eprintln!("error: {e}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    match cmd.as_str() {
        "serve" => {
            let web = opts.web.unwrap_or_else(vs_server::default_web_root);
            if !web.join("index.html").is_file() {
                eprintln!("error: no index.html in {}", web.display());
                return ExitCode::FAILURE;
            }
            let listener = match TcpListener::bind(("127.0.0.1", opts.port)) {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("error: cannot listen on 127.0.0.1:{}: {e}", opts.port);
                    return ExitCode::FAILURE;
                }
            };
            let port = listener.local_addr().map(|a| a.port()).unwrap_or(opts.port);
            println!(
                "Voltstead running at http://127.0.0.1:{port}/ (seed {})",
                opts.seed
            );
            println!("Serving the client from {}", web.display());
            let app = Arc::new(Mutex::new(App::new(opts.seed)));
            if let Err(e) = vs_server::run(listener, app, web) {
                eprintln!("error: {e}");
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        "checksum" => {
            let c = Colony::generate(opts.seed);
            println!("{} {}", opts.seed, vs_model::colony_checksum(&c));
            ExitCode::SUCCESS
        }
        "help" | "--help" | "-h" => {
            print!("{USAGE}");
            ExitCode::SUCCESS
        }
        other => {
            eprintln!("error: unknown command {other}\n\n{USAGE}");
            ExitCode::from(2)
        }
    }
}
