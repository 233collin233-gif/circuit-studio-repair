import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function request(base, route, body, timeout = 3000) {
  const response = await fetch(base + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeout)
  });
  const result = await response.json();
  if (!response.ok || result.success === false) throw new Error(result.error || 'Bridge HTTP ' + response.status);
  return result;
}
export async function discover(port) {
  const ports = port ? [Number(port)] : Array.from({ length: 10 }, (_, i) => 49620 + i);
  if (ports.some(p => !Number.isInteger(p) || p < 1 || p > 65535)) throw new Error('Invalid port');
  const found = (await Promise.all(ports.map(async p => {
    const base = 'http://127.0.0.1:' + p;
    try { const health = await request(base, '/health', undefined, 800); return health.service === 'easyeda-bridge' ? { base, health } : null; }
    catch (_) { return null; }
  }))).filter(Boolean);
  if (found.length !== 1) throw new Error(found.length ? 'Multiple bridges: select --port explicitly.' : 'No EasyEDA Bridge found on loopback.');
  return found[0];
}
export async function selectWindow(base, requested) {
  const result = await request(base, '/eda-windows');
  const windows = (result.windows || []).filter(w => w.connected);
  if (requested) {
    if (!windows.some(w => w.windowId === requested)) throw new Error('Requested EDA window is not connected.');
    return requested;
  }
  if (windows.length !== 1) throw new Error('Use --window with the verified target window; connected IDs: ' + windows.map(w => w.windowId).join(', '));
  return windows[0].windowId;
}
// Keep this function self-contained: the same guard also runs inside EasyEDA
// immediately before dispatch. Native SCH_PAGE exports regenerate three read
// stamps in their first DOCHEAD, including on consecutive reads without edits.
export function sameSchematicSource(expected, observed) {
  if (typeof expected !== 'string' || typeof observed !== 'string') return false;
  if (expected === observed) return true;
  const endA = expected.indexOf('\n'), endB = observed.indexOf('\n');
  if (endA < 0 || endB < 0 || expected.slice(endA) !== observed.slice(endB)) return false;
  function stableHeader(line) {
    const prefix = '{"type":"DOCHEAD"}||';
    const cr = line.endsWith('\r') ? '\r' : '';
    if (cr) line = line.slice(0, -1);
    if (!line.startsWith(prefix) || !line.endsWith('|')) return null;
    const raw = line.slice(prefix.length, -1);
    let h;
    try { h = JSON.parse(raw); } catch { return null; }
    // Exact serialization rejects duplicate keys, number precision loss and
    // alternate layouts. All stable and unknown fields, including order, survive.
    if (!h || h.docType !== 'SCH_PAGE' || typeof h.uuid !== 'string' || !h.uuid ||
        typeof h.editVersion !== 'string' || !h.editVersion || typeof h.client !== 'string' ||
        !/^[0-9a-f]{16}$/.test(h.client) || !Number.isSafeInteger(h.updateTime) ||
        !/^\d{13}$/.test(String(h.updateTime)) || h.version !== String(h.updateTime) ||
        JSON.stringify(h) !== raw) return null;
    h.client = ''; h.updateTime = 0; h.version = '';
    return JSON.stringify(h) + cr;
  }
  const a = stableHeader(expected.slice(0, endA));
  return a !== null && a === stableHeader(observed.slice(0, endB));
}

// Combine recorded and requested IDs before choosing a window. Old inspection
// files may contain only document and source; live history checks still apply.
export function baselineTarget(baseline, requested = {}) {
  if (!baseline.document?.uuid || typeof baseline.source !== 'string' || !baseline.source.trim()) {
    throw new Error('Baseline must contain the matching document and complete source.');
  }
  const recorded = { documentId: baseline.document.uuid, projectId: baseline.projectId,
    tabId: baseline.document.tabId, windowId: baseline.windowId };
  if (baseline.document.parentProjectUuid) {
    if (recorded.projectId && baseline.document.parentProjectUuid !== recorded.projectId) throw new Error('Baseline project identity is inconsistent.');
    recorded.projectId ??= baseline.document.parentProjectUuid;
  }
  const target = { ...requested };
  for (const [key, value] of Object.entries(recorded)) {
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.trim() || (requested[key] && requested[key] !== value)) {
      throw new Error('Baseline does not match the requested ' + key + '. Inspect the target again.');
    }
    target[key] = value;
  }
  return target;
}

