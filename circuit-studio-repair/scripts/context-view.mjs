import { parseArgs } from 'node:util';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readInput } from './report.mjs';
import { loadHistoryContext } from './history.mjs';

const usage = 'context-view.mjs report INPUT [--channel CHANNEL] [--id ID] [--pointer /path] [--sha256 HASH] | history DIR --project PROJECT --document UUID [--id ENTRY [--artifact NAME [--pointer /path]]] [--head ID]. Both indexes accept --find TEXT. All views accept --offset N and --limit N.';
const channels = ['note', 'timeline-note', 'lint-status', 'coverage', 'event', 'drc', 'raw-event', 'document', 'document-source', 'pasted-text'];
const fail = message => { throw new Error(message); };
const compact = value => JSON.stringify(value);
const decoded = content => JSON.parse(content.replace(/^\uFEFF/, ''));

// Index rows are projections. Ellipses mark shortened scalar previews, including in scope labels.
function clip(value, limit = 150) {
  if (value === undefined || value === null || typeof value === 'object') return undefined;
  const string = String(value);
  if (string.length <= limit) return string;
  let result = '', count = 0;
  for (const character of string) {
    if (count++ === limit) return result + '…';
    result += character;
  }
  return result;
}

function integer(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max)
    fail('Page argument must be an integer between ' + min + ' and ' + max);
  return Number(value);
}

function atPointer(value, pointer) {
  if (pointer === '') return value;
  if (!pointer.startsWith('/') || /~(?![01])/.test(pointer)) fail('Invalid JSON pointer');
  for (const segment of pointer.slice(1).split('/')) {
    const key = segment.replace(/~1/g, '/').replace(/~0/g, '~');
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)
      || (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key))) fail('JSON pointer not found');
    value = value[key];
  }
  return value;
}

function pageBounds(total, offset, returned, unit) {
  if (offset > total) fail('Offset exceeds the available ' + unit);
  const end = offset + returned;
  return { unit, total, offset, returned, nextOffset: end < total ? end : null, partial: offset > 0 || end < total };
}

