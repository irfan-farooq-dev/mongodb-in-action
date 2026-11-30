import { api, toast, busy, closeDrawer, dataChanged } from './lib.js';
import * as model from './tabs/model.js';
import * as crud from './tabs/crud.js';
import * as embed from './tabs/embed.js';
import * as aggregate from './tabs/aggregate.js';
import * as indexes from './tabs/indexes.js';
import * as replica from './tabs/replica.js';
import * as sharding from './tabs/sharding.js';

// Each tab maps to a section of the lecture notes.
const TABS = [
  { id: 'model', label: 'Document Model', mod: model },
  { id: 'crud', label: 'CRUD', mod: crud },
  { id: 'embed', label: 'Embedding vs Referencing', mod: embed },
  { id: 'aggregate', label: 'Aggregation Pipeline', mod: aggregate },
  { id: 'indexes', label: 'Indexes & explain()', mod: indexes },
  { id: 'replica', label: 'Replica Set & Failover', mod: replica },
  { id: 'sharding', label: 'Sharding', mod: sharding },
];

const nav = document.getElementById('tabs');
const main = document.getElementById('main');
const panels = {};

TABS.forEach((t, i) => {
  const b = document.createElement('button');
  b.innerHTML = `<span class="n">${i + 1}</span>${t.label}`;
  b.dataset.id = t.id;
  b.addEventListener('click', () => { location.hash = t.id; });
  nav.append(b);
});

function activate(id) {
  const tab = TABS.find((t) => t.id === id) || TABS[0];
  nav.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.id === tab.id));
  for (const p of Object.values(panels)) p.classList.remove('active');
  if (!panels[tab.id]) {
    const p = document.createElement('section');
    p.className = 'tab-panel';
    main.append(p);
    panels[tab.id] = p;
    tab.mod.init(p);
  }
  panels[tab.id].classList.add('active');
  tab.mod.onShow?.();
}

window.addEventListener('hashchange', () => activate(location.hash.slice(1)));

// ----- status + reset -----
const statusEl = document.getElementById('status');
async function refreshStatus() {
  try {
    const s = await api('status');
    statusEl.className = 'status-pill ok';
    statusEl.querySelector('.txt').textContent = `MongoDB ${s.version} · ${s.mode === 'memory' ? 'in-memory server' : 'your server'} · db: ${s.dbName}`;
    statusEl.title = s.uri || '';
  } catch (err) {
    statusEl.className = 'status-pill err';
    statusEl.querySelector('.txt').textContent = 'Server not reachable. Is "npm start" running?';
  }
}

document.getElementById('resetBtn').addEventListener('click', async (e) => {
  if (!confirm('Drop all collections and reload the original class data?')) return;
  await busy(e.currentTarget, async () => {
    try {
      await api('reset', {});
      toast('Data reset to the original 37 students');
      dataChanged({ source: 'reset' });
    } catch (err) { toast(err.message, 'err'); }
  });
});

document.getElementById('drawerClose').addEventListener('click', closeDrawer);
document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

refreshStatus();
activate(location.hash.slice(1) || 'model');
