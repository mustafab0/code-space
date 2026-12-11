# Code workspace — agent guide

Detailed operational reference for agents and contributors. Start with [README.md](README.md) for the vision and quick start, or [prompt.md](prompt.md) to author a focused map.

A local 3D workspace for inspecting code. A procedural 3D layout arranges machinery from its connections and contents, groups cycles, and routes links around occupied volumes. Branching and connection reach determine prominence without special cases for named modules. Select machinery, open its contents, inspect the source, and follow an explained sequence. No mapped code is imported or executed.

## Use across PCs

Run one shared server and connect through SSH forwarding. Saved workspaces, object comments and assistant replies live on the host; a new browser resumes the shared selection. See [Shared server setup and agent access](SHARED_SERVER.md) for the connection command, service setup, packaging, updates and backups. Separate agent chat histories remain separate.

`python3 package.py` creates a portable development ZIP in `packages/`. It carries the app, docs and tests, not codebases, saved workspaces or discussions.

## Open

```bash
python3 start.py
```

Open **http://localhost:8766**. When using Remote SSH, forward port **8766** in VS Code's Ports tab. The viewer has no network dependencies and needs no npm install. If an embedded browser cannot start WebGL or loses its graphics context, the viewer automatically uses software 3D rendering. Orbit, selection, source links and connection motion remain available; large maps may render more slowly. Idle views stop drawing. Click a piece to inspect it without moving the camera; double-click to open it. If VS Code has disabled its GPU after a crash, fully quit and reopen VS Code, then reload the viewer; Retry GPU can also restore acceleration after it becomes available. Python 3.10+ is required, with `requests` installed for GitHub PR metadata (`python3 -m pip install requests`).

## Build a focused map with an agent

Click **Agent prompt** in the workspace sidebar. Enter a PR, branch or local folder and what you want to understand, review or design, then **Copy prompt** into your agent chat. The prompt includes this server's address, the selected workspace as context, drawing principles, guidance on depth, and the API instructions to save a separate map. Clipboard access has a manual-copy fallback. The reusable template is [prompt.md](prompt.md), also downloadable from the dialog or at `/prompt.md`. `/MODEL.md` and `/RULES.md` provide the format and current viewer conventions to remote agents.

The agent still needs access to this server through its own environment; a browser tunnel is not automatically available to a cloud chat. This feature prepares instructions; it does not start an agent or enforce a finished visual standard.

## Open a repository workspace

Click **Open workspace** and paste a local folder (for example `/path/to/my-project`) or an HTTPS GitHub repository URL (`https://github.com/owner/repo`). Click **Build and open**. Folder paths refer to the computer running `start.py`, including when you connect through SSH. With no branch selected, GitHub opens the repository's default branch. Private repositories require Git credentials; PR metadata also uses `GH_TOKEN`, `GITHUB_TOKEN`, or an existing `gh` login when available.

The workspace picker switches between saved maps and your saved repository or imported maps. Your last workspace reopens after a browser refresh. Maps are snapshots: open the same location again to rebuild after source changes. Existing maps and their comments remain available. To rebuild a saved workspace in place, keeping its ID and therefore its comments, run `curl -X POST -H 'Content-Type: application/json' -d '{}' http://localhost:8766/api/workspaces/<id>/rebuild` (imported maps cannot be rebuilt).

Automatic maps start with folders and files. Python expands into classes, functions, statements and branches. Other supported languages show numbered source sections; they do not yet infer functions, call connections or runtime flow. Rich guided explanations of a module are authored analysis, not automatically produced by this import.

Supported file extensions: `.py`, `.rs`, `.ino`, `.cpp`, `.c`, `.h`, `.hpp`, `.js`, `.ts`, `.tsx`, `.jsx`, `.mjs`, `.go`, `.java`, `.cs`, `.swift`, `.kt`, `.rb`, `.sh`, `.lua`, `.php`. Common dependency/build/cache folders and symbolic links are excluded. Invalid Python syntax fails the build visibly; the current workspace stays open. No dependency installation or mapped code execution takes place.

