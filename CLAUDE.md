# CLAUDE.md — working in this repo

Sporefall Station: a top-down co-op roguelite (Capacitor/Android, TypeScript,
pixi.js) played over Bluetooth LE with no cell service. This file orients an AI
agent working on the codebase. Human-facing setup lives in `README.md`.

## The overarching goal: an AI-native ECS

This engine is deliberately built to be **instrumentable by Claude and by tests**,
not only played by humans. Treat that as a design constraint on new work: prefer
changes that keep the world legible, reproducible, and manipulable by an agent.

The load-bearing property is **determinism**: the sim is a pure function of a
seeded PRNG (forked `mulberry32`) plus a per-tick `InputCmd`. Same seed + same
inputs → byte-identical world, on every device and every replay. Preserve this.

What "AI-native" means here, concretely:

- **Reason about world state.** The world is plain objects (`src/game/world.ts`,
  `src/game/entity.ts`): an `entities` array + `byId` map + rng/tick/floor/mission/
  events. No opaque typed-array SoA — it serializes losslessly to JSON.
- **Set state exactly & replay.** `serializeWorld`/`deserializeWorld`
  (`src/game/serialize.ts`) round-trip the whole world *including the PRNG stream
  position* to/from `WorldJson`. `src/game/testkit.ts` (`loadFixture`, `runTicks`,
  `expectWorldEqual`) builds tests on top: load an exact state → run the real
  systems → assert. Fixtures live in `src/game/__fixtures__/`.
- **Start from authored state.** The engine's entry is
  `worldFromState(init: WorldInit)` (`src/game/world.ts`): the level is data, so
  no seed is needed. `worldFromSeed(seed, floor)` is the generator, and
  `createWorld(seed, floor)` is the helper that chains the two. Levels are written
  as hand-editable text rows (`src/game/levelgen/levelText.ts`), and a `WorldJson`
  carries them whole whenever the level is not seed+floor's. Crafted saves (e.g.
  `castle-siege`) ship as fixtures and play at `/?world=<name>`. See
  `docs/testing-video.md` § "Authored worlds and crafted saves".
- **Inspect from the browser console.** EVERY build (including the deployed
  site) exposes `window.world` (live World) and `window.sporefall` (curated
  read-only namespace: entities/events/schema/serialize/…; `sporefall.help()`
  self-documents). Mutation via `sporefall.verb(...)` stays `?debug`-gated. An
  agent driving Chrome needs no hub for this — see `docs/ai-inspection.md`.
- **Inspect & mutate at runtime.** Under `?debug`, the webview dials out to a
  WebSocket hub (`tools/debug-hub`); an MCP server (`tools/mcp-debug`, Streamable
  HTTP) exposes verbs — entities/get/set/spawn/kill/teleport/state/events, plus
  world dump/load and tick-step. Implementation and
  verbs: `src/debug/`. Attach procedure: the **`.claude/skills/ecs-debug` skill**
  and `docs/` (a real JS debugger can attach to a headless run via `node --inspect`).
- **Communicate back to the player.** Drawing/labelling on screen and tap-to-inspect
  annotations run on the same substrate, so the agent can show what it reasons about.
- **Experiment with gameplay.** Compose deterministic scenarios (salvages, set-pieces,
  emergent-mechanic tests), narrate them with annotations, and record annotated
  video/stills — see the **`.claude/skills/gameplay-experiments`** skill and
  `docs/gameplay-experiments.md`.
- **Make it playable.** The start menu's Test scenarios list (`src/playable`) boots
  any registered world at `?play=<id>`; every new mechanic test that sets up a world
  registers it there. Recipe: the **`.claude/skills/test-scenarios`** skill.
- **Reflect on entity types.** Components are ad-hoc optional fields on `Entity`; a
  reflection/schema verb enumerates what's present so an agent can reason about
  unfamiliar entities rather than relying on a hardcoded list.

## Non-negotiables when changing code

