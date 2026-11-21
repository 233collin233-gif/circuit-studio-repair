import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const columns = new Set(['Designator', 'Name', 'Value', 'Supplier Part', 'Manufacturer Part', 'NET']);
const pageSize = 6;

function preview(value) {
  if (typeof value === 'string' && [...value].length > 160) {
    return { preview: [...value].slice(0, 160).join(''), truncated: true };
  }
  if (value !== null && typeof value === 'object') return { omitted: true };
  return value;
}

// Inspect snapshots carry the native text inside /source. Its IDs identify records within this sheet only.
export function sheetView(bytes, { project, document, ref, net, id, offset = 0 }) {
  if (!project || !document || [ref, net, id].filter(Boolean).length !== 1 ||
      !Number.isSafeInteger(offset) || offset < 0) throw new Error('Supply the trial project, document and one exact ref, net or id.');
  const snapshot = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  const projects = [snapshot.projectId, snapshot.document?.parentProjectUuid].filter(Boolean);
  if (!projects.length || !projects.every(p => p === project) || snapshot.document?.uuid !== document)
    throw new Error('Snapshot does not identify the requested project and sheet. Inspect the bound window again.');
  if (typeof snapshot.source !== 'string' || !snapshot.source.trim()) throw new Error('No native source in this snapshot.');
  const records = new Map();
  const attrs = new Map();
  const lineCounts = new Map();
  let head;
  for (const line of snapshot.source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const divider = line.indexOf('||');
    if (divider < 1) throw new Error('Unsupported native source format. Inspect the required objects with the installed SDK.');
    const header = JSON.parse(line.slice(0, divider)), data = JSON.parse(line.slice(divider + 2).trim().replace(/\|$/, ''));
    if (header.type === 'DOCHEAD') {
      if (head) throw new Error('Multiple document headers.');
      head = data;
    }
    if (header.id) {
      if (records.has(header.id)) throw new Error('Duplicate record ID in snapshot.');
      records.set(header.id, { type: header.type, id: header.id, data });
    }
    if (header.type === 'ATTR' && data.parentId) {
      if (!attrs.has(data.parentId)) attrs.set(data.parentId, []);
      attrs.get(data.parentId).push({ key: data.key, value: data.value });
    }
    if (header.type === 'LINE' && data.lineGroup)
      lineCounts.set(data.lineGroup, (lineCounts.get(data.lineGroup) || 0) + 1);
  }
  if (head?.uuid !== document || head.docType !== 'SCH_PAGE') throw new Error('Native source does not belong to that schematic page.');
  const matches = [];
  for (const record of records.values()) {
    const owned = attrs.get(record.id) || [];
    const match = id ? record.id === id : ref
      ? record.type === 'COMPONENT' && owned.some(a => a.key === 'Designator' && a.value === ref)
      : record.type === 'WIRE' && owned.some(a => a.key === 'NET' && a.value === net);
    if (!match) continue;
    const row = { id: record.id, type: record.type };
    if (record.type === 'COMPONENT' || record.type === 'WIRE') {
      row.attributes = owned.filter(a => columns.has(a.key)).slice(0, 10).map(a => ({ key: a.key, value: preview(a.value) }));
      row.attributeCount = owned.length;
      if (record.type === 'WIRE') row.segmentCount = lineCounts.get(record.id) || 0;
    } else if (record.type === 'ATTR') {
      Object.assign(row, { parentId: record.data.parentId, key: preview(record.data.key), value: preview(record.data.value) });
    } else if (record.type === 'LINE') {
      row.lineGroup = record.data.lineGroup;
    }
    matches.push(row);
  }
  if (offset > matches.length) throw new Error('Offset exceeds the number of matched records.');
  return { project, document, snapshotSha256: createHash('sha256').update(bytes).digest('hex'),
    query: id ? { id } : ref ? { ref } : { net }, matchCount: matches.length, offset,
    matches: matches.slice(offset, offset + pageSize),
    nextOffset: offset + pageSize < matches.length ? offset + pageSize : null,
    scope: 'Selected native source fields from a saved snapshot. Verify pin membership with the native netlist.' };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [file, ...args] = process.argv.slice(2), options = {};
    if (!file || args.length % 2) throw new Error('Usage: sheet-view.mjs INSPECT.json --project ID --document ID (--ref R1 | --net NAME | --id ID) [--offset N]');
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i].slice(2), value = args[i + 1];
      if (!args[i].startsWith('--') || !['project', 'document', 'ref', 'net', 'id', 'offset'].includes(key) ||
          Object.hasOwn(options, key) || !value || (key === 'offset' && !/^\d+$/.test(value))) throw new Error('Invalid option ' + args[i]);
      options[key] = key === 'offset' ? Number(value) : value;
    }
    console.log(JSON.stringify(sheetView(await fs.readFile(file), options)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
