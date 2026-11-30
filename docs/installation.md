# Installation

Let's get MemOS running on your machine. Pick your path below — every one of them ends with the same thing: a memory layer that works entirely offline.

!!! info "What you'll need"
    - **TypeScript path:** Node.js 18+ and your package manager of choice
      (the published `@mem-os/sdk` works with npm, pnpm, or yarn;
      building MemOS itself from source uses pnpm)
    - **Python path:** Python 3.11+ and pip (plus Node.js 18+ — the Python server drives the TypeScript SDK)
    - **Docker path:** Docker and Docker Compose
    - About 5 minutes and zero API keys

!!! tip "First run: `memos init`"
    After installing the CLI (option 1), run `memos init` — an interactive
    wizard that picks your database path and embedding provider, runs a
    store→search→forget smoke test, and saves your choices to
    `~/.memos/config.json` (`memos init --yes` accepts all defaults for
    scripts; non-TTY stdin is auto-detected too). Environment variables
    (`MEMOS_DB_PATH`, `MEMOS_EMBEDDING_*`) always override the saved config.

## Option 0 — one-line install (no Node.js required)

The easiest way to get the `memos` CLI. Downloads Node.js for you if you
don't have it — no sudo, no compiler, everything lives under `~/.memos`:

```bash
curl -fsSL https://raw.githubusercontent.com/Markgatcha/memos/main/scripts/install.sh | sh
```

Then add `~/.memos/bin` to your PATH (the installer prints the exact lines)
and run `memos init`.

## Homebrew (macOS and Linux)

```bash
brew install Markgatcha/memos/memos
memos --help
```

