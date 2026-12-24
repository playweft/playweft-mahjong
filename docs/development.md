# Mahjong development notes

The repository is a standalone Vite project. `index.html`, `help.html`, and
`playweft.json` live at the root; all browser source lives under `src/`. `index.html` is a small mount shell;
`src/main.jsx` mounts the Preact `src/app/App.jsx` component tree.
No sibling checkout is needed to install, build, or test it.

## Source organization

- `src/game/`: Lua rules, JavaScript rule helpers, career calculation, save-data
  validation, and replay progression. These modules do not import UI, rendering,
  platform, runtime, or storage adapters.
- `src/ui/`: Preact/JSX components for the lobby, table controls, result pages, replay controls, settings,
  and shared DOM components. Feature styles live beside the corresponding UI;
  `src/styles/` contains global styles and font declarations.
- `src/render/`: Three.js scenes, tile factories, animation, result-hand
  rendering, and match audio.
- `src/app/`: application startup, session lifecycle, and orchestration of rules,
  rendering, UI, and persistence.
- `src/runtime/`: local Lua/Wasm execution, Worker communication, runtime
  loading, and deployment-path helpers.
- `src/platform/`: Playweft RPC, storage bridge, and room profile lookup.
- `src/storage/`: career and practice saves, acknowledged storage snapshots,
  IndexedDB, OPFS, replay archives, and imported asset packs.
- `src/offline/`: offline-resource downloads, policy, and service-worker registration.
- `src/i18n/`: the lightweight translator, Preact binding, and bundled Chinese, Japanese,
  Korean and English translation catalogs.
- `src/assets/`: bundled images, fonts, and audio assets.

Keep match calculations and replay models independent of browser adapters.
For example, `src/game/career/career.js` settles a season;
`src/storage/career-store.js` persists it, and `src/ui/result/` presents it.
The practice-save model is in `src/game/replay/solo-save.js`, while
`src/storage/solo-save.js` owns reads and writes.

## UI ownership

UI components are functions. Each feature subscribes to its own data snapshot
through `useUiModel`; the application document owns these feature models through
`uiStateFor`. Controllers publish state and actions without looking up component
instances or reading component internals. Local gestures and transient interaction
state belong to hooks. Ordinary model patches can batch naturally; commands that
must immediately focus or measure DOM use `commit`, and related table/hand updates
share one `commitUi` boundary. No component-instance registry is required.

Native DOM access is reserved for focus/input adapters, animation measurement,
and the Three.js/help-iframe hosts. Loading, lobby visibility, replay controls,
settings, and result labels are component output rather than competing DOM writes.
Rule actions and asynchronous AI inference remain outside this UI state layer.

The table canvas uses a stable host in `TableScene`; ordinary UI updates do not
replace it or recreate the renderer. The match runtime retains responsibility
for renderer startup and destruction. Dynamic theme lists render into empty
component host elements and unmount when the theme controller is destroyed.

Node tests run with the `tsx` loader to exercise the same JSX components used by
Vite. UI fixtures mount `App` instead of duplicating its markup. Font tooling
renders the component tree to HTML with `preact-render-to-string`, so brush
coverage continues to follow the actual interface.

Focus surfaces use the shared `src/ui/shared/FocusSurface.jsx` wrapper. `Button`
renders a native button; other surfaces can render a label, list item or summary.
Refs, IDs and caller event handlers pass through without a hook-driven rerender.
`within` marks a composed surface while its input keeps native focus and the
original picker anchor.

The framework-independent WICG `focus-visible` module is initialized once and
supplies `data-focus-visible-added` on keyboard-focused controls. We use its
public marker rather than the native pseudo-class because Chromium also matches
native selects after pointer activation. A small shared pointer adapter clears
the module-owned marker when an already keyboard-focused non-text control is
pressed, without blurring it or moving focus. Text-entry focus is preserved.
There is no application input-mode flag or replacement for the browser focus API.