Saved maps, embedded source snapshots and shallow GitHub clones live in `.workspaces/`, excluded from Git. `start.py --workspace-dir /path/to/cache` changes this location. Builds run one at a time; clone and build timeouts are three and five minutes. Whole-repository mode uses the repository URL; `/tree/...` and `/pull/...` select feature mode. LFS downloads and submodules are not fetched.

## Understand a feature or PR

Paste a GitHub PR (`https://github.com/owner/repo/pull/123`) or branch URL (`https://github.com/owner/repo/tree/feature/name`). For local code, enter the repository folder and the optional **Branch** field. A pasted path like `/path/to/repository/feature/my-change` also resolves automatically when the suffix matches a local or origin branch. A real existing folder always takes precedence.

**Compare against** defaults to the PR target, GitHub default branch, or the local repository's cached `origin/HEAD`. An explicit local base name resolves a local branch first; enter `origin/main` to select the cached remote branch. Local branches are read as cached: no automatic fetch changes your repository. Feature mode reads committed code; it does not include uncommitted edits.

Feature maps open with the author's stated intent, implementation changes, tests, and documentation/configuration. Intent is attributed to the PR description or commit messages; it is not an LLM conclusion. Python functions open as flowcharts generated from their source: questions, loops, steps and exits. A step that calls another mapped function (same file or directly imported) opens that function's flowchart; Escape goes back. Hand-written flowcharts in `maps/functions/` replace generated ones for the commit they are pinned to. Dynamic dispatch and runtime order are not inferred. Other languages retain their file diff and source inspection.

**Feature diff** opens every changed file with **Diff / Before / After**, including renames, deletions, documentation and binary-change notices. Before is the branches' common ancestor; After is the selected head. The header shows pinned base, head and ancestor commits. Source comments retain that comparison context. Map exports include the diff and source snapshots.

Local feature maps read Git objects without checkout or worktree creation. GitHub feature maps fetch Git objects into a private bare cache, then read only the changed files and needed definition context. The original repository is not modified; no worktree is required. The cache retains the comparison evidence. GitHub branch URLs must identify a branch, not a subfolder. PR imports fetch the exact head and base commits supplied by GitHub metadata, including fork heads and closed PRs whose target branch has since advanced.

Run the comparison regression with `python3 -m pytest test_feature.py`.

## Source explanations

No codebases, example maps or source snapshots are bundled. Import a repository or a portable map to begin. Walkthroughs explain source code, not recorded execution. Live debugging, memory inspection, code editing and headset interaction remain future work.

## Use

Select an area on the left. Click a box or cylinder to inspect it; double-click or press Enter to open its contents. Escape returns to the parent. Hover machinery to trace its connections and dim unrelated pieces. Hover a surface port to see its signal and connected senders or receivers. Solid blocks are data outputs; hollow squares are data inputs; call endpoints are round. Click to pin a piece or port. Click empty space to clear the pin, or use Reset view to clear all filters and return. Drag to orbit and scroll to zoom. Next follows an authored walkthrough. View source opens its exact line. Search also finds Python classes and functions. Data paths and Calls in the legend isolate connection kinds. The adjacent selector isolates a named connection. The inspector also provides keyboard-accessible port buttons. Export map includes source snapshots. Load map saves uploaded JSON as a shared workspace that survives refresh and server restart. Re-uploading the same imported title replaces that workspace while retaining its ID. A failed upload opens locally with a visible “not saved” message.

`POST /api/maps` accepts the raw version-1 map as an `application/json` body, up to 64 MiB. The optional `X-Map-Filename` header contains the percent-encoded file name (default `map.json`), used as the display name when the map has no title. A successful request returns the ready workspace record with `id`, `name`, `location` and `coverage`. Invalid maps return HTTP 400 with an `error` message. `GET /api/workspaces/<id>/model.json` preserves map fields except `sources`; the companion `sources.json` contains source text. Imported titles only replace other imports, never repository workspaces. Run the persistence regression with `python3 -m pytest test_import.py`.

