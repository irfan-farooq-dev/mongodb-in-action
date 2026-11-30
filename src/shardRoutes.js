// REST API for the Sharding tab
const express = require('express');
const sharding = require('./sharding');
const { parseValue, ShellError } = require('./shell');

const router = express.Router();
const h = (fn) => (req, res) => fn(req, res).catch((err) => {
  res.status(err instanceof ShellError ? 400 : 500).json({ error: err.message });
});

router.get('/state', h(async (_req, res) => res.json(sharding.state())));
router.post('/reset', h(async (req, res) => res.json(await sharding.reset(req.body || {}))));
router.post('/insert', h(async (req, res) => res.json(await sharding.insert(req.body || {}))));
router.post('/balance', h(async (_req, res) => res.json(await sharding.runBalancer())));
router.post('/balancer', h(async (req, res) => res.json(await sharding.setBalancer(req.body && req.body.on))));
router.post('/query', h(async (req, res) => {
  const filter = parseValue(String(req.body.filter || '{}'));
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new ShellError('The filter must be an object, e.g. { roll_no: "BITF23M014" }');
  res.json({ result: await sharding.query(filter), state: sharding.state() });
}));

module.exports = router;
