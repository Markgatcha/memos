# Homebrew packaging

`memos.rb` is the Homebrew formula for the `memos` CLI. It installs the
published `@mem-os/sdk` npm tarball with Homebrew's Node.js, so users get the
CLI without managing a Node version themselves:

```bash
brew install Markgatcha/memos/memos
memos --help
```

That command resolves to the tap repository **`Markgatcha/homebrew-memos`**,
file `Formula/memos.rb`. The tap does not exist yet; creating it is a
one-time maintainer step.

## One-time setup: create the tap

1. Create a public GitHub repository named exactly `homebrew-memos` under
   `Markgatcha` (Homebrew maps `Markgatcha/memos` to
   `github.com/Markgatcha/homebrew-memos`).
2. Copy `packaging/homebrew/memos.rb` from this repo to `Formula/memos.rb`
   in the tap and push it.
3. On a Mac (or Linux with Homebrew), check it the way Homebrew will:

   ```bash
   brew tap Markgatcha/memos
   brew audit --strict --online Markgatcha/memos/memos
   brew install --build-from-source Markgatcha/memos/memos
   brew test Markgatcha/memos/memos
   ```

4. To let releases update the tap automatically, create a fine-grained
   personal access token with **Contents: read and write** on
   `Markgatcha/homebrew-memos` only, and save it in this repository as the
   Actions secret `HOMEBREW_TAP_TOKEN`.

## On every release

The `homebrew` job in `.github/workflows/publish.yml` runs after the npm
publish and calls `scripts/update-homebrew-formula.mjs`, which:

1. reads the published version's `dist.tarball` and `dist.integrity` from
   the npm registry (retrying while the new version propagates),
2. downloads the tarball and refuses to continue unless its SHA-512 matches
   the registry's integrity,
3. rewrites `url` and `sha256` in the formula.

The rendered formula is uploaded as the `homebrew-formula` artifact and, when
`HOMEBREW_TAP_TOKEN` is set, committed to the tap as `memos <version>`.
Without the secret, download the artifact and commit it by hand.

The copy in this repository is the template the job renders from; refresh it
after a release with

```bash
node scripts/update-homebrew-formula.mjs --version <new-version>
```

so its checksum never refers to a tarball that is no longer the latest.

## Notes

- `std_npm_args` builds native modules from source, so `better-sqlite3`
  compiles during install (`uses_from_macos "python" => :build` provides
  node-gyp's Python on Linux; macOS uses the system one with the Command
  Line Tools).
- The formula's test runs `memos --help`; it needs no database.
- `livecheck` follows the npm `latest` dist-tag.
