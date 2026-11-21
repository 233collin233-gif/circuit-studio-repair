import assert from 'node:assert/strict';
import { sheetView } from './sheet-view.mjs';

const page = 'sheet-A', project = 'trial-A', options = { document: page, project };
function row(type, id, data) { return JSON.stringify({ type, id }) + '||' + JSON.stringify(data) + '|'; }
const source = [row('DOCHEAD', undefined, { docType: 'SCH_PAGE', uuid: page }),
  row('COMPONENT', 'part-42', {}), row('ATTR', 'ref-42', { parentId: 'part-42', key: 'Designator', value: 'R1' }),
  row('ATTR', 'val-42', { parentId: 'part-42', key: 'Value', value: '10kΩ' }),
  ...Array.from({ length: 8 }, (_, i) => [row('WIRE', 'w'+i, {}), row('ATTR', 'a'+i, { parentId:'w'+i, key:'NET',value:'A' }),
    row('LINE', 'l'+i, { lineGroup:'w'+i })]).flat()].join('\n');
const bytes = Buffer.from(JSON.stringify({projectId: project, document: {uuid: page, parentProjectUuid: project}, source}));
const one = sheetView(bytes, {...options, ref:'R1'}); assert.equal(one.matchCount,1);
assert.deepEqual(one.matches[0].attributes[1], {key:'Value',value:'10kΩ'});
assert.equal(sheetView(bytes, {...options,ref:'R10'}).matchCount,0);
assert.equal(sheetView(bytes, {...options,id:'val-42'}).matches[0].parentId,'part-42');
const nets = sheetView(bytes,{...options,net:'A'}); assert.equal(nets.matchCount,8);
assert.equal(nets.nextOffset,6); assert.equal(nets.matches[0].segmentCount,1);
assert.equal(sheetView(bytes,{...options,net:'A',offset:6}).matches.length,2);
assert.throws(()=>sheetView(bytes,{...options,ref:'R1',project:'trial-B'}),/project and sheet/);
assert.throws(()=>sheetView(bytes,{...options,ref:'R1',document:'another-sheet'}),/project and sheet/);
assert.throws(()=>sheetView(Buffer.from(JSON.stringify({document:{uuid:page},source})),{...options,ref:'R1'}),/identify/);
assert.throws(()=>sheetView(Buffer.from(JSON.stringify({projectId:project,document:{uuid:page},source:source.replace('"uuid":"sheet-A"','"uuid":"sheet-B"')})),{...options,ref:'R1'}),/source does not belong/);
assert.throws(()=>sheetView(bytes,{...options,net:'A',offset:9}),/Offset/);
console.log('Passed scoped component, net and primitive views, pagination, missing matches and mismatched identities.');
