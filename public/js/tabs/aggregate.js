// Tab 4: Aggregation pipeline (lecture section 5)
// Documents flow through stages like an assembly line; we show how many
// documents come out of every stage and a sample of them.

import { api, el, esc, highlight, docTable, ms, busy } from '../lib.js';

const PIPELINES = [
  {
    title: 'Average CGPA by city (Listing 2)', collection: 'students',
    explain: 'Listing 2, step 4. Filter active students → group by city → sort by average CGPA.',
    sql: 'SELECT city, AVG(cgpa), COUNT(*) FROM students WHERE active GROUP BY city ORDER BY 2 DESC;',
    stages: [
      '{ $match: { active: true } }',
      '{ $group: {\n    _id: "$city",\n    avgCgpa: { $avg: "$cgpa" },\n    count: { $sum: 1 }\n} }',
      '{ $sort: { avgCgpa: -1 } }',
    ],
  },
  {
    title: 'Top 5 in Cloud Computing', collection: 'students',
    explain: '<code>$unwind</code> turns one student with 4 courses into 4 documents, one per course. Watch the count go <b>up</b> at that stage.',
    sql: "SELECT s.name, e.mid_marks FROM students s JOIN enrollments e ON ... WHERE e.course_code = 'EI-339' ORDER BY e.mid_marks DESC LIMIT 5;",
    stages: [
      '{ $unwind: "$courses" }',
      '{ $match: { "courses.code": "EI-339" } }',
      '{ $sort: { "courses.mid_marks": -1, name: 1 } }',
      '{ $limit: 5 }',
      '{ $project: { _id: 0, roll_no: 1, name: 1, marks: "$courses.mid_marks" } }',
    ],
  },
  {
    title: 'Course report: avg / max / passed', collection: 'students',
    explain: 'Several accumulators in one <code>$group</code>. <code>$cond</code> counts how many scored at least 18 out of 35.',
    stages: [
      '{ $unwind: "$courses" }',
      '{ $group: {\n    _id: "$courses.title",\n    students: { $sum: 1 },\n    avg: { $avg: "$courses.mid_marks" },\n    max: { $max: "$courses.mid_marks" },\n    passed: { $sum: { $cond: [ { $gte: ["$courses.mid_marks", 18] }, 1, 0 ] } }\n} }',
      '{ $project: { students: 1, max: 1, passed: 1, avg: { $round: ["$avg", 1] } } }',
      '{ $sort: { avg: -1 } }',
    ],
  },
  {
    title: 'Unpaid fees by city', collection: 'students',
    explain: 'Sum a <b>Decimal128</b> money field exactly, and collect names into an array with <code>$push</code>.',
    stages: [
      '{ $match: { "fee.paid": false } }',
      '{ $group: {\n    _id: "$city",\n    outstanding: { $sum: "$fee.amount" },\n    students: { $push: "$name" }\n} }',
      '{ $sort: { outstanding: -1 } }',
    ],
  },
  {
    title: 'Letter grade with $switch', collection: 'students',
    explain: '<code>$project</code> / <code>$addFields</code> can compute new fields. Here we derive a grade from CGPA.',
    stages: [
      '{ $project: {\n    _id: 0, name: 1, cgpa: 1,\n    grade: { $switch: {\n      branches: [\n        { case: { $gte: ["$cgpa", 3.7] }, then: "A" },\n        { case: { $gte: ["$cgpa", 3.0] }, then: "B" },\n        { case: { $gte: ["$cgpa", 2.5] }, then: "C" }\n      ],\n      default: "D"\n    } }\n} }',
      '{ $group: { _id: "$grade", count: { $sum: 1 }, names: { $push: "$name" } } }',
      '{ $sort: { _id: 1 } }',
    ],
  },
  {
    title: 'CGPA histogram with $bucket', collection: 'students',
    explain: '<code>$bucket</code> groups numbers into ranges. Good for charts.',
    stages: [
      '{ $bucket: {\n    groupBy: "$cgpa",\n    boundaries: [2.0, 2.5, 3.0, 3.5, 4.01],\n    default: "other",\n    output: { count: { $sum: 1 } }\n} }',
    ],
  },
  {
    title: 'JOIN referenced data with $lookup', collection: 'students_ref',
    explain: 'On the <b>referenced</b> design, <code>$lookup</code> pulls matching enrollments from another collection, like a LEFT JOIN.',
    sql: "SELECT s.name, COUNT(e.id) FROM students_ref s LEFT JOIN enrollments e ON e.student_id = s._id WHERE s.city = 'Lahore' GROUP BY s.name;",
    stages: [
      '{ $match: { city: "Lahore" } }',
      '{ $lookup: {\n    from: "enrollments",\n    localField: "_id",\n    foreignField: "student_id",\n    as: "enrollments"\n} }',
      '{ $project: { _id: 0, name: 1, courses_taken: { $size: "$enrollments" }, avg_marks: { $avg: "$enrollments.mid_marks" } } }',
      '{ $sort: { avg_marks: -1 } }',
    ],
  },
];

