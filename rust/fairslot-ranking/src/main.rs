use std::io::{self, Read, Write};
use std::process::ExitCode;

const MAX_BYTES: u64 = 128 * 1024;

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut body = Vec::new();
    io::stdin()
        .lock()
        .take(MAX_BYTES + 1)
        .read_to_end(&mut body)?;
    if body.len() as u64 > MAX_BYTES {
        return Err("request exceeds 128 KiB".into());
    }
    let request = serde_json::from_slice(&body)?;
    let result = fairslot_ranking::rank(request)?;
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut stdout, &result)?;
    stdout.write_all(b"\n")?;
    stdout.flush()?;
    Ok(())
}

fn main() -> ExitCode {
    if let Err(error) = run() {
        eprintln!("fairslot-ranking: {error}");
        return ExitCode::from(1);
    }
    ExitCode::SUCCESS
}