## Parallel views and visual comparison

Switching views returns to the same nested module or function you last opened in that view. **Tile view** adds an independent copy; use each tile’s view selector to explore different areas side by side. Click a tile to use its inspector, breadcrumbs and walkthrough. Close a tile with **×**. Tiles and their locations survive refresh in the current browser tab; resizing fits the map to the available space. All tiles share one graphics context. **Sync** links their cameras (orbit, pan, zoom and view buttons). Tiles showing the same map also follow each other into modules and back through layers. Different maps, including Before and After, keep independent navigation. Turn Sync off to explore independently again. The setting survives refresh in this tab.

In a feature workspace, **Before / after** opens paired visual maps of the selected file or function, or the changed-file overview. Before uses the common ancestor; After uses the feature commit. Green marks added source, red removed source, amber changed functions, and grey unchanged or absent pieces. Python functions open as source-derived flowcharts; other languages use source sections. Source links open the exact revision shown in that tile. Each side can be explored independently. The server supplies these maps at `GET /api/workspaces/<id>/comparison.json` from saved snapshots.

Tile layouts are local to the browser session. The selected tile still supplies shared selection and discussion context to connected agents.

The panel buttons at the far left and right of the header hide or reopen each sidebar. These choices persist in this browser; the map expands into the freed space. Inspect and Discuss show the selected piece’s map description or included docstring beneath its title.

## Discuss a selected piece

Click a piece or port, then **Discuss**. Save a question or suggested change. Comments retain that object, view, connections, source lines, source fingerprint and revision. Selection is saved on click, not hover. Drafts survive switching pieces within the current browser session; submit to keep them across reloads.

In this chat, ask **“review my comments on the shared Code workspace server”**. A local assistant can read the selection and threads, then attach replies that appear in the viewer. A browser click does not wake the assistant or automatically inject context into a chat. **Copy context for chat** lets you paste the same evidence into any LLM. No provider credentials are needed. Comments are saved on the server, shared by connected PCs and agent sessions, and excluded from Git and map exports.

```bash
python3 review.py read
python3 review.py reply COMMENT_ID --body-file /tmp/reply.txt
```

The reply file contains the assistant's plain-text answer. Text is displayed, never executed. Reviews live in `.review.sqlite3` beside `start.py`; back it up to preserve threads. Run the viewer with `start.py` (restart an older server after updating); a plain static server cannot save comments. `--review-db /path/to/review.sqlite3` selects a different store; pass the same path as `review.py --database /path/to/review.sqlite3 read` when reading it.

## Sources

Each workspace records its own root and revision. Embedded source files retain fingerprints. Source snapshots and imported repositories keep their original licensing; this app does not relicense them.

## Inspect another checkout

```bash
python3 build.py /path/to/checkout --scope src --output /tmp/another-map
```

Combine the resulting `model.json` and `sources.json` as described in `MODEL.md`, then use **Load map** to save it as a workspace. Supply `--maps /path/to/maps` for authored explanations. No particular LLM provider is required to write the JSON format.

`RULES.md` defines the visual and evidence rules. `MODEL.md` defines the current interchange format. Machinery shares one base level unless the map explicitly supplies architectural levels; those levels use free placement in depth and width with small orientation labels. Authored components use a drum with a ring only when `thread: true`; other components are boxes and data stays cylindrical. Source-structure views retain their procedural shapes. Flow animates data one way and calls out and back to illustrate call and return. Read-once (`once: true`) data uses plain, still lines. The saved Flow preference honours reduced motion. Movement indicates direction, not execution rate. Top and side views preserve orientation; Reset view frames the current machinery. Layout and routing have a deterministic regression check: `node --test layout.test.mjs`. Browser checks cover the four areas, nested navigation, source highlighting, search, themes and walkthrough controls.

Three.js 0.180.0 and its addons are vendored with their MIT license under `dist/vendor/`.
