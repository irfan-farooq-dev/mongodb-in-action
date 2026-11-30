// REST API for the Replica Set tab
const express = require('express');
const rs = require('./replset');

const router = express.Router();
const h = (fn) => (req, res) => fn(req, res).catch((err) => res.status(err.status || 500).json({ error: err.message }));
const idx = (req) => Number(req.params.i);

router.get('/status', h(async (_req, res) => res.json(await rs.status())));
router.post('/start', h(async (_req, res) => { await rs.start(); res.json(await rs.status()); }));
router.post('/stop', h(async (_req, res) => { await rs.stopAll(); res.json(await rs.status()); }));

const actions = { crash: rs.crash, shutdown: rs.shutdown, start: rs.restart, pause: rs.pause, resume: rs.resume };
router.post('/node/:i/:action', h(async (req, res) => {
  const fn = actions[req.params.action];
  if (!fn) return res.status(404).json({ error: 'Unknown action' });
  await fn(idx(req));
  res.json(await rs.status());
}));
router.post('/stepdown', h(async (_req, res) => { await rs.stepDown(); res.json(await rs.status()); }));

router.post('/write', h(async (req, res) => res.json({ result: await rs.write(req.body || {}) })));
router.post('/read', h(async (req, res) => res.json({ result: await rs.read(req.body || {}) })));

module.exports = router;