The formula installs the published `@mem-os/sdk` npm package with
Homebrew's own Node.js, so you do not manage a Node version yourself.
It lives in the tap `Markgatcha/homebrew-memos`; the source of the formula
and how releases update it are in
[`packaging/homebrew/`](https://github.com/Markgatcha/memos/tree/main/packaging/homebrew).
(The tap is created once by the maintainer; until it exists, install with
npm or the one-line installer above.)

## Windows (PowerShell installer)

`install.ps1` is the Windows counterpart of the shell installers. It runs
in Windows PowerShell 5.1 and PowerShell 7, needs no administrator rights,
and never edits your PATH (when an install directory is not on PATH it
prints the exact command to add it yourself).

What it does:

1. Checks for **Node.js 20+** (with npm) and **Python 3.11+** (`py -3`,
   `python`, or `python3`), and stops with a clear message and an install
   hint (`winget install OpenJS.NodeJS.LTS`, `winget install
   Python.Python.3.13`) if either is missing or too old.
2. Installs the CLI: `npm install --global @mem-os/sdk` (npm's global prefix
   on Windows is `%APPDATA%\npm`, a per-user directory).
3. Installs the Python server: `pip install --user mem-os-python` (or into
   the active virtualenv), which provides `memos-server`.
4. With `-Yes`, runs `memos init --yes`; otherwise offers to run the
   interactive `memos init`.
5. Prints the next commands to run.

```powershell
# from a clone of the repo
.\install.ps1 -DryRun   # run the checks and print every install command
.\install.ps1           # install, then offer `memos init`
.\install.ps1 -Yes      # install and run `memos init --yes`, no prompts
```

Without cloning:

```powershell
irm https://raw.githubusercontent.com/Markgatcha/memos/main/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1 -DryRun
```

| Flag | Effect |
|------|--------|
| `-DryRun` | Run the version checks, print the install commands, change nothing |
| `-Yes` | No prompts; run `memos init --yes` at the end |
| `-SkipPython` | CLI only: skip the Python check and `memos-server` install |
| `-NoInit` | Never run `memos init` |
| `-Version 1.6.27` | Pin `@mem-os/sdk` / `mem-os-python` to a version |

## Option 1 — npm (TypeScript / Node.js)

The fastest way in if you live in JavaScript.

**Step 1. Install the SDK**

```bash
npm install @mem-os/sdk
```

**Step 1b. Get the `memos` CLI**

The SDK ships a `memos` command-line tool. Either install it globally:

```bash
npm install -g @mem-os/sdk
memos --help
```

…or run it without installing via `npx` (prefix every command with `npx -y @mem-os/sdk`):

```bash
npx -y @mem-os/sdk --help
npx -y @mem-os/sdk store "User prefers dark mode"
```

The examples below assume a global install — swap in the `npx` form if you prefer.

**Step 2. Create your first memory**

Drop this into a file called `memory.mjs`:

```javascript
import { MemOS } from "@mem-os/sdk";

const memos = new MemOS();
await memos.init();

await memos.store("MemOS was installed on a Tuesday", { type: "fact" });
const results = await memos.search("when was MemOS installed?");
console.log(results[0].node.content);
```

**Step 3. Run it**

```bash
node memory.mjs
# → MemOS was installed on a Tuesday
```

**Step 4. Believe it**

Run it again. And again. The memory is still there every time — it's in `~/.memos/memos.db`, a plain SQLite file you own.

## Option 2 — Python (PyPI)

The Python package lives on PyPI as **`mem-os-python`** (the npm distribution is `@mem-os/sdk`). It wraps the TypeScript SDK, so you'll also need Node.js 18+ on your PATH.

**Step 1. Install from PyPI**

```bash
pip install mem-os-python
```

Want the framework adapters too? Grab them in one go:

```bash
pip install "mem-os-python[langchain]"   # LangChain adapter
pip install "mem-os-python[ollama]"      # Ollama adapter
pip install "mem-os-python[all]"         # both of the above
```

Prefer living on the bleeding edge? Install from source instead:

```bash
git clone https://github.com/Markgatcha/memos.git
cd memos
pnpm install && pnpm build   # compile the TypeScript SDK
pip install -e ".[all]"
```

**Step 2. Start the memory server**

```bash
memos-server
# → Listening on http://localhost:7400

The server binds `127.0.0.1` by default. Set `MEMOS_HOST=0.0.0.0` to expose it, and set `MEMOS_API_KEY` so clients must send `Authorization: Bearer <key>`:

```bash
MEMOS_API_KEY=change-me memos-server
curl -H "Authorization: Bearer change-me" http://localhost:7400/api/mem/count
```

`/health` stays public for probes.
```

**Step 3. Store and recall**

From another terminal:

```bash
curl -X POST http://localhost:7400/api/mem/store \
  -H "Content-Type: application/json" \
  -d '{"content": "User prefers dark mode", "type": "preference"}'

curl -X POST http://localhost:7400/api/mem/search \
  -H "Content-Type: application/json" \
  -d '{"query": "dark mode", "limit": 5}'
```

Or from Python:

```python
import requests

BASE = "http://localhost:7400/api/mem"
requests.post(f"{BASE}/store", json={"content": "User prefers dark mode", "type": "preference"})
print(requests.post(f"{BASE}/search", json={"query": "dark mode", "limit": 5}).json())
```

**Step 4. Check the health endpoint**

```bash
curl http://localhost:7400/health
```

If you get JSON back, you're running.

## Option 3 — Docker

For when you'd rather not install anything at all.

**Prebuilt image (GHCR).** Release tags are published to GitHub Container
Registry for `linux/amd64` and `linux/arm64` (from the release after
v1.6.27 onward):

```bash
docker run -d --name memos -p 7400:7400 -v memos-data:/data ghcr.io/markgatcha/memos:latest
curl http://localhost:7400/health
```

| Tag | Meaning |
|-----|---------|
| `latest` | Newest stable release |
| `1.6.28`, `1.6` | An exact release, or the newest patch of a minor line |
| `sha-<short>` | The image built from one commit |

The database lives at `/data/memos.db` on the mounted volume (`MEMOS_DB_PATH`
overrides it); nothing is baked into the image. Pass `-e MEMOS_API_KEY=...`
to require a bearer token on `/api/mem/*`. `docker run --rm
ghcr.io/markgatcha/memos:latest --help` lists the server options.

**Or build it yourself with Compose.**

**Step 1. Clone and start**

```bash
git clone https://github.com/Markgatcha/memos.git
cd memos
docker compose up -d
```

**Step 2. Verify**

```bash
curl http://localhost:7400/health
```

**Step 3. Explore**

The interactive API docs are at [http://localhost:7400/docs](http://localhost:7400/docs) — a nice way to poke at every endpoint without writing code.

To stop: `docker compose down`. Your memories survive in the mounted volume.

## Verifying your install

Whichever path you took, this is the moment of truth:

1. Store a memory.
2. **Restart the process** (or the container).
3. Search for it.

If step 3 finds it, MemOS is working. That's the whole promise — memory that survives restarts.

## Troubleshooting

**`memos-server: command not found`**
The pip install didn't put scripts on your PATH. Try `python -m memos.server.main` from the repo root, or reinstall with `pip install -e .` inside a virtualenv.

**Port 7400 already in use**
Something else is on that port. Set a different one via the `MEMOS_PORT` environment variable: `MEMOS_PORT=7500 memos-server`.

**Search returns nothing right after storing**
Embeddings are generated locally on first store — give it a beat, and check that the store call returned a node ID. If you're using the embedding-backed search, the local model downloads once on first use.

**Windows path issues**
MemOS works fine on Windows, but if your database ends up somewhere unexpected, point `MEMOS_DB_PATH` at a file you control: `MEMOS_DB_PATH=C:\data\memos.db memos-server`. By default it lives at `~/.memos/memos.db`.

## Where to next?

- [API Reference](api-reference.md) — every method, documented
- [Adapters](adapters.md) — hook MemOS into Ollama, LangChain, or CrewAI
- [Back to home](index.md)
