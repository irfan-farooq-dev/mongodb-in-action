// Turns explain("executionStats") output into a picture:
//   the plan as a chain of stages (COLLSCAN is red, IXSCAN is green)
//   and bars comparing keys examined / documents examined / documents returned.

import { el, esc } from './lib.js';

function planStages(plan) {
  // MongoDB 7+/8 may wrap the plan in { queryPlan: {...}, slotBasedPlan: {...} }
  let p = plan && (plan.queryPlan || plan);
  const out = [];
  while (p) {
    out.push(p);
    p = p.inputStage || (p.inputStages && p.inputStages[0]) || null;
  }
  return out;
}

const num = (v) => (v && typeof v === 'object' && '$numberLong' in v ? Number(v.$numberLong) : Number(v ?? 0));

export function explainView(ex) {
  const qp = ex.queryPlanner || (ex.stages && ex.stages[0]?.$cursor?.queryPlanner) || {};
  const stats = ex.executionStats || (ex.stages && ex.stages[0]?.$cursor?.executionStats) || null;
  const stages = planStages(qp.winningPlan);
  const names = stages.map((s) => s.stage);
  const usesIndex = names.some((n) => /IXSCAN|IDHACK/.test(n));
  const collscan = names.includes('COLLSCAN');

  const chain = stages.map((s) => {
    let sub = '';
    if (s.indexName) sub = `index: ${s.indexName}`;
    else if (s.stage === 'COLLSCAN') sub = 'reads every document';
    else if (s.stage === 'FETCH') sub = 'loads full documents';
    else if (s.stage === 'PROJECTION_COVERED') sub = 'answered from the index';
    else if (s.stage === 'SORT') sub = 'in-memory sort';
    return `<span class="plan-stage ${esc(s.stage)}">${esc(s.stage)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
  }).reverse().join('<span class="muted">→</span>');

  const docsEx = stats ? num(stats.totalDocsExamined) : 0;
  const returned = stats ? num(stats.nReturned) : 0;
  const wasteful = usesIndex && docsEx > 1000 && docsEx > returned * 3;

  let verdict;
  if (wasteful) verdict = `<div class="callout warn"><b>Index used, but poorly</b>: MongoDB examined ${docsEx.toLocaleString()} documents to return ${returned.toLocaleString()}. The index does not match the filter well (it may only be helping with the sort). A compound index on the filter fields would fix this.</div>`;
  else if (collscan) verdict = '<div class="callout danger"><b>COLLSCAN</b>: no usable index, so MongoDB had to read <b>every document</b> in the collection. Create an index on the filtered field.</div>';
  else if (names.includes('PROJECTION_COVERED')) verdict = '<div class="callout"><b>Covered query</b>: everything needed was inside the index, so MongoDB did not load any documents (docs examined = 0).</div>';
  else if (usesIndex) verdict = '<div class="callout"><b>IXSCAN</b>: MongoDB walked an index and only touched the matching documents.</div>';
  else verdict = '<div class="callout info">See the plan stages above.</div>';

  let bars = '';
  if (stats) {
    const keys = num(stats.totalKeysExamined);
    const docs = num(stats.totalDocsExamined);
    const ret = num(stats.nReturned);
    const max = Math.max(keys, docs, ret, 1);
    const row = (label, v, cls) => `<span>${label}</span><div class="bar ${cls}"><div style="width:${(v / max) * 100}%"></div></div><span class="num">${v.toLocaleString()}</span>`;
    bars = `<div class="ex-bars">
      ${row('Index keys examined', keys, '')}
      ${row('Documents examined', docs, 'docs')}
      ${row('Documents returned', ret, 'ret')}
      <span>Execution time</span><span></span><span class="num">${num(stats.executionTimeMillis)} ms</span>
    </div>
    <div class="muted small">Ideal query: documents examined ≈ documents returned. A big gap means wasted work.</div>`;
  } else {
    bars = '<div class="muted small">Run with <code>.explain("executionStats")</code> to see how many keys and documents were examined.</div>';
  }

  return el(`<div class="explain-vis">
    <div class="plan-chain">${chain || '<span class="muted">No plan found</span>'}</div>
    ${verdict}
    ${bars}
  </div>`);
}