// Sent to the addressed editor. Read the document last so that the final
// active-tab check is adjacent to the action. SDKs may omit parentProjectUuid.
async function readTarget(eda, expected) {
  const project = await eda.dmt_Project?.getCurrentProjectInfo?.();
  const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  const projectId = project?.uuid;
  if (!doc?.uuid || (expected.documentId && expected.documentId !== doc.uuid)
      || (expected.projectId && expected.projectId !== projectId)
      || (doc.parentProjectUuid && doc.parentProjectUuid !== projectId)
      || (expected.tabId && doc.tabId !== expected.tabId)) {
    throw new Error('Target project, document or tab changed or is unavailable.');
  }
  if (expected.schematic && doc.documentType !== 1 && !(doc.documentType === undefined && doc.type === 'SCH_PAGE')) {
    throw new Error('Target document is not a schematic page.');
  }
  return { projectId, document: doc };
}

async function main() {
  const [command, ...args] = process.argv.slice(2), opts = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--port', '--window', '--out', '--code', '--document', '--project', '--baseline'].includes(args[i]) || !args[i + 1] || opts[args[i].slice(2)] !== undefined) throw new Error('Invalid or duplicate option');
    opts[args[i].slice(2)] = args[i + 1];
  }
  if (!['health', 'inspect', 'drc', 'run'].includes(command)) throw new Error('Commands: health | inspect | drc --document UUID | run --document UUID --code FILE [--baseline INSPECT.json]; options --port --window --project --out');
  if (opts.baseline && command !== 'run') throw new Error('--baseline applies to run.');
  const { base, health } = await discover(opts.port);
  if (command === 'health') { console.log(JSON.stringify({ base, health, ...await request(base, '/eda-windows') }, null, 2)); return; }
  if (!opts.out) throw new Error('--out is required to preserve full output.');
  if ([opts.code, opts.baseline].some(file => file && !path.relative(file, opts.out))) throw new Error('Output would overwrite an input.');
  let target = { windowId: opts.window, documentId: opts.document, projectId: opts.project };
  let baseline;
  if (opts.baseline) {
    baseline = JSON.parse((await fs.readFile(opts.baseline, 'utf8')).replace(/^\uFEFF/, ''));
    target = baselineTarget(baseline, target);
  }
  const windowId = await selectWindow(base, target.windowId);
  const result = await execute(base, windowId, command, {
    ...target, expectedSource: baseline?.source,
    code: opts.code ? await fs.readFile(opts.code, 'utf8') : undefined
  });
  await fs.writeFile(opts.out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ windowId, file: path.resolve(opts.out), success: true }));
}

// Shared transport for the CLI and the recorded execution workflow.
export async function execute(base, windowId, command, options = {}) {
  if (!['inspect', 'drc', 'run'].includes(command)) throw new Error('Unsupported editor command');
  if (typeof windowId !== 'string' || !windowId.trim()) throw new Error('An addressed Bridge window is required.');
  const expected = { projectId: options.projectId, documentId: options.documentId, tabId: options.tabId,
    schematic: !!options.projectId };
  const guard = `const readTarget = (${readTarget.toString()});
const expectedTarget = ${JSON.stringify(expected)};
const initial = await readTarget(eda, expectedTarget);
const target = { ...expectedTarget, documentId: initial.document.uuid, projectId: initial.projectId, tabId: initial.document.tabId };
const assertRepairTarget = async () => { await readTarget(eda, target); };
`;
  let code;
  if (command === 'inspect') {
    code = guard + `const source = await eda.sys_FileManager.getDocumentSource();
await assertRepairTarget();
if (typeof source !== 'string') throw new Error('Document source is unavailable.');
return { ...initial, source };`;
  } else {
    if (!expected.documentId) throw new Error('--document UUID is required before DRC or mutation.');
    if (command === 'run') {
      if (typeof options.code !== 'string' || !options.code.trim()) throw new Error('Provide reviewed Agent-authored JavaScript, never an export note.');
      const sourceGuard = options.expectedSource === undefined ? ''
        : `const liveSource = await eda.sys_FileManager.getDocumentSource();
if (!(${sameSchematicSource.toString()})(${JSON.stringify(options.expectedSource)}, liveSource)) throw new Error('Source changed before execution; patch not started.');
await assertRepairTarget();\n`;
      code = guard + sourceGuard + '\nreturn await (async () => {\n' + options.code + '\n})();';
    } else {
      const reader = await fs.readFile(new URL('./drc-reader.js', import.meta.url), 'utf8');
      code = guard + '\nreturn await (async () => {\n' + reader + `
const issues = await CircuitStudioLinter.runLint({rerun:true, beforeCheck:assertRepairTarget});
await assertRepairTarget();
return {kind:'lint', at:new Date().toISOString(), ...initial, issues, text:issues.map(r=>r.rawText).join('\\n'),diag:globalThis.__csLastLintDiag};
})();`;
    }
  }
  // A timeout has an uncertain outcome. The CLI deliberately never retries writes.
  const response = await request(base, '/execute', { code, windowId }, options.timeout ?? 120000);
  if (response.windowId !== undefined && response.windowId !== windowId) throw new Error('Bridge replied for a different window.');
  return command === 'run' ? response.result : { ...response.result, windowId };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