- **Determinism.** Never introduce `Date.now()` or `Math.random()` under `src/game/`
  (eslint enforces this). Use the world RNG (`src/game/rng.ts`) and the tick counter
  for anything time- or chance-based. Layout never crosses the wire — levels
  regenerate bit-exact from `seed+floor`.
- **Testing mandate.** Every feature gets strict, exhaustive, **adversarial** TDD
  that (1) sets world state exactly via `deserializeWorld`/`testkit`, (2) runs the
  actual systems (`tickWorld`/`runTicks`) and asserts on the result, and (3) where it
  affects play, produces an **output video** via the `e2e/` recorder (`record()` in
  `e2e/lib.mjs`). Cover adversarial/degenerate inputs, not just the happy path.
- **The layer boundary.** `src/game/` imports no DOM/pixi/net (eslint-enforced). Net
  code sends bit-exact snapshots; the host is authoritative, clients predict + rewind.
- **The debug surface is dev-only** (`?debug`), never enabled in release builds.

## Release / branch workflow

Features are built on `feat/*` branches (often by background subagents in git
worktrees) and **merged into `main`** — `main` is the release; phones pull/run it.
Gate every merge on `pnpm run build` (typecheck) + `pnpm exec vitest run` + `pnpm run lint`
all green, resolve conflicts (watch for *semantic* conflicts, not just textual),
re-run the full suite after each merge, then `git push origin main`.

**Show your work in the PR body.** Before/after shots belong in the PR — but this
repo is private, so an in-repo image URL renders **broken** for the reviewer. Publish
with `pnpm run review:image <file.png>` and paste the markdown it prints; it serves
the image publicly from the Worker (`/review/*`, KV-backed, never in the game
bundle) and refuses to hand back a URL it hasn't re-fetched as real image bytes.
Honest contact sheets — failures included — are the point. See `docs/deploy.md` § D.

**A feature is not done until it has a deployed preview.** Build, vitest and lint
green means "ready for preview", not done. Publish the branch: push it to
`preview/<name>` or open a PR (`preview-web.yml` builds either), wait for the
`preview-web` run to go green, then load
`https://sporefall.hypnodroid.com/betas/<name>/` (a PR's beta is `/betas/pr-<number>/`)
and check it serves the change. For art, a changed frame's sha256 on the beta matches
the branch. For behaviour, the feature works in the page. Put the preview branch and
URL in your report and the PR body. A report without a working preview URL reports
the feature as unfinished.

**ALWAYS zoom in and check visual work by eye, for every change that touches what
the player sees** (sprites, weapons, props, tiles, effects, UI). Owner's rule. A
scene-scale screenshot, a passing gate, a test or a "the defect is gone" diff is not a
review. Crop each affected character or object and enlarge it 3-4x with
nearest-neighbour, in every facing it can show (profile, three-quarter, front, back)
and every pose it uses (idle, walk, aim, attack), composited the way the game draws
it. Look at every cell and judge it as a 1990s sprite artist would: silhouette, outline,
shading, the pixel grid, how it is held or worn, whether it reads as what it is at 1x.
Put the zoom sheet in your report and the PR body. 11-06 lesson: held pistols passed a
scene-scale before/after and read as "tiny knives" up close.

**Link the owner to interesting situations.** Every finished feature ships with
2-5 `?state=<id>` links: playable replays of moments that show the feature off,
such as the squad breaking when its leader dies, or the player walking into the pillared hall.
Each link gets a one-line label. Put them **in the PR body and in your report
to the owner**. A screenshot shows him the feature; a link lets him play it.

- Capture **after merge + deploy, against the live site**. A state link replays
  the recorded inputs against whatever code the site is serving, so a link captured on
  a branch build diverges or breaks once live code differs. Edit the PR
  body after deploy to add them.
- Procedure: open `https://sporefall.hypnodroid.com/?debug`, set the situation
  up with the debug verbs (`sporefall.verb(...)`: seed/floor, teleport, spawn),
  let it run a few seconds, then `await sporefallShare('<label>')`. That returns
  `{ id, url }`. The snapshot holds ~1 s of rewind, so start the capture just
  *after* the interesting beat.
- Confirm each link: load it and check `window.__stateReplay` is green. A red
  verdict means the snapshot missed state; don't hand it over.
- While building, write the scenarios down as reproducible setups (seed,
  floor, coords, spawns, what to watch), so the post-deploy capture is
  mechanical. Details of the mechanic are in `docs/testing-video.md` §
  "`?state=<id>` — shareable debug links".

**Keep release notes current.** Each PR with a player-visible change should add
one file under `src/ui/releaseNotes/` — `YYYY-MM-DD-short-slug.ts` exporting a
single one-line, player-facing summary as `default` (punchy, ~40 chars, no
internal/tooling churn). `src/ui/releaseNotes.ts` loads every file in that
directory and shows the newest few under the version number on the start menu
— **add a file, never edit an existing one**: that is what lets two PRs land a
release note in the same afternoon without conflicting on each other's line
(see the comment atop `releaseNotes.ts` for why this is a directory and not an
array). Date the file by its **merge** date, not the day you branched — the
prefix is the sort key, so a stale-dated note lands below newer ones and may
never reach the menu at all. Skip it only for pure internals with nothing a
player would notice.

## Art direction and the owner's PC

Anything the player sees follows `docs/art-direction.md` (generated art only, hand
pixels only as ControlNet/IPAdapter structure; thematic animated weapons, none on
beasts; the Flashback feel; display physics never on the wire). Long GPU runs on the
owner's machine follow `docs/owner-pc-ops.md` (hard crashes, GPU lock, mindmeld
stand-down, crash auto-resume, the draw-board dashboard in `scripts/dashboard/`).

