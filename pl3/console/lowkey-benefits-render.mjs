import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {renderToStaticMarkup}=require('react-dom/server');
const React=require('react');
const js=await build({entryPoints:[new URL('./benefits.jsx',import.meta.url).pathname],bundle:true,platform:'node',format:'cjs',external:['react'],write:false});
const mod={exports:{}};
new Function('require','module','exports',js.outputFiles[0].text)(require,mod,mod.exports);
const {BenefitsDesk}=mod.exports;
function render(id){
 const group={id,title:'QA'};
 const p={id:'fake',group_id:id,title:'QA benefit',batches:id.startsWith('PLAVE-LOWKEY')?[{id:'fake-batch',official_order:'QA-ONLY',merchandise_krw:100000,eligible_krw:99999}]:[],entries:[],preferences:{},cards:[],audit:[],tickets:null};
 return renderToStaticMarkup(React.createElement(BenefitsDesk,{groupFilter:id,s:{groups:[group],orders:[],config:{benefit_campaigns:[p]}},run:()=>{throw Error('Render must not write');}}));
}
const lowkey=render('PLAVE-LOWKEY-WVS-261130');
assert.match(lowkey,/官方訂單編號/);
assert.match(lowkey,/符合特典的折扣後商品金額/);
assert.match(lowkey,/預計 1 張/);
assert.match(lowkey,/CJ 韓國運費 免運/);
assert.match(lowkey,/尚未抽籤/);
assert.doesNotMatch(lowkey,/整套優先|此批帽T件數/);
const other=render('other-group');
assert.match(other,/優先配一整套/);
assert.doesNotMatch(other,/商品實付小計/);
console.log('Lowkey admin render: receipt entry fields, verified summary, and legacy isolation');
