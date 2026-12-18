# zfook · 泽波笔记

[简体中文](README.md) | **English**

**Complex notes, folded down to a single page.**

Single-user · plain Markdown on disk · minimal quick-capture · self-hosted with Docker

## What it is

A note-taking tool built for exactly one person. No black-box database, no subscriptions, no
cloud lock-in — every note you write is a `.md` file sitting in the directory you mount. Version
it with `git` whenever you like, or open it directly in Obsidian or VSCode.

## The name

- **泽波笔记** (zé bō bǐ jì) — the Chinese name is unchanged. `z` for 泽, `foil` for 波, a pair
  you can call out loud and still recognize each other by; 泽 also carries the sense of soaking
  and polishing — the complex is softened first, then pressed thin.
- **zfook** — `zfoilbook` compressed to five letters: `z` + `f` (foil) + `ook` (book). Brand and
  code identifiers are one and the same now: `zfook` (module, image, CLI, env vars).

## Features (v0.1.6)

- [x] Open and write; auto-saves every 5 minutes (1/5/10/30 configurable), and saves immediately when the cursor leaves the editor, you switch away, or press `Ctrl+S`
- [x] Clickable save button showing saved / save / saving / empty states, handy for manual saving on mobile
- [x] **The first line is the title** — no separate title field (title = first non-empty line of the body with Markdown stripped)
- [x] Hierarchical directory tree on the left with drag-and-drop reordering and moving (notes and folders)
- [x] Note context menu: duplicate (copy with a ` - 复制` suffix in the same folder) and delete (straight to trash)
- [x] Empty notes are never written to disk (dropped when you switch away)
- [x] Deleted notes go to the trash and stay recoverable for 30 days
- [x] `#tag` parsing and filtering
- [x] Full-text search (Ctrl/Cmd + K)
- [x] Toolbar submenus: headings level 1–5, and an 8×8 table grid picker with hover preview, drag-to-select, and size presets
- [x] Image button opens your photo album / file picker and inserts the chosen images directly (always on a new line); pasted screenshots are also saved to `attachments/`
- [x] Dark / light / auto (follow system) themes
- [x] Print button in the top-right corner with a print stylesheet for the current note
- [x] One container; up and running with a single docker command

## UI map

On desktop the screen does two things: folders on the left, writing on the right; everything else lives in overlays.

```text
+--- Sidebar Rail ---------------------+  +--- Main area ----------------------------------------+
| zfook                     [Settings] |  | [=] inbox [B I H ...] [Saved] + Print Preview Delete |
| [ Filter notes... ]                  |  | ---------------------------------------------------- |
| [ + New note                     N ] |  | [ inbox ] / created 2026-12-18 13:45 / 128 words     |
| Folders        [Collapse] [+ Folder] |  | [#work x] [#ideas x] [Add tag...]                    |
| v inbox                         3  + |  |                                                      |
|     My first note             2h ago |  | ---------------------------------------------------- |
|     Weekly report          yesterday |  | First line is the title  (Vditor IR live render)     |
| > Projects                      5  + |  |                                                      |
|     Reading notes             3d ago |  | Body text: headings / lists / tables / images ...    |
| ------------------------------------ |  |                                                      |
| Tags   #work 3    #ideas 1           |  | Ctrl+E toggles read-only preview (tags clickable)    |
|                                      |  | ---------------------------------------------------- |
|                                      |  | Ctrl+K search   Ctrl+E preview   Ctrl+S save now     |
+--------------------------------------+  +------------------------------------------------------+
```

- **Sidebar Rail** (300px on desktop; collapses into a left drawer at ≤880px, opened by `[=]` in the top bar): brand + settings / note filter / new note / nested folder tree (collapsible, drag to reorder or move across folders, right-click a note to duplicate or delete) / tag cloud.
- **Topbar**: `[=]` sidebar toggle · breadcrumb (current folder, or "Trash" in the trash view) · Markdown toolbar (bold, italic, heading levels 1–5, quote, unordered/ordered list, code, link, image, table) / save button (Saved / Save / Saving… / Empty) · new, print, preview/edit, move to trash; in the trash view it becomes "Back to notes".
- **Editor**: folder picker (opens "Move to") · created time · word count · tag editor · body (Vditor IR live render ⇄ read-only preview).
- **Empty state**: prompts you to pick a note or create one (`N` new, `Ctrl+K` search).
- **Trash view**: takes over the main area, lists notes deleted within 30 days, restore or delete permanently.