const TEMPLATES = {
  $match: '{ $match: { city: "Lahore" } }',
  $group: '{ $group: { _id: "$city", count: { $sum: 1 } } }',
  $project: '{ $project: { _id: 0, name: 1, cgpa: 1 } }',
  $addFields: '{ $addFields: { total_courses: { $size: "$courses" } } }',
  $sort: '{ $sort: { cgpa: -1 } }',
  $limit: '{ $limit: 5 }',
  $skip: '{ $skip: 5 }',
  $unwind: '{ $unwind: "$courses" }',
  $lookup: '{ $lookup: { from: "enrollments", localField: "_id", foreignField: "student_id", as: "enrollments" } }',
  $count: '{ $count: "total" }',
  $bucket: '{ $bucket: { groupBy: "$cgpa", boundaries: [2, 3, 4.01], output: { n: { $sum: 1 } } } }',
};

let root;
let stages = []; // { text, on }
let lastResult = null;

export function init(r) {
  root = r;
  root.append(el(`<div class="intro">
    <div>
      <h2>Aggregation pipeline</h2>
      <p class="lede">An assembly line inside the database: documents go in at the left, pass through each <b>stage</b> in order, and the result comes out at the right. Edit stages, add new ones, switch them off, then <b>Run</b> to see how many documents survive each step.</p>
    </div>
  </div>`));

  const layout = el(`<div class="agg-layout">
    <aside class="card presets"></aside>
    <section class="stack" style="min-width:0">
      <div class="card">
        <div class="lesson"></div>
        <div class="row" style="margin:12px 0 8px">
          <span class="muted small">db.</span><select class="coll"><option>students</option><option>students_ref</option><option>enrollments</option><option>courses</option><option>students_big</option></select><span class="muted small">.aggregate([ … ])</span>
          <span style="flex:1"></span>
          <select class="add"><option value="">+ Add stage…</option>${Object.keys(TEMPLATES).map((k) => `<option>${k}</option>`).join('')}</select>
          <button class="btn primary run">▶ Run pipeline</button>
        </div>
        <div class="stage-list"></div>
      </div>
      <div class="card flow-card"><div class="empty">Run the pipeline to see the flow of documents.</div></div>
    </section>
  </div>`);
  root.append(layout);

  const presets = layout.querySelector('.presets');
  presets.append(el('<h4>Example pipelines</h4>'));
  PIPELINES.forEach((p, i) => {
    const b = el(`<button class="preset" data-i="${i}">${esc(p.title)}<span class="op">${esc(p.stages.map((s) => (s.match(/\$\w+/) || [''])[0]).join(' → '))}</span></button>`);
    b.addEventListener('click', () => load(i));
    presets.append(b);
  });

  layout.querySelector('.add').addEventListener('change', (e) => {
    if (!e.target.value) return;
    stages.push({ text: TEMPLATES[e.target.value], on: true });
    e.target.value = '';
    renderStages();
  });
  const runBtn = layout.querySelector('.run');
  runBtn.addEventListener('click', () => busy(runBtn, run));
  load(0);
}

function load(i) {
  const p = PIPELINES[i];
  root.querySelectorAll('.presets .preset').forEach((b) => b.classList.toggle('active', Number(b.dataset.i) === i));
  root.querySelector('.lesson').innerHTML = `<h3>${esc(p.title)}</h3><div class="muted">${p.explain}</div>${p.sql ? `<details class="sql-eq"><summary>SQL equivalent</summary><pre class="code wrap" style="margin-top:6px">${esc(p.sql)}</pre></details>` : ''}`;
  root.querySelector('.coll').value = p.collection;
  stages = p.stages.map((text) => ({ text, on: true }));
  renderStages();
  run();
}

function renderStages() {
  const list = root.querySelector('.stage-list');
  list.innerHTML = '';
  stages.forEach((s, i) => {
    const name = (s.text.match(/\$\w+/) || ['stage'])[0];
    const card = el(`<div class="stage-card ${s.on ? '' : 'off'}">
      <div class="stage-head">
        <span class="idx">Stage ${i + 1}</span><span class="nm">${esc(name)}</span>
        <label class="small muted"><input type="checkbox" ${s.on ? 'checked' : ''}> on</label>
        <button class="btn sm ghost up" title="Move up">↑</button>
        <button class="btn sm ghost down" title="Move down">↓</button>
        <button class="btn sm ghost del" title="Remove">✕</button>
      </div>
      <textarea spellcheck="false"></textarea>
    </div>`);
    const ta = card.querySelector('textarea');
    ta.value = s.text;
    ta.rows = Math.max(2, s.text.split('\n').length);
    ta.addEventListener('input', () => { s.text = ta.value; card.querySelector('.nm').textContent = (ta.value.match(/\$\w+/) || ['stage'])[0]; });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); root.querySelector('.run').click(); } });
    card.querySelector('input').addEventListener('change', (e) => { s.on = e.target.checked; card.classList.toggle('off', !s.on); });
    card.querySelector('.up').addEventListener('click', () => { if (i > 0) { [stages[i - 1], stages[i]] = [stages[i], stages[i - 1]]; renderStages(); } });
    card.querySelector('.down').addEventListener('click', () => { if (i < stages.length - 1) { [stages[i + 1], stages[i]] = [stages[i], stages[i + 1]]; renderStages(); } });
    card.querySelector('.del').addEventListener('click', () => { stages.splice(i, 1); renderStages(); });
    list.append(card);
  });
}

