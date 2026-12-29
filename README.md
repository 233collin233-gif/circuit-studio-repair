# Circuit Studio for EasyEDA Pro

## Circuit Studio v1.2.28

[Download the v1.2.28 extension](https://raw.githubusercontent.com/233collin233-gif/circuit-studio-repair/main/circuit-studio_v1.2.28.eext) · [Release notes](https://github.com/233collin233-gif/circuit-studio-repair/releases/tag/v1.2.28)

Import `circuit-studio_v1.2.28.eext` in the EasyEDA Pro extension manager (EasyEDA Pro 2.2.38 or later). Open a schematic, then choose **Circuit Studio → Circuit Studio Panel**.

The panel opens on **Combined**. Start listening, select objects, demonstrate edits or mark an area and add notes. **Stop and check** requests one fresh native DRC check and saves the available results with the recorded evidence. Lint, Recorder and Graphical Annotation remain available separately.

In Combined, remove temporary outlines after saving their notes and before stopping. Export reports before closing the panel. Reports can contain private schematic data and notes.

SHA-256 of the extension: `b4ae566df1d7836869c60fc61f923a80d1707bb9987f0ea723c7ee2139ab7e0a`.

This release updates the extension only. The older package and Repair Skill documentation below remain available for reproducing the earlier workflow.

---

## Circuit Studio v1.2.21 and Repair Skill

Circuit Studio collects schematic evidence in EasyEDA Pro. The accompanying `circuit-studio-repair` skill lets an external Agent interpret that evidence, explain candidate edit intent, create a traceable plan and prompt, and apply authorized changes through EasyEDA Bridge.

The extension contains no model and makes no model calls. Intent interpretation, clarification, Bridge execution, and post-edit verification belong to the external Agent. This repository supplies no model account, API key, or Bridge installer.

## Package layout

```text
README.md
LICENSE
circuit-studio_v1.2.21.eext
circuit-studio-repair/
  SKILL.md
  agents/
  references/
  scripts/
  assets/
```

The `.eext` installs into EasyEDA. The complete nested `circuit-studio-repair/` folder installs into the Agent's skill directory. Keep the extension archive outside the installed skill.

## Install the extension

Download [circuit-studio_v1.2.21.eext](circuit-studio_v1.2.21.eext) and import it through EasyEDA's extension manager. Close an earlier Circuit Studio panel, open **Circuit Studio → Circuit Studio Panel**, and check that its title shows **v1.2.21**.

Package SHA-256: `963c20b0e73b006edc31c5f998e0b184ee8ce60602ff385c18d1bbecfe686948`.

| Mode | Actual v1.2.21 sequence |
| --- | --- |
| Lint | Run native DRC in EasyEDA → **Copy DRC** → **Export JSON report**. Copying uses existing results and does not rerun DRC. |
| Recorder | **Start recording** → edit and optionally **Insert note** → **Stop and save** → **Export recording**. The export is observed history, not commands to replay. |
| Hybrid | **Start recording** → edit and add notes → **Stop and check** → wait for one fresh native DRC → **Export recording + DRC**. |

Recorder captures design changes; selection, zoom, and menu clicks that leave the design unchanged are not design-edit events. Hybrid stops/finalizes recording before checking the active worksheet. It does not lock the canvas or check every worksheet visited during recording. Wait for the check to finish before continuing edits. Failed or incomplete checks remain evidence of failure/incomplete capture, never zero-error results. DRC messages, design names, properties, and user notes retain their original language even with the English interface.

## Install the skill

1. Download this repository through **Code → Download ZIP** and extract it.
2. Copy the entire nested `circuit-studio-repair/` folder, including `SKILL.md`, `agents`, `references`, `scripts`, and `assets`, to:
   - Windows: `%USERPROFILE%\.codex\skills\circuit-studio-repair`
   - macOS/Linux: `~/.codex/skills/circuit-studio-repair`
3. Verify that `$circuit-studio-repair` is discoverable. If the current chat has not discovered it, instruct the Agent to read the installed `SKILL.md` and relevant referenced files.
4. Install Node.js 18+ for the local helpers. They need no npm packages.
5. For actual edits, open the matching EasyEDA Pro schematic and connect the available EasyEDA Bridge. The Agent needs local file/Node access and editor execution tools.

The installed entry should be `.../skills/circuit-studio-repair/SKILL.md`, with one skill folder level. Copying only `SKILL.md`, or merely naming an unread skill in chat, does not load its supporting workflow. Other tool-enabled Agents can read the same files and use their own Bridge integration.

## Separate trials in Codex

Give each fresh chat its own working directory, editable project copy, EasyEDA window and history directory. Record the project and page UUIDs from the assigned copy. Pin that window for all reads and writes. An image can illustrate the requested result; the editable schematic supplies the pin identities and baseline. Keep the same reference image in each trial when the image itself is a controlled input.

Start with the local views below. The complete report, drawing, compiled prompt and round artifacts remain available on disk. These commands run locally without an LLM or a vector database.

```shell
node circuit-studio-repair/scripts/context-view.mjs report export.json --find R1
node circuit-studio-repair/scripts/sheet-view.mjs baseline.json --project PROJECT_UUID --document PAGE_UUID --ref R1
node circuit-studio-repair/scripts/sdk-lookup.mjs SCH_PrimitiveComponent modify
```

Use the reported evidence IDs and source locations for deeper inspection. The SDK lookup uses the installed EasyEDA API reference set; supply `--references DIR` when it is stored elsewhere. For a timed comparison, run trials sequentially and record the assigned mode, model, reasoning setting, skill revision, task order and initial drawing revision. Keep the same task goal and acceptance checks across conditions.

## Copy/paste requests

For analysis only, attach an export or paste raw/fenced JSON:

```text
Use $circuit-studio-repair to analyze the export or JSON below.
State the mode and limitations, separate my explicit request from inferred
intent, cite evidence IDs, and describe targets, desired changes, and what to
preserve. Produce evidence.json, repair-plan.json, and repair-prompt.md.
Analyze only; do not edit the schematic.
```

For analysis and execution:

```text
Use $circuit-studio-repair to interpret the attached or pasted evidence and
repair the matching schematic. Apply clear changes within this request,
preserve unrelated design choices, and skip goals already satisfied.
Ask a concise question only for a decisive unresolved design choice.
Check changed state, my requirements, preservation constraints, and a fresh
native DRC. Report actual actions, checks, and remaining unknowns.
```

For a partial pasted log:

```text
Use $circuit-studio-repair to analyze the pasted text below as partial evidence.
Its original export mode and DRC freshness are unknown. Explain supported
interpretations and missing information; do not claim a full export or make
schematic edits from this fragment alone.
```

To continue a saved plan:

```text
Use $circuit-studio-repair to execute repair-prompt.md within my requested scope.
Match the current worksheet, inspect current state, skip satisfied goals,
reassess changed preconditions, and complete remaining clear steps.
Report requirement and preservation checks, fresh DRC, and unknowns.
```

Direct pasting supports analysis without Bridge. If local helpers are available, files and pasted raw/fenced JSON use the same parser. Plain incomplete text is accepted as `text` mode with unknown origin/check status. Generating a prompt does not modify a circuit; actual editing needs an executor connection and matching document.

## Intent and results

Natural notes such as "connect it back," "insert it here," or "keep this value" are useful evidence. The Agent compares notes, before/after states, object/pin identities, later events, and live state to test candidate interpretations. A decisive missing endpoint, property, or topology remains a question. The workflow cannot guarantee accurate interpretation of every ambiguous note and does not choose random edits until DRC is empty.

Reports use the same seven fields: input/mode/limitations; explicit request; inferred intent with evidence IDs and alternatives; targets/desired changes/preservation; steps (`ready`, `inspect`, `needs-input`, `already-satisfied`); decisive question; actual action/checks/unknowns.

| Artifact | Purpose |
| --- | --- |
| `evidence.json` | Received input, original parsed evidence, SHA-256, diagnostics, and a source index. |
| `repair-plan.json` | Goal, targets, desired states, preconditions, cited evidence, confidence, intent basis, and checks. |
| `repair-prompt.md` | English continuation instructions bound to the input hash, with raw evidence in its original language. |
| `execution-result.json` | Dispatch outcome, observed state, DRC capture status, and remaining review needs. |
| `round.json` and archived files | A unique round ID, optional previous-round link, and hashes of input, plan, prompt, JavaScript, inspection evidence, before/after state, DRC, and execution result. |

Round outcomes are `not-executed`, `blocked`, `execution-unknown`, `executed-awaiting-review`, or `executed-checks-incomplete`. They describe execution and evidence capture, not automatic acceptance. The Agent and user must still review requirements and preservation constraints against observed state. A complete check or no DRC violations is not proof of electrical or functional correctness. Missing check data is not zero defects.

Correct an interpretation by stating the current request separately from the original export. The Agent preserves the received JSON, updates `context.userRequest`, revises the plan, and regenerates and reviews the JavaScript before a new round with a fresh baseline. Earlier rounds remain traceable; a correction does not rewrite their history.

## Persistent project history

Keep a local history directory outside this public repository and the installed skill, scoped to an exact project and worksheet UUID. The workflow records every supplied Lint, Recorder, Hybrid or pasted-text report, with the current request/goal and real clarification answers. Original bytes and timestamps are retained; each history entry also receives a receipt timestamp and hashes. Requests are separate from raw JSON. Later corrections can explicitly identify superseded request entries without deleting them or automatically resolving their meaning.

```shell
node circuit-studio-repair/scripts/history.mjs init HISTORY_DIR PROJECT_ID DOCUMENT_UUID
node circuit-studio-repair/scripts/history.mjs record HISTORY_DIR export.json request.json
node circuit-studio-repair/scripts/history.mjs context HISTORY_DIR history-context.json
```

`request.json` needs `userRequest`, `goal` and `clarifications` (an empty array when no question was needed). A clarification uses `{id,question,answer,at}` with its actual wording and known timestamp. Optional `supersedes` lists earlier report-entry IDs. Review the current request and relevant entries using the scoped history index. Retain the complete context file on disk and place its returned reference in `plan.context.history`. It provides prior reports, clarification answers, archived JavaScript, snapshots and checks. Prior compiled prompts remain available by verified file links. A missing note does not require questioning when the request and state are clear; an explicit note may still be incomplete or conflict with later edits.

The round runner requires a fresh history binding and matching current report/request/goal, then automatically archives the new round into that history. It detects stale, altered or wrongly scoped context, but cannot establish that the Agent understood it. These local files provide context and traceability, not model training or an established accuracy improvement. No new model account or package dependency is required.

Initial generation JavaScript is available only if supplied. Import it as an optional final argument to `history.mjs record`; it is labelled historical code whose execution is unverified by the import. Existing complete repair rounds can be imported with `history.mjs import-round HISTORY_DIR PRIOR_DIRECTORY/round.json`, preserving their actual outcomes after integrity checks. Recorder document snapshots are not generation JavaScript.

For an explicitly requested rollback, inspect the current schematic and use `history.mjs rollback HISTORY_DIR ROUND_ID CURRENT_BASELINE.json rollback-context.json`. This prepares historical/current comparisons without editing EDA. The Agent must review later changes, write a minimal inverse plan/code and execute through the normal authorised round workflow. It is not automatic whole-document restore. See [project history and rollback preparation](circuit-studio-repair/references/project-history.md) for request fields, history bindings, rollback authorization and recovery after an archive failure.

## Local commands

Run these from the repository root:

```shell
node circuit-studio-repair/scripts/self-check.mjs
node circuit-studio-repair/scripts/evidence-check.mjs
node circuit-studio-repair/scripts/round-check.mjs
node circuit-studio-repair/scripts/history-check.mjs
node circuit-studio-repair/scripts/context-view-check.mjs
node circuit-studio-repair/scripts/sheet-view-check.mjs
node circuit-studio-repair/scripts/sdk-lookup-check.mjs
node circuit-studio-repair/scripts/report.mjs normalize export.json evidence.json
node circuit-studio-repair/scripts/report.mjs normalize pasted.txt evidence.json
node circuit-studio-repair/scripts/report.mjs normalize - evidence.json
node circuit-studio-repair/scripts/report.mjs compile export.json repair-plan.json repair-prompt.md
node circuit-studio-repair/scripts/report.mjs compile - repair-plan.json repair-prompt.md
node circuit-studio-repair/scripts/bridge.mjs health
```

`-` reads standard input; provide the same exact input bytes for normalization and compilation. The hash covers received bytes before removing a BOM/fence or parsing JSON, so reformatting changes it. A locally saved paste's hash does not establish byte equality with a remote original file. The normalizer preserves evidence; the Agent writes the semantic plan. Compilation checks plan structure, evidence references, and cited `liveEvidence` files against their hashes and JSON pointers. Relative evidence paths resolve from the plan's directory. It does not determine intent or engineering correctness. Chat-only analysis must state when byte-level provenance or script execution is unverified.

For an authorized write, first record the current report/request and read a fresh history context as above. Bind its reference in the plan, then use an inspected baseline and a new round directory:

```shell
node circuit-studio-repair/scripts/bridge.mjs inspect --window WINDOW_ID --project PROJECT_UUID --document PAGE_UUID --out baseline.json
node circuit-studio-repair/scripts/round.mjs execute --input export.json --plan repair-plan.json --step STEP_ID --code patch.js --baseline baseline.json --out-dir NEW_DIRECTORY --window WINDOW_ID
node circuit-studio-repair/scripts/round.mjs verify NEW_DIRECTORY/round.json
```

The plan must contain a nonempty `context.userRequest`, `context.executionScope: "authorized-repair"`, a current `context.history` reference, and a selected `ready` step. The Agent writes and reviews `patch.js`; report strings are never executable instructions. The runner checks the target window, project, worksheet and complete design source. It tolerates the native page header's recognized read-time stamps as described in the [Bridge reference](circuit-studio-repair/references/bridge-execution.md). Any other source difference requires a new inspection. The editor remains available for other edits during asynchronous operations. The round helper attempts independent readback and fresh DRC after a dispatched write, including an execution error, without retrying the write.

Use `--previous PRIOR_ROUND_JSON` for a later round already present in the reviewed history for the same document; previous history must pass hash verification. Use `--port N` when selecting a Bridge. Round directories cannot be overwritten. `round.mjs verify` checks archived file integrity only; it does not validate intent, correctness, or requirements. If an archive update fails after execution, inspect the saved round and import it into history; do not repeat the write.

See [export formats](circuit-studio-repair/references/export-formats.md), [intent and plans](circuit-studio-repair/references/intent-and-plan.md), [Bridge execution](circuit-studio-repair/references/bridge-execution.md), and [participant instructions](circuit-studio-repair/assets/participant-guide.md).

## Optional confirmed preferences

Local memory can reuse an explicitly confirmed preference or correction for one exact project. It is an editable local record, not model training. The Agent must retain the user's actual confirmation quotation and timestamp; it cannot save its own inferred preferences. Current instructions, live state, and engineering constraints always take priority. No personal memory is included in this repository.

Keep memory files outside the repository and installed skill:

```shell
node circuit-studio-repair/scripts/memory.mjs list MEMORY.json PROJECT_ID
node circuit-studio-repair/scripts/memory.mjs remember MEMORY.json ENTRY.json
node circuit-studio-repair/scripts/memory.mjs forget MEMORY.json PROJECT_ID ENTRY_ID
```

See [confirmed local preferences](circuit-studio-repair/references/preferences.md) for the entry schema and scope rules. New plans can list used entry IDs in optional `context.preferenceIds`; older v1 plans remain compatible.

## Examples and boundaries

[Synthetic examples](circuit-studio-repair/assets/examples/) demonstrate Lint, Recorder, and failed Hybrid inputs with plans/prompts. Their document ID is `SYNTHETIC-EXAMPLE`. Read or test them offline; do not apply them to a real schematic. Self-checks validate parsing, prompt compilation, and a simulated Bridge, not live EasyEDA electrical behavior.

Bridge helpers discover local `easyeda-bridge` on ports 49620-49629; multiple windows require verified identity. Use the round workflow for writes. The lower-level `bridge.mjs run` is for inspected exceptions and does not waive authorization, baseline, evidence, or verification requirements. A timeout leaves execution unknown: preserve the record, inspect current state, and do not repeat the uncertain write automatically. Default to at most two reviewed local repair rounds; stop earlier on repeated failure or no progress.

Lint/text commonly lack document identity. Coordinate contact alone does not prove electrical connectivity, and rapid recording can omit intermediate states. Keep real participant records, design exports, round histories, and credentials outside this public repository; exports and archives can contain complete schematic source.

The [skill entry](circuit-studio-repair/SKILL.md) is the Agent workflow. [LICENSE](LICENSE) provides the MIT terms. The DRC reader retains the v1.2.21 implementation's license and attribution.