Overlays and popups:

| Overlay | Opened by | Contents |
| --- | --- | --- |
| Search & command palette | `Ctrl/Cmd + K` | Full-text search (up to 6 hits), matching tags, create-from-query; with an empty query: 5 recent notes + new note / new folder / open trash / open settings / toggle theme |
| Settings | ⚙ in sidebar or `Ctrl/Cmd + ,` | Theme (auto / dark / light), autosave interval (1 / 5 / 10 / 30 min), trash entry with count, About & shortcuts |
| Heading menu | Toolbar `H` | Heading levels 1–5, paragraph |
| Table size menu | Toolbar table button | 8×8 grid (hover preview, press-and-drag) + presets 2×2 / 3×3 / 4×4 / 6×4 |
| Move to folder | Folder button at the top of the editor | All folders (current one marked) + new folder… |
| Note context menu | Right-click a note in the tree | Duplicate (creates a ` - 复制` copy in the same folder), Delete (goes straight to trash) |
| About & shortcuts | Settings → About & shortcuts | Version, feature notes, data locations, shortcut table |
| Confirm dialog | "Delete permanently" in trash | Second confirmation before removing from disk |
| Toast | Results of actions | Auto-dismisses; deleting a note also offers "Undo" |
| Print view | Print button in the top bar | Renders only the current note with a white print stylesheet |

## Quick start

```bash
docker run -d --name zfook -p 8080:8080 \
  -v /path/to/notes:/data \
  -e TZ=Asia/Shanghai \
  zfook:0.1.6
```

Open http://localhost:8080 in a browser.

> Images are published to both GHCR (`ghcr.io/tt22yui/zfook`) and Aliyun ACR
> (`crpi-9sbtevs7seg2xgt4.cn-shanghai.personal.cr.aliyuncs.com/nologin/zfook`).
> If ghcr.io is unreachable from your network, substitute the ACR address (same tags: `latest`, `0.1`, or the full version).

> ⚠️ **There is no login page — anyone can access it by default.** That is fine on a LAN or
> localhost. If you expose it to the public internet, put Basic Auth on a reverse proxy first
> (Caddy `basicauth` / Nginx `auth_basic`); otherwise you are publishing your notes directory.

## Local development

```bash
# Backend (Go module lives in server/)
cd server && go run .          # defaults to :8080, data directory ./data

# Frontend (another terminal; Vite proxies /api and /attachments to :8080)
cd web && npm install && npm run dev
```

Build: `cd web && npm run build` (also syncs the output to `server/web/dist` for `go:embed`).

> A fresh clone has no `server/web/dist`, so `go vet` / `go test` fail with
> `pattern all:web/dist: no matching files found`. Run the frontend build once first
> (CI works around it with a placeholder file).

End-to-end acceptance: start the server pointed at a temporary data directory, then run
`cd web && npm run test:e2e` (see the header of `web/tests/e2e.cjs`).

## Data directory

```
/data
├── notes/          every note, stored flat as <snowflake-id>.md
├── dirs.json       folder tree, folder/note order, and trash ownership
├── attachments/    images
├── .trash/         trash (<snowflake-id>.md), purged automatically after 30 days
└── .index.db       FTS5 index; safe to delete and rebuild
```

## Status

**v0.1.6 implemented**: Go backend (`server/`, SQLite FTS5 index) + Vue3 / Vditor IR frontend
(`web/`) + multi-stage `Dockerfile` / `docker-compose.yml`.

> Editor round-trips are normalized by Lute (consecutive blank lines collapsed, tables
> re-flowed, trailing newline added, hard line breaks made with trailing spaces are lost). Leave
> a blank line between paragraphs. Every note's body is a plain Markdown `.md` file; the folder
> tree and custom order live in `dirs.json` (rebuilt from notes on startup if missing or corrupt).

## License

[Apache License 2.0](LICENSE)