Feature styles consume the shared marker, using local `:has()` selectors to
highlight a containing row. Each feature owns its surface, icon, tab or range-thumb
feedback; selection and pressed states remain separate. Shared focus colors,
native-outline resets and forced-colors support live in `src/ui/shared/focus.css`.
CSS hover styles are restricted to `(hover: hover)` devices and disabled buttons
do not receive hover feedback. This follows the primary device capability; it
does not classify individual pointer events on hybrid mouse/touch hardware.

The career guide is a small Preact component with pointer-aware hover delay,
keyboard focus, click-to-pin, Escape and outside-interaction dismissal. Its
listeners are installed synchronously with the visible state and removed on
close/unmount. React Aria, React Stately and the `react`/`react-dom` npm aliases
are no longer dependencies; existing `preact/compat` utilities remain part of
Preact itself.

The match runtime wires feature controllers. Table audio owns sound/voice playback
and its cancellation, career progress owns queued posterior estimates and saving,
and the renderer's input controller owns pointer capture, dragging, and tap history.
Existing career data is validated at the legacy read boundary and normalized to
sample counts; retired quality/mistake calculations are not part of browser code.
Historical test oracles exercise old data and confirm the unchanged sample weights.

## Interface languages

The language picker uses `Intl.DisplayNames([language], { type: "language" })`
so each language name is displayed in that language. The initial language comes from the saved choice,
then the browser's preferred supported language, then Chinese. Explicit choices
are saved as `playweft.mahjong.language` through the normal acknowledged game
storage; this new key has no legacy localStorage import. The document's `lang`
attribute follows the active language.

Translations use a small built-in implementation with i18next-style nested keys,
`{{name}}` interpolation, plural suffixes selected by `Intl.PluralRules`, Chinese
fallback, and `defaultValue`. There is no i18next dependency or plugin system;
translations are plain text, without HTML or recursive `$t()` expressions.
All four JSON catalogs are bundled for
offline use. They currently cover settings, lobby/career-slot navigation and
module-download prompts; the rules help document and match presentation remain
in their existing language. Add other screens by translating their component
strings, without changing rules, persisted match data, user names or asset-pack
metadata.

```jsx
import { useTranslation } from "../../i18n/preact.jsx";

function CancelButton() {
  const { t, i18n } = useTranslation();
  return <button>{t("common.cancel")}</button>;
}
```

The hook also supports tuple access and `keyPrefix`, for example
`useTranslation(undefined, { keyPrefix: "settings.general" })`. An optional first
argument selects a top-level dictionary group: `useTranslation("settings",
{ keyPrefix: "general" })` addresses the same keys. This is a small convenience,
not a complete implementation of i18next namespaces. `withTranslation()`
is available for prop-based components. Existing `ViewComponent` classes read
`const { t } = this.context`; language changes update them without replacing
their instances or resetting menu/game state. Independently mounted theme roots
also use `I18nProvider`. Controllers can import `t` from `src/i18n/index.js` for
messages generated at action time. Persistent view-model messages should keep a
translation key and interpolation values, as the offline-resource feedback does,
so an already visible message updates when language changes. Preact escapes text;
do not render interpolated translations as raw HTML.

## Game package and local execution

The development game and Manifest are served at `/` and `/playweft.json` on
port 9141.
The platform loads the Manifest and runs the generated `game-online.lua`;
standalone matches run `src/game/rules/game.lua` through a local Worker.
`build/lua/` transforms the room entry, and
`build/vite/plugins/game-package.js` serves/emits the Manifest and both Lua
entries directly at the package root.

Solo claim windows evaluate all AI responses against the same discard snapshot.
Practice and career finals initialize Prism v760 via WebGPU before play.
All three opponents require Prism. Other career matches allow Lua fallback. `prism-lua-bridge.js` records public
events and constructs the legal menu; it masks opponent hands and draws before
the neural encoder receives them. `neural-game-ai.js` preserves the existing
turn and simultaneous-claim contracts. In the Lua path, `ai_claim_decisions`
checks every AI's ron before running lower-priority call strategy; batch
evaluation and room AI share that per-actor policy and rule priorities.
The local bridge attaches a state version, and responses
are checked against that version before being applied as ordinary claim/pass
commands. The action journal remains replayable without a new save format.
Prism history is retained in new checkpoints. Matches that require Prism
replay the action log when an older checkpoint lacks public history. Online
room projections omit this history, so room AI remains Lua. Decision evaluation
runs in an independent Prism worker. Unavailable reviews are skipped.
The [Prism notes](../build/prism/README.md) describe the pinned model, reference
comparison, source licenses and rebuild commands.