## Decide by drawing scenario comics first

Owner's rule. Before deciding what to build, or how, walk through several concrete
scenarios from the game and draw each as a short comic strip (3-6 panels) on the draw
whiteboard (`https://draw.hypnodroid.com`, the draw MCP; one board per effort).
**Illustrate ON the board, live**, with its own elements (frames, shapes, freedraw
strokes, arrows, sticky notes, text), so the owner can watch it appear and draw on it.
Pasting finished images composed offline is not a storyboard (owner, 11-06: "I was
thinking the agent would _illustrate_, storyboard on the board"); a small game-sprite
inset in a panel is fine. A panel
shows a real moment: who is on screen, what the player does, what the sim does, what
the player should see and feel. Use the game's own sprites, tiles and palette in the
panels where you can, so the comic doubles as a proposed screenshot. Make them mildly
entertaining and good-looking (a caption with a little wit, clean layout) while
conveying the scenario plainly. Let the strips pick the build: what the
scenarios need, in what order, and what the player would notice. Then build it, and
link the board from the issue, the PR body and your report. Ideas you are not
building now become GitHub issues carrying their comic panel as the proposed
screenshot.

## Map of the codebase

| Path | What |
|---|---|
| `src/game/` | Deterministic sim: world, entities, systems, rng, serialize, testkit, fixtures |
| `src/app/` | Session seam: `HostSession` (solo=host, no peers), `NetHostSession`, `NetClientSession` |
| `src/net/` | Transport abstraction (BroadcastChannel dev · BLE host/client), snapshot framing |
| `src/render/` | pixi.js v8 renderer, effects, camera |
| `src/ui/` | HUD, screens/overlays, menus (DOM) |
| `src/input/` | Keyboard, touch/twin-stick, gamepad co-op, scripted (`?script=`) input |
| `src/debug/` | Live debug channel, verbs, record/replay |
| `tools/` | `debug-hub` (WS), `mcp-debug` (MCP) |
| `e2e/` | Playwright + ffmpeg deterministic video recorder + scenario assertions |
| `scripts/test/` | Debug/exploratory harness scripts (not unit tests; no `test_` prefix) |

Design lineage lives in `INSPO.md`: which game each mechanic was taken from, why it
fits, and whether it shipped or was rejected and on what grounds. Read it before
proposing a mechanic: several have already been ruled out.

Prefer Context7 MCP for current library docs (Capacitor, pixi.js, playwright, MCP
SDK) rather than relying on memory — these APIs move.