async function run() {
  const flow = root.querySelector('.flow-card');
  const active = stages.filter((s) => s.on).map((s) => s.text);
  if (!active.length) { flow.innerHTML = '<div class="empty">All stages are switched off.</div>'; return; }
  try {
    lastResult = await api('aggregate/stages', { collection: root.querySelector('.coll').value, stages: active });
    renderFlow(lastResult);
  } catch (err) {
    flow.innerHTML = `<div class="result-error" style="border-radius:8px">${esc(err.message)}</div>`;
  }
}

function renderFlow(d) {
  const flow = root.querySelector('.flow-card');
  const max = Math.max(d.inputCount, ...d.stages.map((s) => s.count || 0), 1);
  const node = (cls, name, count, sub, i) => `<div class="flow-node ${cls}" data-i="${i}">
      <span class="fn-name">${esc(name)}</span>
      <span class="fn-count">${count == null ? '!' : count.toLocaleString()}</span>
      <div class="fn-bar"><div style="width:${count ? Math.max(2, (count / max) * 100) : 0}%"></div></div>
      <span class="fn-sub">${sub}</span></div>`;
  const parts = [node('src', `db.${root.querySelector('.coll').value}`, d.inputCount, 'documents in', -1)];
  d.stages.forEach((s, i) => {
    parts.push('<div class="flow-arrow">→</div>');
    parts.push(node(s.error ? 'err' : '', s.name, s.error ? null : s.count, s.error ? 'error' : `docs out · ${ms(s.ms)}`, i));
  });

  flow.innerHTML = `
    <div class="card-title"><h3>Documents flowing through the pipeline</h3>${d.ms != null ? `<span class="badge">${ms(d.ms)}</span>` : ''}</div>
    <div class="pipeline-flow">${parts.join('')}</div>
    <div class="stage-detail"></div>
    <details style="margin-top:12px"><summary>Full command (copy into mongosh)</summary><pre class="code" style="margin-top:6px">${highlight(d.command)}</pre></details>
    <div class="row" style="margin:14px 0 6px"><h3 style="flex:1">Final output</h3><span class="view-toggle"><button class="on">Shell</button><button>Table</button></span></div>
    <div class="final"></div>`;

  const detail = flow.querySelector('.stage-detail');
  const showStage = (i) => {
    flow.querySelectorAll('.flow-node').forEach((n) => n.classList.toggle('on', Number(n.dataset.i) === i));
    if (i < 0) { detail.innerHTML = `<p class="muted small">The pipeline starts with all ${d.inputCount} documents in the collection. Click a stage to see what comes out of it.</p>`; return; }
    const s = d.stages[i];
    detail.innerHTML = s.error
      ? `<div class="result-error" style="border-radius:8px">Stage ${i + 1} ${esc(s.name)}: ${esc(s.error)}</div>`
      : `<p class="small" style="margin:6px 0"><b>After stage ${i + 1}</b> <code>${esc(s.text)}</code>: ${s.count} document${s.count === 1 ? '' : 's'}. First 3:</p><pre class="code" style="max-height:300px">${highlight(s.sample)}</pre>`;
  };
  flow.querySelectorAll('.flow-node').forEach((n) => n.addEventListener('click', () => showStage(Number(n.dataset.i))));
  const errIdx = d.stages.findIndex((s) => s.error);
  showStage(errIdx >= 0 ? errIdx : d.stages.length - 1);

  const final = flow.querySelector('.final');
  const views = flow.querySelectorAll('.view-toggle button');
  const show = (which) => {
    views.forEach((b) => b.classList.toggle('on', b.textContent === which));
    final.innerHTML = '';
    if (!d.output) { final.innerHTML = '<div class="empty">No output (a stage failed).</div>'; return; }
    if (which === 'Table') final.append(docTable(d.data));
    else final.innerHTML = `<pre class="code" style="max-height:420px">${highlight(d.output)}</pre>`;
  };
  views.forEach((b) => b.addEventListener('click', () => show(b.textContent)));
  show('Shell');
}
