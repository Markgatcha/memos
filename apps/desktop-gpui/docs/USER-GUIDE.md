# MemOS Desktop — User Guide

[Get started](#try-it-in-two-minutes) · [Search](#searching) · [Keyboard shortcuts](#keyboard-shortcuts) · [Check performance](#find-a-slow-read) · [Troubleshooting](#troubleshooting)

## Try it in two minutes

Open **Explore sample** on the welcome screen. If you already have a store,
open PowerShell in the folder with the app and run `.\memos-desktop.exe --sample`.
On macOS or Linux, use the path to your executable followed by `--sample`.
Developers can [build and launch the sample](../README.md#try-it-locally) from source.

The sample contains 16 fictional memories. **Exit sample** closes that window.
Your personal store stays separate.

![Sample workspace showing Store health, namespace shortcuts and a list of 16 memories](images/sample-workspace.jpg)

1. Select **Atlas** under **Namespaces**. If the window shows icons alone, expand the sidebar first. You should see six matches.
2. Press `/`, enter `type:decision install` and press Enter. The type becomes a chip. Two notes describe different package managers.
3. Open **pnpm install - current**. Under **Contradictions**, choose **Compare** to read the older instruction beside it.
4. Close the comparison with Esc. Choose **Performance** at the bottom right. Look at **Search & filters** and **Inspector** to see the reads you just made.
5. Close Performance. Choose **Reset** beside Views to clear the search and return to all memories.

For more, try the [Recall Lab walkthrough](#try-a-conflict-in-the-sample) or [find a slow read](#find-a-slow-read).

## The big idea in 30 seconds

MemOS keeps **one memory store** (`~/.memos/memos.db`, SQLite) that your AI
tools share through MCP. The desktop app is a fast, private, read-first
window into that store: browse, search, inspect, and understand what your
tools remember — and what they will recall. It opens the database
**read-only** by default; writes happen only when you enable write mode or
run an explicit action such as Optimize store (indexes only, never rows).

## Surfaces

| Surface | Shortcut | What it is for |
|---|---|---|
| Memories (List) | `Ctrl/Cmd+1` | The searchable, filterable store. Your home base. |
| Graph | `Ctrl/Cmd+2` | How memories connect. Namespace and contradiction views, focus mode, 3D preview. |
| Today | `Ctrl/Cmd+3` | Needs-review items, changes in the last 24h, expiring memories. |
| Review | `Ctrl/Cmd+4` | Approve or reject pending memories, in order, with progress. |
| Inspector | `I` | Detail pane for the selected memory: provenance, trust, validity, metadata. |
| Recall Lab | `R` | Simulate a prompt locally and compare what enters, leaves or moves. |
| Command palette | `Ctrl/Cmd+K` | Find actions by name or jump to a loaded memory. |
| Performance | Bottom bar or command palette | Check local timings and copy a short report. |

The sidebar (bottom-left, under **Tools**) always shows two hints:
`?` **Shortcuts** and `/` **Search**. The full shortcut sheet is also in the
overflow menu and in the palette ("Keyboard shortcuts").

### Getting started

After you finish onboarding, the sidebar suggests one task at a time.
Open **Connect a tool** to see setup instructions. MemOS checks for an
existing connection without changing the tool's configuration. After connecting,
open that step again to recheck, or choose **Skip this step** if you work
locally. Next, submit a search with `Enter`. Select a result, open **Copy a
pack**, check the preview and choose **Copy**. Nothing is sent to an agent.
An empty pack doesn't finish the checklist. You can skip any step, including
on an empty store. Progress survives restart. The palette offers **Getting
started** and **Skip this step**; when finished, use the usual `?` and `/` hints.

### Try a conflict in the sample

![Compare memories places the newer pnpm decision beside the older npm instruction](images/compare-decisions.jpg)

Open **Explore sample** from onboarding or start with `--sample`. Choose
**Compare notes** (`X` with nothing selected) to see why the old README
and the newer team decision disagree. Close the comparison and choose
**Try Recall Lab** to run `install dependencies` against these sample notes.

1. Choose **Set baseline** to remember the current prompt order.
2. **Mute** the older `npm install` result. The newer `pnpm install` note
   stays in the prompt. Muting does not change the store.
3. Choose **Show changes** to see which slot disappeared and how the token
   estimate changed. **Show results** returns to the ranked list.

On your own store, press `R` to open the lab. Change the query and press
`Enter`, or change the time, budget or ordering to rerun. The comparison
uses the memories that fit in the prompt, not every search hit. A move
means the same memory ID occupies a different prompt slot; this is not
a text diff. **Copy prompt** copies only the current run. Clearing the
baseline or closing the lab discards the comparison. This is a local
simulation, not a record of what a connected agent actually received.

### Inspecting a memory

Click or right-click a row, or highlight it and press `Enter`. The inspector
is the action panel for that row: copy text, citation or Markdown, pin it,
preview a pack or reveal it in Graph. Related actions appear when relevant;
editing requires write mode. **Similar memories** (also in the palette) uses
the selected note's stored model and dimension, shown above the results.
It compares local vectors only, without contacting a provider. Open a result
to inspect it. A note without a usable embedding has no suggestions.

Graph groups large result sets. A **Showing first ...** notice means that
the projection reached a scan limit, not that other links are missing from
the store. Link limits apply *before* filtering by visible endpoints.

### Projects and packs

Choose a namespace in the sidebar to narrow the current search. Choosing it
again removes just that filter. The arrows move through four names at a time,
ordered by the number of memories in each namespace. These numbers cover the
whole store. The header above the list counts your filtered results. If a
namespace is outside the 250 shown in the sidebar, enter its exact name as
a scope, such as `ns:Atlas`, followed by a space.

Choose **Pin as project** in the sidebar or palette to save a shortcut.
Projects are saved views containing just a namespace. Existing namespace-only
views appear here automatically. Use the view menu to rename or delete a
project without deleting memories. **Project context pack** selects that
whole namespace, clearing temporary filters and ignoring individual pins.
Review the included count and budget before copying. `P` pins an individual
memory only for the current session.

### Review a context pack

Use **+** at the end of a list row to pin it without opening the inspector.
You can keep collecting across searches. Choose **Context pack** or press `C`.
Pins take priority over a selected memory. With neither, you get **Current
view**, which reads the first 60 matches in order.

![Reviewing the sample pack after excluding both flagged memories](images/context-pack.jpg)

Try this in the sample with **Current view**, **Plain** and no filters:

1. Select **Exclude flagged (2)**. The two memories involved in the same
   conflict drop out. The pack now includes 14 of 16 memories. Neither note
   has been changed or deleted.
2. Choose **Restore** beside **pnpm install - current**. Leave the old npm
   instruction out. You now have 15 memories. **Restore** with a count
   brings back all excluded memories in the displayed source.
3. Switch to **JSON**, then **Preview**. Check the actual text before
   choosing **Copy pack**. The app copies to the clipboard, not to an agent.

**Excluded** means you left it out. **Over budget** means it didn't fit;
a smaller memory later in the list can still fit. Row estimates cover each
formatted entry. The meter includes separators and headers too. It estimates
one token per four characters, not a particular model's tokenizer. If no
eligible memory fits, **Copy over budget** offers the first one in full.
Exclude everything to disable copying.

Changing the format, budget or source preserves exclusions while the dialog
is open. Closing it resets exclusions, not pins. In **Pinned**, use the X
to unpin one memory or **Clear pins** to start over.

### Capture and consent

With write mode on, `Mod+N` opens capture. Use `#tag`, `ns:work` or
`type:decision` to organize a draft. **Send to Review** stages it under
**Review → Needs approval**. This also applies to a new memory made with
**More fields**. Select a draft to read it. **Approve** writes through the
configured writer; **Reject** discards it. **Unapproved desktop drafts are
held in memory and disappear when you close the app.** This does not change
how long an agent's stored review requests last.

### Sharing a snapshot

Choose **Export HTML** in Settings or **Export HTML snapshot** in the palette.
The file contains current memory **text across the entire store**, not just
the visible project. It works offline without scripts, excludes quarantined
and pending entries, and omits metadata, tags and IDs. MemOS scrubs paths and
local identifiers, but cannot recognize every secret in prose. Read the file
before sharing. Use the sample workspace for public demos.

## Searching

Press `/` to focus search. Press `Ctrl/Cmd+/` for **Syntax**, completions and recent
searches. Add a space or press Enter after a scope to make a chip. Click its
× to remove it, or press Backspace in an empty search field to remove the last chip.

| Try this | What it finds |
| --- | --- |
| `ns:Atlas type:decision install` | The sample's two installation decisions |
| `has:contradiction` | Memories marked as conflicting |
| `tag:rust after:2026-01-01` | Entries tagged rust created on or after that UTC date |
| `trust:<0.5` | Entries with trust below 50% |
| `is:untouched` | Memories with no update in the last 90 days |
| `is:quarantined` | Entries held for review or flagged as unsafe |
| `[mem:a3f9]` | IDs starting with the given hexadecimal prefix, ignoring hyphens |

**Matching all terms** means every retained search word must match. If there
are no such results in the current filters, MemOS tries **Matching any term**.
The filters still apply. A match inside the body can be absent from its short
preview. Open the memory to read the full text.

**Substring search** means the store has no full-text table. Use a short,
continuous phrase. Search checks the literal phrase in the content or
summary, so `install dependencies` and `dependencies install` can differ.

### Navigating long results

The initial list shows up to 500 memories. Near the bottom, another 250 load
at a time. After 5,000 rows, the header shows the range still in memory,
such as **251–5,250 of 50,000 memories**. Choose **Back to first** to reload
the start with the same filters and sort. This only changes which rows appear.

## Keyboard shortcuts

`Mod` = `Ctrl` on Windows/Linux, `Cmd` (`⌘`) on macOS. Single keys work
whenever no text field has focus.

### Move around

| Action | Keys |
|---|---|
| Next / previous | `J` / `K` |
| First / last | `Home` / `End` |
| Open in inspector | `Enter` |
| Show or hide inspector | `I` |
| Close pane, dialog or menu | `Esc` |

### Go to

| Action | Keys |
|---|---|
| List | `Mod+1` |
| Graph | `Mod+2` |
| Today | `Mod+3` |
| Review | `Mod+4` |
| Command palette | `Mod+K` |
| Settings | `Mod+,` |

### Search

| Action | Keys |
|---|---|
| Focus search | `/` |
| Search syntax and recent | `Mod+/` |
| Remove last scope chip | `⌫` |

### Work with memories

| Action | Keys |
|---|---|
| Capture a memory | `Mod+N` |
| Send capture to Review | `Mod+Enter` |
| Global capture (opt-in) | `Cmd+Option+Shift+M` on macOS, `Ctrl+Alt+Shift+M` elsewhere |
| Context pack | `C` |
| Recall Lab | `R` |
| Set or clear the baseline in Recall Lab | `Mod+B` |
| Switch between changes and results in Recall Lab | `Mod+D` |
| Pin to context pack | `P` |
| Compare with conflict | `X` |
| Keyboard shortcuts sheet | `?` |

### Graph

| Action | Keys |
|---|---|
| Step through nodes | `←` / `→` |
| Focus neighborhood | `F` |
| 3D preview (Namespace / Contradictions) | `D` |
| Orbit left / right | `[` / `]` |
| Zoom in / out | `+` / `-` |
| Fit to view | `0` |

## Settings worth knowing (`Ctrl/Cmd+,`)

- **Theme / default view** — what you land on at startup.
- **Row density** — Comfortable (64px rows) or Compact (48px) at standard size.
- **Text scale** — choose Standard (100%) or Large (120%) for memory previews,
  list metadata and inspector reading text. Row heights grow with the text.
  The setting is saved separately from density. Use **Toggle text scale**
  in the palette to switch instantly without animation.
- **Global capture** — off by default. **Toggle global capture** registers
  `Cmd+Option+Shift+M` on macOS or `Ctrl+Alt+Shift+M` elsewhere while the app is running. It brings MemOS forward
  without reading the clipboard, enabling writes or submitting a draft. If
  another app owns the shortcut or your desktop doesn't support it, use
  `Mod+N` in MemOS. Turn it off to release the key.
- **Write mode + writer command** — off by default (pure read-only). Turn on
  only when you want approved captures, edits and review decisions to write through your
  configured writer.
- **Check for updates** — opt-in update checks.
- **Crash reporting** — first-run opt-in only; nothing uploads without it.
- **Saved views** — named filter combinations in the sidebar.
- **Optimize store** — adds any missing read-path indexes (recency,
  namespace, type, importance, …). Idempotent, never changes memories.
  Run it once on stores created by older SDKs if lists feel slow.

## Store health

Choose **Store health** above Views, or find it with `Ctrl/Cmd+K`. The score
runs from 0 to 100. The issue count refers to categories that need attention.
For example, 30 conflicts make one review category. Expand the report to see
affected counts and actions. Informational items appear under **Good to know**.

If the report lists missing indexes, **Optimize store** can add supported
indexes in a personal session. It changes the database schema. Sample,
backup and safe-mode sessions keep the store read-only. The optimization
does not build a full-text table.

## Find a slow read

![Performance panel showing sample search and inspector times, with Reset reads and Copy timings](images/performance.jpg)

*This example shows three searches and one inspector read. The unused rows
have dashes. The numbers will vary with your machine and store.*

1. Open **Performance** in the bottom bar or with `Ctrl/Cmd+K` → **Performance**.
2. Choose **Reset reads**, close with Esc and repeat the slow action three times.
3. Reopen **Performance**. Compare **Last** with **Median**. A high last value
   with a low median points to an occasional delay. A high median means
   several reads were slow.
4. Choose **Store health** to check the indexes, or **Copy timings** to put
   a short report on the clipboard. Review it before sharing.

| Readout | What it measures |
| --- | --- |
| First frame | Elapsed time from process start until the first frame |
| First list ready | Elapsed time until the first page is available. It can finish before the first frame. |
| Search & filters | A list query and any count it needed, including changes to the sort |
| Next page | A continuation as you scroll |
| Inspector | A selected memory and its related data, including similar memories when requested |
| Graph data | The graph snapshot before layout and drawing |

Each row keeps the latest 24 completed reads in this window. Bars run from
oldest to newest on a shared scale. A dash means no measurement is available.
Failed reads count toward **Runs** and are excluded from the median.
**Reset reads** leaves the two startup times intact. Closing the window
discards the panel's history.

The report includes versions, platform, search mode, timings and failure
categories. It omits paths, memory text, search text and IDs. Nothing is sent
automatically by the panel. For hard-to-reproduce issues, see the
[debugging guide](DEBUGGING.md).

## First run

Onboarding validates your store path before accepting it:

1. `--db <path>` flag, else
2. `MEMOS_DB` environment variable, else
3. the saved onboarding choice, else
4. `~/.memos/memos.db`.

No store yet? Onboarding offers the sample store and the CLI init command
(`memos init` paths are shown with copy buttons). Esc goes back a step;
nothing is written until a store validates.

## Feeling fancy? Animation & accessibility

- Decorative animation automatically respects your OS reduced-motion
  setting (Windows client-area animation, macOS Reduce Motion, Linux
  `GTK_ENABLE_ANIMATIONS`), plus `MEMOS_REDUCED_MOTION=1` and `--no-fun`.
- Interactive elements carry roles and labels for assistive tooling;
  focus is visible on buttons and rows.
- The graph's Constellation drift pauses when the window is in the
  background.

## Get a prompt from the portable CLI

Open a terminal in the extracted ZIP. On Windows, try:

```powershell
.\memos-read.exe --sample search "install dependencies" --strict
.\memos-read.exe --sample recall-lab "install dependencies" --linear
.\memos-read.exe --sample pack "install dependencies" --exclude atlas-npm --format markdown
```

The first command finds both installation instructions. The second explains
the simulated ranking. The third prints a prompt with the current pnpm note
and leaves out the old npm note. It does not edit the sample or send the
prompt anywhere. Use full IDs with `--exclude`; review text before sharing.

### Check recall accuracy

1. In the sample, open **Try Recall Lab**, then **Accuracy**. The default
   `pnpm install` check flags `atlas-npm`. Choose **Inspect** to see why:
   both instructions contain `install`.
2. Select **100%** under **Term coverage**. Go back to **Accuracy**. All five
   example checks now pass. This requires each note to match every distinct
   query term, not just one. Partial evidence can still be useful, so try
   **50%** or **Off** when a question uses different words from your notes.
3. Choose **Why this note?**, enter `atlas-npm` and choose **Check ID**.
   The decision distinguishes coverage, budget, exclusion, namespace,
   validity, quarantine and absence from the candidate set. Explanations
   are local simulations, not logs from the assistant.
4. Open **History** with a full ID. The selected row is highlighted.
   Recorded time tells you when the system learned a fact; validity says
   when the fact applied. Expiry is a separate deadline. The sample conflict
   is not an explicit correction, so each sample decision has its own row.

On a real store, place a UTF-8 file beside the database. For `notes.db`,
use `notes.accuracy.json`. Replace the example IDs with full IDs from your
own store. Opening **Accuracy** runs the checks locally under the current
namespace, date, budget, muted IDs and coverage setting.

```json
[
  {"query":"pnpm install","expected":["atlas-pnpm"],"forbidden":["atlas-npm"]},
  {"query":"heliotrope airship","abstain":true}
]
```

A case passes if the prompt contains all expected IDs and no forbidden IDs.
An `abstain` case requires an empty prompt. Counts are per query, not per
note. "False answers" means an unexpected nonempty prompt, not an evaluated
LLM response. Use 1 to 100 cases, at most 1 MiB total. Queries and IDs can
be sensitive; keep the label file private. Reports include IDs, not bodies.

```powershell
.\memos-read.exe --db notes.db --json accuracy notes.accuracy.json --min-coverage 100
.\memos-read.exe --db notes.db recall-lab "pnpm install" --why atlas-npm
.\memos-read.exe --db notes.db history atlas-pnpm
```

When the SDK records a correction with `supersede(oldId, newId)`, a
full-term match on the old note can lead to the live replacement. Only
explicit supersessions count. The native lookup checks at most 32 matching
historical notes and follows at most 32 revisions. It stops on a branch,
loop, hidden or missing revision, or namespace change. A corrected hit's
`corrected_from` identifies the earlier match; only live content is packed.
No command here writes to your database.

### Search for instructions

To check a specific instruction, run:

```powershell
.\memos-read.exe --sample search "dependencies with pnpm" --phrase --current
```

This returns only the current pnpm decision. `--phrase` requires adjacent
words in the order given. Shell quotes alone just group the argument.
The database can still match word forms according to its full-text index.
Older stores without that index report an error instead of guessing.
`--current` filters out scheduled, expired, superseded and quarantined
notes. It does not choose a winner between conflicting, still-active notes.
You can use it with `list`, `search` and `count`.

`--strict` stops search and count from matching only some terms.
For example, `pnpm bridge` has no full match in Atlas. Without `--strict`,
search reports the fallback; JSON calls it `"match_mode": "any"`.
`pack` uses Recall Lab scoring instead and never splits a memory to fit the
estimated budget. Formatting and the model's tokenizer can change the final
token count. If nothing fits, the text output is empty.

## Troubleshooting

**If it crashes before the window opens**, run these separately from a
terminal. Replace `memos-desktop` with the path in the platform table.
Close any existing window before each launch.

```sh
memos-desktop --self-test
memos-desktop --sample
memos-desktop --safe-mode
memos-desktop --support-report
```

`SELF_TEST_OK` checks core behavior without rendering a window. If that
passes but the sample fails, check graphics and packaging first. If only
your own store fails, keep the original intact. Test a known backup with
`--open-backup <path>`; don't rebuild or delete a database to diagnose a
crash. Safe mode skips preferences and integrations for one launch.

| Platform | What to check |
| --- | --- |
| Windows 10 / 11 | In PowerShell from the extracted folder: `.\memos-desktop.exe --self-test`. Run `winver` for the exact build. Note GPU, driver, local vs Remote Desktop, and MSI vs ZIP. For an early exit, copy just the faulting module and exception code from Event Viewer > Windows Logs > Application. |
| macOS | Run `/Applications/MemOS.app/Contents/MacOS/memos-desktop --self-test`. Note `sw_vers -productVersion` and `uname -m`. For a launch warning, report the exact signing message; don't disable Gatekeeper. In Console > Crash Reports, note exception type only. |
| Ubuntu / Debian | Run `memos-desktop --self-test` in a desktop terminal. Note `PRETTY_NAME` from `/etc/os-release`, `dpkg --print-architecture`, and package type. For a missing shared library, report the library name and try the matching `.deb` via apt. |
| Other Linux | For an extracted tarball use `./memos-desktop --self-test`. Note distro, GPU/driver and `echo "$XDG_SESSION_TYPE"` (Wayland or X11). If an AppImage fails to mount, try the tarball. If available, compare the other desktop session. Global capture requires X11 on Linux; in-app capture does not. |

**Ask for help:** [New issue](https://github.com/Markgatcha/memos/issues/new?template=bug_report.md),
[Discord](https://discord.gg/DyQGgPuueu), or [maintainer profile](https://github.com/Markgatcha).
For a fix, [read the contribution guide](https://github.com/Markgatcha/memos/blob/dev/CONTRIBUTING.md)
and [open a PR](https://github.com/Markgatcha/memos/compare) with a synthetic reproduction.

```text
Desktop version / OS build / architecture / package: ...
I did ... and expected ... but saw ...
Self-test: ... Sample: ... Safe mode: ...
GPU and display session: ... Reviewed support report: ...
```

**Review before sharing.** Copy diagnostics in the app and `--support-report`
produce the short report. `--diagnostics` is **local only**: it includes
paths and an installation ID. Don't upload raw logs, crash dumps, databases,
backups, exports, queries or private screenshots. If requested, share only
a redacted error code and a few relevant lines, not the log file.

| Symptom | Fix |
|---|---|
| Lists or searches feel slow | Check [Performance](#find-a-slow-read) first. Use **Store health** to check for missing indexes. |
| Search misses word variants | Check **Text search** in Performance. In substring mode try a shorter literal phrase. In FTS5 mode check the active scope chips. |
| "Store not found" at launch | Check resolution order above; pass `--db <path>` or set `MEMOS_DB`. |
| I want a capture to save | Enable **write mode**, configure a writer and approve the draft in Review before closing. |
| Something looks broken | Review **Copy diagnostics** or `--support-report` before posting. |
| Verify an install headlessly | `memos-desktop --self-test` runs the built-in checks without a window. |
| Animation bothers me | OS reduced-motion, `MEMOS_REDUCED_MOTION=1`, or `--no-fun`. |

## Performance notes (measured, release builds)

Desktop perf numbers ship only with their method attached — see the README
"Measured performance" section and repo-root `docs/desktop-perf.md`
(`--bench-frames`, `frame-bench` feature). Short version: keyset-paged
lists, a pool of read-only connections, an expression index matching the
list ordering, and a virtualized list keep 50k-node stores interactive.