// Keep even dense index pages small. A single projected row is already bounded by its short fields.
function indexPage(values, options, project) {
  const offset = integer(options.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integer(options.limit, 8, 1, 20);
  const items = [];
  let bytes = 0;
  for (let i = offset; i < Math.min(offset + limit, values.length); i++) {
    const item = project(values[i]);
    bytes += Buffer.byteLength(compact(item));
    if (items.length && bytes > 4096) break;
    items.push(item);
  }
  return { page: pageBounds(values.length, offset, items.length, 'records'), items };
}

// Slices reconstruct a decoded string or the compact JSON for a selected object/scalar.
// Iterate code points, never splitting a surrogate pair or allocating an array for an entire source.
function detail(value, options) {
  const offset = integer(options.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integer(options.limit, 768, 1, 2048);
  const isString = typeof value === 'string', text = isString ? value : compact(value);
  let total = 0, returned = 0, data = '';
  for (const character of text) {
    if (total >= offset && returned < limit) { data += character; returned++; }
    total++;
  }
  return { representation: isString ? 'text' : 'compact-json', page: pageBounds(total, offset, returned, 'unicode-code-points'), data };
}

function describe(channel, value) {
  const join = (...parts) => clip(parts.map(part => clip(part)).filter(Boolean).join(' | '));
  const ids = list => Array.isArray(list) ? join(...list.slice(0, 3), list.length > 3 ? '…' : '') : undefined;
  switch (channel) {
    case 'note': case 'timeline-note': case 'pasted-text': return join(value?.text ?? value);
    case 'event': return join(value.eventType ?? value.kind, value.primitiveId, value.designator, value.net, value.text ?? value._desc);
    case 'raw-event': return join(value.eventType, ids(value.primitiveIds), value.documentId);
    case 'drc': return join(value.severity, value.isSummary === true ? 'summary' : '', value.message ?? value.rawText, ids(value.targets));
    case 'lint-status': return join(value.status, value.error ?? value.diag?.error);
    case 'document': return join(value.uuid, value.name);
    case 'document-source': return join(value.document?.uuid, value.document?.name, value.initialCapturedAt, value.finalCapturedAt);
    case 'coverage': return join('nativeEvents=' + clip(value.nativeEvents), 'pinResolution=' + clip(value.pinResolution),
      'finalSnapshotComplete=' + clip(value.finalSnapshotComplete), value.warnings?.[0]);
    default: return '';
  }
}

// Some legacy exports store a note only on the timeline. Show its original pointer
// without inventing a plan evidence ID or counting the normal Hybrid mirror twice.
function timelineOnlyNotes(report) {
  if (!Array.isArray(report.timeline)) return [];
  const isNote = item => item?.kind === 'note' || item?.eventType === 'note' || item?.type === 'note';
  const identity = note => compact([note?.seq ?? null, note?.at ?? note?.time ?? null, note?.text ?? note]);
  const represented = new Map();
  const count = note => {
    const key = identity(note);
    represented.set(key, (represented.get(key) ?? 0) + 1);
  };
  if (Array.isArray(report.notes)) report.notes.forEach(count);
  if (Array.isArray(report.events)) report.events.forEach(event => { if (isNote(event)) count(event); });
  const additional = [];
  report.timeline.forEach((item, index) => {
    if (!isNote(item)) return;
    const key = identity(item), copies = represented.get(key) ?? 0;
    if (copies) represented.set(key, copies - 1);
    else additional.push({ pointer: '/timeline/' + index, channel: 'timeline-note' });
  });
  return additional;
}

export async function reportView(input, options) {
  const normalized = await readInput(input);
  const { report, evidence, mode, drcStatus, drcFreshness, warnings } = normalized;
  const sha256 = normalized.provenance.sha256;
  if (options.sha256 !== undefined && options.sha256 !== sha256) fail('Report SHA-256 mismatch');
  const head = { sha256, mode, documentId: clip(report.document?.uuid) ?? null, drcStatus, drcFreshness };
  if (options.id !== undefined || options.pointer !== undefined) {
    if (options.find !== undefined || options.channel !== undefined) fail('Exact lookup cannot be combined with index filters');
    const entry = options.id === undefined ? null : evidence.find(item => item.id === options.id);
    if (options.id !== undefined && !entry) fail('Unknown evidence ID');
    const pointer = (entry?.pointer ?? '') + (options.pointer ?? '');
    const target = atPointer(atPointer(report, entry?.pointer ?? ''), options.pointer ?? '');
    return { ...head, id: entry?.id, pointer: clip(pointer), ...detail(target, options) };
  }
  if (options.channel !== undefined && !channels.includes(options.channel)) fail('Unknown evidence channel');
  const counts = {}, groups = new Map(channels.map(channel => [channel, []]));
  const query = options.find?.toLowerCase();
  for (const item of [...evidence, ...timelineOnlyNotes(report)]) {
    counts[item.channel] = (counts[item.channel] ?? 0) + 1;
    if (options.channel !== undefined && options.channel !== item.channel) continue;
    if (query && !compact(atPointer(report, item.pointer)).toLowerCase().includes(query)) continue;
    groups.get(item.channel).push(item);
  }
  const rows = Array.from(groups.values()).flat();
  const lint = mode === 'lint' ? report : report.lint ?? (Array.isArray(report.lintSnapshots) ? report.lintSnapshots.at(-1) : null);
  return { ...head, view: 'index-previews', status: clip(report.status), sessionId: clip(report.sessionId), warnings,
    checkError: clip(lint?.error ?? lint?.diag?.error), counts,
    ...indexPage(rows, options, item => ({ ...item, preview: describe(item.channel, atPointer(report, item.pointer)) })) };
}

function historyRow(entry) {
  const row = { id: entry.id, type: entry.type, at: clip(entry.recordedAt) };
  if (entry.type === 'report') {
    const request = decoded(entry.artifacts['request.json'].content);
    return { ...row, mode: clip(entry.mode), inputSha256: entry.artifacts['input.txt'].sha256, userRequest: clip(request.userRequest),
      goal: clip(request.goal), clarifications: request.clarifications?.length, supersedes: request.supersedes?.length,
      suppliedGenerationCode: Boolean(entry.artifacts['supplied-generation.js']) };
  }
  const result = entry.artifacts['execution-result.json'];
  const checks = result?.content ? decoded(result.content).checks : undefined;
  return { ...row, roundId: clip(entry.roundId), status: clip(entry.status),
    drcStatus: clip(checks?.drcStatus), readback: clip(checks?.readback), requirements: clip(checks?.requirements), preservation: clip(checks?.preservation) };
}

export async function historyView(dir, options) {
  if (!options.project || !options.document) fail('History requires --project and --document');
  if (options.find !== undefined && options.id !== undefined) fail('History entry selection cannot be combined with search');
  if (options.artifact !== undefined && !options.id) fail('--artifact requires --id');
  if (options.pointer !== undefined && !options.artifact) fail('History --pointer requires --artifact');
  const scope = { projectId: options.project, documentId: options.document };
  const history = await loadHistoryContext(dir, { scope, includeContent: (name, entry) => options.id === undefined
    ? entry.type === 'round' && name === 'execution-result.json' : entry.id === options.id && name === options.artifact });
  if (options.head !== undefined && options.head !== history.headId) fail('History head changed');
  const entries = history.entries.reverse();
  const header = { projectId: clip(history.projectId), documentId: clip(history.documentId), headId: history.headId,
    currentReportEntryId: entries.find(entry => entry.type === 'report')?.id ?? null };
  if (options.id === undefined) {
    const query = options.find?.toLowerCase();
    const matches = query ? entries.filter(entry => [entry.id, entry.roundId, entry.type, entry.mode, entry.status,
      entry.recordedAt, entry.artifacts['request.json']?.content, entry.artifacts['execution-result.json']?.content]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(query))) : entries;
    return { ...header, view: 'newest-first-previews', ...indexPage(matches, options, historyRow) };
  }
  const entry = history.entries.find(e => e.id === options.id);
  if (!entry) fail('Unknown history entry in this scope');
  if (options.artifact === undefined) return { ...header, id: entry.id, view: 'artifact-index',
    ...indexPage(entry.files, options, ({ file, sha256, bytes }) => ({ file, sha256, bytes })) };
  if (!Object.hasOwn(entry.artifacts, options.artifact)) fail('Unknown artifact in selected entry');
  const artifact = entry.artifacts[options.artifact];
  if (artifact.content === undefined) fail('Binary artifact has no text view');
  const value = options.pointer === undefined ? artifact.content : atPointer(decoded(artifact.content), options.pointer);
  return { ...header, id: entry.id, artifact: options.artifact, sha256: artifact.sha256, pointer: clip(options.pointer), ...detail(value, options) };
}

async function main() {
  const [command, source, ...args] = process.argv.slice(2);
  if (!source || !['report', 'history'].includes(command)) fail('Usage: ' + usage);
  const flags = ['offset', 'limit', 'id', 'pointer', 'find', ...(command === 'report' ? ['channel', 'sha256'] : ['project', 'document', 'head', 'artifact'])];
  const { values } = parseArgs({ args, options: Object.fromEntries(flags.map(flag => [flag, { type: 'string' }])) });
  const view = command === 'report' ? await reportView(source, values) : await historyView(source, values);
  console.log(compact(view));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
