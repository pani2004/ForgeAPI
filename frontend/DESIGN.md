# ForgeAPI design

ForgeAPI is a workbench: you describe a backend, agents analyse, plan, write and review it,
and you step in once to approve the stack. The UI is a **conversation**, because the run *is*
a conversation between you and the agents, with code alongside it.

The conversational layout (sidebar of runs, centred thread, docked composer, side panel for
files) follows the common pattern of chat products. The identity is our own: no borrowed
palette, logo, name or copy.

## Identity

- **Mark**: an anvil (`components/brand.tsx`); it pulses while a run is working.
- **Accent, "temper" blue** (`--temper`): primary actions, links, live status. One accent only.
- **Neutrals**: warm-grey ground (`--ground`), white surfaces, sidebar a step darker.
- **Status**: `--accept` green (review passed), `--reject` red (hold / errors),
  `--caution` amber (medium findings). Each has a `-tint` for backgrounds. Never use colour alone:
  every status also has a word ("Accepted", "Hold — unresolved findings").
- **Type**: Source Serif 4 for agent prose and headings; Source Sans 3 for UI;
  Source Code Pro for paths and code.
- Light and dark themes share the same token names (`src/index.css`); every text/background pair
  is at least 4.5:1. Theme follows the system unless set in Settings.

## Layout

| Region | Component | Notes |
|---|---|---|
| Sidebar | `app-sidebar.tsx` | New run, search (Ctrl K), runs grouped by day, per-run menu, Settings + server status. Collapses with Ctrl B; a sheet below 1024px. |
| Welcome | `welcome.tsx` | Greeting, large composer, example chips that *fill* the box (never auto-send). |
| Thread | `thread/run-thread.tsx`, `thread/turns.tsx` | One turn per agent step: analysis, stack approval, plan, review rounds, fixes, verdict. |
| Composer | `composer.tsx` | Docked; its job changes with the run: approval notes while waiting, otherwise start a new run. |
| Files | `files-panel.tsx`, `code-view.tsx` | Resizable panel (overlay on small screens); tree flags files with findings. |

## Rules

- The verdict is honest: "Ready to use" only when review passed; otherwise "Needs your attention"
  with findings listed first by severity. Never hide a failed review behind a download button.
- Errors say what happened and what to do next (add a key, retry, resume).
- Empty states teach something specific to this product.
- Motion: a short fade-in for new turns; nothing moves under `prefers-reduced-motion`.
- Keyboard: everything reachable by Tab; shortcuts are listed in Settings.
- Run the avoid-ai-design scanner after visual changes (see README); it must report 0 findings.
