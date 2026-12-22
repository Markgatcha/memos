use std::env;
use std::path::PathBuf;
use std::process;

fn run() -> Result<i32, String> {
    let mut args = env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == "sdk") {
        // Preserve SDK flags (including --help), stdin and the child exit code.
        // Never resolve another `memos` on PATH or install a package implicitly.
        let entry = env::var_os("MEMOS_SDK_CLI")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute() && p.is_file())
            .ok_or("Set MEMOS_SDK_CLI to the absolute path of the SDK's dist/cli.js")?;
        let status = process::Command::new("node")
            .arg(entry)
            .args(args)
            .status()
            .map_err(|err| format!("Cannot start the SDK with Node.js: {err}"))?;
        return Ok(status.code().unwrap_or(1));
    }
    memos_desktop::cli::run_from_env()?;
    Ok(0)
}

fn main() {
    match run() {
        Ok(code) => process::exit(code),
        Err(err) => {
            eprintln!("error: {err}");
            process::exit(1);
        }
    }
}