`solo-claim-controller.js` collects player intent while the Worker thinks, then
applies responses by priority and seat. Until the player responds, claim
controls stay interactive. The shared `claim-pacing.js` delays AI claims until
after the renderer reports tile contact. Computation overlaps the recognition
interval; completed passes need no presentation delay.
Room AI uses this same pacing, while its server-authorized per-actor contexts
and action transport remain separate from solo authority.

Room settings use the server-projected `roomIsOwner` to expose the host-only
return action. The host's `return_to_lobby` action resets the table to the game's
opening lobby without leaving or dissolving the platform room. The Lua entry validates
ownership, cancels turn/result timers, clears the interrupted match and private
hands, and keeps room members and their presentation preferences. Clients cancel
old AI/analysis work, clear the table and results, then show host setup or guest
waiting. Starting again uses a fresh deterministic seed.

Room entry uses `rooms.create({ lobby: "platform" })` after flushing solo
progress. The Manifest's `modes.room` supplies the Lua server and seat limits.
The platform manages the lobby, and Mahjong enters the match on
`room.stateChanged`.

The bridge contract is documented in the platform's
[integration guide](https://github.com/playweft/playweft/blob/main/docs/game-integration/README.md).

## Persistent game progress

Mahjong's local match and browser preferences use the asynchronous `localStorage.*` capabilities on the existing Playweft
bridge. The platform stores strings in its top-level IndexedDB, isolated by
validated game origin. Standalone pages use their own first-party IndexedDB.
These are local browser saves, not account or cloud synchronization.

`src/storage/game-storage.js` chooses the backend and imports explicitly listed
legacy localStorage keys once. Existing destination values win; source
keys are removed only after all imports and the migration marker commit.
Migration can resume after a failed write. An unreadable legacy store or a
failed destination read is an error, never evidence of a new game.

`src/storage/game-storage-cache.js` hydrates the complete game snapshot before the UI
starts. Existing synchronous settings read that snapshot; writes are serialized
and coalesced per key. Only acknowledged commits leave the pending queue.
Read failures and invalid saves block startup with a diagnostic retry dialog.
Write failures retain the newest in-memory snapshot for explicit retry. They
never fall back to iframe localStorage. Add new keys to the game's allowlist
before using them.

Mahjong's separate replay archive and imported asset-pack databases are outside
this localStorage migration.

Theme selection and per-theme appearance preferences share the acknowledged
platform/standalone storage under `playweft.mahjong.theme-preferences.v1`.
This record contains the selected pack ID and appearance choices keyed by pack
ID, including the built-in `__default__` theme. Old theme settings are not read
or migrated. The new key is excluded from legacy localStorage imports.

Imported theme files, catalogs, and manifest defaults remain in the local
`playweft-mahjong-asset-packs-v2` IndexedDB. Switching themes or changing an
appearance does not rewrite that database. If the selected pack is unavailable
locally, the game displays the built-in theme and preserves the preference.
Deleting a theme removes its files and preferences; deleting the selected theme
also selects the built-in default. Theme files are not platform or cloud saves.

## Replay navigation

Navigation records the latest requested position independently of the displayed
position. Rule mutations run in order, but controls remain interactive. Every
new target supersedes older work; obsolete targets stop at rule-action boundaries
and never publish a stale projection. A completed engine step is retained so
forward navigation within the same hand can resume without loading it again.
Backward navigation or an unknown engine state reloads the recorded hand.
The progress slider submits input continuously, and repeated targets coalesce.
Previous/next commands use the requested position, so repeated presses accumulate.
Draw navigation uses the canonical viewer. Its index comes
from recorded draw/claim events and semantic commands: dealer starts and rinshan
draws count, while chi/pon turns without a draw do not. Navigation crosses hand
boundaries and shares the same latest-target behavior. The slider is uncontrolled
by component rendering after its initial value, so rerenders cannot reset it.

Opponent-hand visibility is a separate desired/displayed preference. Its button
updates immediately; if rules are rebuilding, reading the visible projection
waits for stable state and applies the latest preference. AI resource preparation
has its own lifecycle and never disables navigation or visibility controls.
Only real endpoints or missing browser capabilities disable a control.

## Replay AI analysis

Replay analysis reuses career's resource preparation. The download dialog is
portalled outside the hidden lobby so it also works during replay. No model loads before consent.
Analysis reads the canonical actor from the rules worker and sends only their
public Prism request and own tiles to a separate inference worker. Revealing
opponent hands changes presentation only. GPU startup never occupies the rules
worker's playback queue. Fast seeks coalesce and stale results are discarded.
Changing turns, disabling analysis, or exiting replay clears the result.

Analysis covers the viewer's turn and their pending claim menu. Consumed tiles
and the recorded choice are display metadata; only the public Prism request
reaches the model. All legal candidates share the scoring baseline from
`decision-quality.js`. Equivalent physical copies are merged while red tiles
and hand/draw distinctions are preserved.

`src/game/replay/ai-analysis.js` builds the analysis view model;
`src/render/three-discard-scores.js` and `src/render/three-replay-actions.js` own its
presentation. Inference sessions and render resources are released when analysis
is disabled or replay exits. Stored placement reviews are not recalculated.

## Mahjong career progress

Career has three independent save slots. `CareerSlots.jsx` owns slot interactions;
the lobby controller coordinates navigation, resource preparation and persistence.
Deletion requires confirmation and storage acknowledgement, restoring the cached
record if persistence fails.

AI resource preparation runs independently of career-menu navigation.
Downloads require user consent. Starting a match awaits an in-flight
check/download, or rechecks the actual cache if preparation has already completed.
Concurrent consumers share preparation rather than duplicate prompts/downloads.
The source archive is not downloaded. A build-generated `ai/prism-v760/package.json`
defines the package's exact resource sizes and SHA-256 hashes. Network and
encoder code are built as two self-contained ES modules, shared by both inference workers.
Verified responses live in `playweft-ai:mahjong:prism-v760` Cache Storage, independently
of full-game offline settings and app build versions. AI workers read cached data
directly and import cached JS using temporary Blob URLs, revoked after import.
AI preparation never registers or waits for a Service Worker. Registration occurs
only after the user downloads the full-game offline package, or when restoring a
complete package they previously enabled. Interrupted downloads
retain completed files, and changed/missing entries alone are downloaded again.
Browser eviction is detected by checking actual entries, not a saved boolean.
Matching resources already present in a full-game offline cache are verified
and reused before calculating the missing download amount.

Career slots use `playweft.mahjong.career.slot-{1,2,3}.v1` in the same acknowledged
platform/standalone storage as local match saves. Each slot contains its current
match, placement results, current league period, recent period summaries, and
analysis counters together. Free practice keeps `playweft.mahjong.solo-save.v1`.
Completed replay archives remain independent and may be evicted without losing
career results. No account synchronization is implied by platform-owned storage.

Placement results persist until explicitly acknowledged. The slot's
`placementResultSeen` flag is flushed on acknowledgement, so an unseen result
survives reload. Older slots can show it once if league play has not begun.

`pendingLeagueResult` saves the completed league period's result snapshot
atomically with settlement before the active period resets. It survives reload
and match cleanup until acknowledgement is flushed. The next period starts at
zero points; returning to the lobby does not start a match.
Existing slots without a snapshot still load, but cannot reconstruct already
cleared historical match rows. New periods started before the update settle
normally and produce a result snapshot when their eighth match completes.

Version 1 progression is deliberately game-specific, not the official league
rulebook: three hanchan placement matches, then eight hanchan per period across
E1, D3, D2, D1, C3, C2, C1, B2, B1, A2, A1. Match points are
`(final score - 25000) / 1000 + [30, 10, -10, -30][rank - 1]`; raw canonical
opening-seat order breaks tied scores consistently with replay export. C3 period
scores of at least +34 promote one tier, at most -36 relegate one, and otherwise
retain the tier. Promotion starts at +30 for E1 and both thresholds rise by
1 point per tier, keeping a 70-point interval between promotion and relegation.
E1 cannot relegate; A1 relegates at -30 and cannot promote.
A2 promotes at +39 and relegates at -31.
An A1 period reaching +24.5 pt qualifies for a separate four-hanchan final.
The cutoff is the 2021–2026 A1 fourth-place mean (878.8 pt across 288 hanchan),
scaled to eight matches and rounded upward to 0.1 pt. Finals start at zero,
retain the same player IDs and names, rotate opening winds across four matches,
and require Prism for all three opponents without Lua fallback. Each player's
match points are accumulated independently. Ties compare first-, second-, then
third-place counts, followed by the final match's rank. The winner is 雀王.
The completed finals score sheets persist in the career; after acknowledgement,
play continues in the next A1 period. A finals loss does not itself demote A1.
Thresholds apply to raw eight-match totals when the period ends, including
periods already in progress. Previously settled results are not recalculated.
Progression constants, `leagueThresholds` and placement
thresholds are in `src/game/career/career.js`. Ranked opponents interpolate
expected Prism count from 0 at E1 to 3 at A1 in steps of 0.3. The integer part
is guaranteed; the fractional part is the probability of one additional Prism
opponent. Identities are randomly selected once per match using an independent
seeded stream and saved as `prismPlayerIds`. Restores keep those identities even
if the reported tier changes. Mixed claim windows evaluate the selected Prism
and Lua players against the same state and retain normal ron/call priorities.
Initial placement uses the default opponent policy with Lua fallback.
Practice checks the shared AI package before opening its match menu and again
before starting or resuming. Room hosts bypass these local checks.

Initial placement grants C2 when three-match points total at least +120,
regardless of decision metrics, or when the total is at least +90 and at least
30 effective manual-decision samples have Bayesian content score strictly >85.
Content score is the equal arithmetic mean of three independently estimated
match posteriors, using `valueUnit=0.005`. Major-error rates and legacy
single-action quality no longer participate in placement. Missing Bayesian
scores are neutral for quality correction.
Otherwise placement uses an internal quality correction:
`clamp(4 * (meanQuality - 80), -80, 80) * min(1, reviewed / 60)`.
No reviewed decisions means zero correction. Add it to the three-match total
and use the thresholds >=+90 C3, >=+30 D1, >=-30 D2, >=-90 D3, below -90 E1.
The correction never bypasses the raw-point or review requirements for C2, and
there is no major-error-rate condition. Match points, saved settlement totals,
league points and the result UI retain raw match scores; neither the correction
nor the adjusted placement total is displayed or saved as a separate field.
Saved, completed placements are not recalculated. Placement is bounded to
E1–C2. These are provisional game-balance thresholds, not calibrated human-rank
estimates.

Practice and all career phases score manual decisions. Only placement uses the
score for progression. Practice keeps observations in the active save until
settlement. A rematch starts fresh observations even when it shares the same
worker and action log. The completed replay stores its own evidence until the
score worker finishes, so reopening the replay list can retry an interrupted
estimate. Saving the score removes the temporary evidence.

For a manual decision, the match worker captures a compact pre-action snapshot,
applies the action and returns its projection without running policy evaluation.
The snapshot contains the player's hand, public melds/discards, score and round
context, exposed dora indicators and only the live wall's length (zero-filled).
It adds only the current hand's chronological public events and the observer's
own temporary/riichi furiten flags. It omits opponents' hands, future tile
identities, ura indicators and paipu, and is assembled inside Lua before crossing
the Worker bridge. The legal candidate menu is computed in the review worker.
Claim snapshots add only the viewer's pending call options and the public
discard, never another player's pending options. Only accepted manual responses
request evaluation; responses superseded by a higher-priority claim do not count.
The client lazily creates a separate review Worker/engine, so neither the discard
animation nor the authoritative worker's next AI/claim request waits for review.
The session presents these accepted discards before persistence, including a
match-ending discard. The journal is saved immediately; late evaluations update
the latest journal only while the originating match/save generation is active.
Settlement waits for outstanding reviews before computing the grade. Leaving a
career match drains pending reviews before closing the worker and flushing storage. Worker
failure or review timeout counts as unavailable rather than an incorrect choice.
On WebGPU, `prism-review.js` evaluates all candidates together, including riichi
and dama. Loss is `max(scores) - selectedScore` in the model's
`[2/3, 1/3, 0, -1]` placement utility. It is not this game's raw match pt.
Single-action review and replay recommendations share `decision-quality.js`.
For all semantically distinct legal options, use the precision likelihood
`q(a|beta) = softmax(-beta * loss(a))` and a shared uniform prior on
`r = tanh(beta * 0.005 / 2)` in `[0,1]`. Deterministic integration gives
`b(a) = E[r * q(a|beta)] / E[q(a|beta)]`; relative action quality is
`100 * b(a) / b(best)`. The whole candidate menu contributes to this score.
Duplicate physical copies are merged, retaining red and hand/draw distinctions.
Replay normalizes against the complete legal menu, including riichi, ordinary
discards, kans, wins and claim responses.
The next recorded action for the current viewer is resolved inside the rules
worker and attached as display metadata, never included in Prism's inference
request. Claim selection lookup stays inside the contiguous response window,
even when another seat's response is logged first.
There is no separate loss interpolation curve. Two alternatives separated by
0.005 have relative quality 60 in the continuous model; other menus can differ.
Display scores are rounded, with 100 reserved for exactly zero loss and positive
losses capped at 99. Invalid losses fail explicitly. This is deterministic
single-action display scoring, not posterior sampling or whole-match skill.
Career content scores and placement continue using their existing mixture
posterior and prior unchanged; displayed action scores are not averaged into it.
Unavailable Prism review returns unavailable and never falls back to Lua review.
Legacy review records may retain their loss >=0.01 major-mistake flags for
save compatibility; those flags do not affect placement.
No loss tolerance is subtracted. Exact action agreement remains a
separate diagnostic. Forced/equivalent-only menus, near-optimal passes, and
near-optimal accepted wins supply no positive credit. Declining a useful call
or win can still contribute a loss. Reviews reconstruct fresh encoder contexts
from actual history, restore private furiten, and never accept the recommended
move. The shared inference kernels and FP32 weights are unchanged.

Neural evidence is stored separately in `analysis.prism` with the model revision
and per-hand counts, summed quality and major errors. Each hand contributes at
most six effective samples, while later mistakes still update its means.
Quality shrinks toward neutral 80 until twelve effective samples. Existing
evidence and legacy counters remain readable, and fallback evidence does not
double-count neural reviews. Their effective sample counts still supply the
existing minimum-review and sample-size requirements. Bayesian content score
supplies the quality value; major-error rates do not gate C2. The third-match
grade waits for current posterior estimates and records the placement-rule
version/configuration. Pending saves survive reload without creating a fourth
placement match. Grade boundaries and raw match-point display are unchanged.
These thresholds are product defaults, not calibrated human rank estimates.

In the Lua fallback, one candidate analysis supplies the recommendation and public structural
features for each legal action. Review completes ukeire/wait analysis for every
minimum-shanten candidate, with no extra precision for the selected discard.
`decision-evidence.js` evaluates these features independently of the policy's
total score gap. Efficiency considers shanten regression and material acceptance
loss, allowing compensation in value, safety, shape, future safe reserves,
special-hand progress and wait quality. Acceptance differences below four tiles
or 15% are tolerated. Defense distinguishes genbutsu against every active threat
from weighted danger estimates; only weak attacks with a confirmed opposing
riichi and a safe alternative can receive high-confidence defensive penalties.
Strong attacks and chase objectives are exempt from that major-error rule.
Value compares near-equal speed/safety alternatives. Final-hand protect and
riichi chase/protect evidence contributes to placement, conservatively.

Legal riichi and dama on the same tile remain separate actions, respecting
closure, >=1000 points and at least four live-wall tiles. Policy riichi margins
remain diagnostic only: disagreeing costs at most 25 quality points with weight
1 and never establishes a major error by itself. Clear structural regressions,
dead waits with a live alternative, and unnecessary danger can be major errors
with weight 2. These weights express heuristic rule strength, not statistical
confidence. Weighted danger is not a calibrated deal-in probability. The playing
AI remains unchanged. Agreement compares action type, tile kind and red status,
not interchangeable physical copies, and does not determine quality.
Chi, pon, daiminkan and passing are compared within the same claim window.
Passing is the zero baseline; calls reuse the playing policy's route, guaranteed
yaku, shanten, value, dealer and public-threat analysis, with full post-call
discard analysis and kuikae restrictions. Passing a call without a concrete
speed/yaku benefit provides no positive evidence. Calling without guaranteed
yaku alone is not a major error; open routes may still develop. A call that
regresses shanten without compensating value at low pressure can be major.
Kan policy scores remain diagnostics; speculative rinshan/dora outcomes supply
no positive skill evidence. Questionable kan commitments receive only weight-1
loss capped at 25, never major; declining a preferred kan is not penalized.
Self-kan scores no longer force a positive margin merely because the playing
policy prefers kan. A forced riichi discard with no kan alternative is excluded.
Agreement normalizes a call's consumed tile kinds/red status, so interchangeable
physical copies and different equivalent option indices agree.
Automatic actions, cancelled claim responses and non-choice
forced actions are not rated. Missing analysis is recorded separately rather
than as a failed decision. The fallback review facade is `evaluate-decision.js`.
`review-statistics.js` stores evidence per ability and public hand identity in
the career record. Within a hand, each ability's statistical weight is capped at
6 and effective sample weight at 12 (two weight units equal one effective sample).
Later decisions still update the hand's means after the caps are reached.
The four abilities each contribute one quarter of quality; unobserved abilities
stay neutral at 80, and observed scores shrink toward 80 until 12 weight units.
Major-error gating uses the highest observed ability-specific rate so easy
attacks cannot dilute defensive errors. Uninformative choices supply no sample,
perfect-score credit or major-error denominator. Legacy counters remain readable
and are preserved when an in-progress match begins receiving new evidence.
Completed placements are never recalculated. These are provisional heuristic
skill diagnostics, not calibrated expected-point losses, probabilities or Elo.

Final settlement and the resumable match are written together, deduplicated by
match ID. Starting the next match allocates a fresh seed and ID. Restoring a
finished but unsettled checkpoint repairs its settlement; restoring an already
settled result never counts the match twice. Invalid slot records block startup
and preserve the original data.


### Brush font coverage

The Bakudai font subset is generated from UI markup and dynamic game labels.

`npm run fonts:check` verifies the generated glyph list
against the current lobby labels, career-result labels and known dynamic brush labels. Rebuild using
`bash build/fonts/build-bakudai-subset.sh /path/to/Bakudai-Regular.woff2`.
The script regenerates the text list, checks source coverage, builds WOFF2 and
verifies its output cmap. Missing simplified 继/续/厅/联/赛/开 codepoints use
the corresponding 繼/續/廳/聯/賽/開 glyphs while preserving UI/accessibility text.

## Build-time base path

`BASE_PATH` is normalized by `build/vite/base-path.js` for production builds.
The package plugin rebases the generated Manifest; Vite emits the root game and
help entries directly. After version stamps have been written to HTML,
`build/vite/plugins/static-site.js` nests the site under `dist/<base>/` and keeps
`_headers` at the upload root. The fixed `dist/` root is emptied on every build.
There is no multi-game packaging or post-build game-directory flattening.

Vite injects the site/package base into `src/runtime/package-paths.js`.
Development uses `/` for both. Offline discovery, completion markers, and
Service Worker registration use these helpers. The worker resolves its own
base from its script URL and ignores resources outside that prefix. Build tests
cover root, one-level and nested bases, resource and Manifest reachability,
worker/version paths, and stale-output removal.
