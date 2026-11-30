# MongoDB in Action

An interactive, visual MongoDB playground for **Cloud Computing, Lecture 23: MongoDB & Distributed Document Databases** (BSIT F23, PUCIT Old Campus).

Every button on the page runs a **real query on a real MongoDB server**. You see the exact `mongosh` command, the result and the documents changing in the collection.

## Quick start

You only need **Node.js 18 or newer** and Git. You do **not** need to install MongoDB.

```bash
git clone <this-repo-url>
cd mongodb-in-action
npm install
npm start
```

Then open **http://localhost:3000**.

`npm install` downloads a MongoDB server binary (about 75 MB) the first time. `npm start` runs it **in memory**, loads the class data and starts the web page. Stop it with `Ctrl + C`. All changes are lost when you stop it; use **↺ Reset data** on the page to start fresh at any time.

## What's inside

| Tab | Lecture section | What you can do |
|---|---|---|
| 1 · Document Model | §2–3 | One student as a single document vs 5 SQL tables + JOINs · JSON vs Extended JSON · hover over the **real BSON bytes** · anatomy of an ObjectId · SQL → MongoDB terms |
| 2 · CRUD | §5 | 28 ready-made commands (insert, find, operators, arrays, `$elemMatch`, `$set` / `$inc` / `$push` / `arrayFilters`, upsert, delete) and **flexible schema** demos, each with its SQL equivalent. Edit and run anything. Inserted / updated / deleted rows are highlighted. |
| 3 · Embedding vs Referencing | §4 | Read a profile 3 ways (embedded, 3 queries, `$lookup`) and compare round trips · rename a course to see the cost of duplication · grow an IoT document until MongoDB hits the **16 MB limit**, then fix it with referencing |
| 4 · Aggregation Pipeline | §5 | Build pipelines stage by stage (`$match`, `$group`, `$unwind`, `$project`, `$sort`, `$lookup`, `$bucket`…) and see how many documents come out of each stage |
| 5 · Indexes & explain() | extra | 100,000 generated students · COLLSCAN vs IXSCAN · compound indexes (ESR rule) · covered queries · visual `explain()` |
| 6 · Replica Set & Failover | §6, §8 | A **real 3-node replica set**: crash the primary and watch the election (~11 s), step down, restart nodes, pause replication to get **stale reads**, compare `w: 1` / `w: "majority"` / `w: 3` write concerns and every read preference, live oplog and event timeline |

| 7 · Sharding | §7 | Pick a shard key (ranged, hashed, timestamp, low-cardinality), insert new admissions through **mongos** and watch chunks split, the balancer migrate them and **write hotspots** appear. Route queries and see **targeted vs scatter-gather** on a live diagram. Routing table (`config.chunks`) and event log. |

### Sharding experiments (tab 7)

1. **The hotspot:** shard on `{ roll_no: 1 }` and add new admissions: every batch lands on one shard (🔥), even after the balancer evens out the stored data.
2. **Hashing fixes it:** `{ roll_no: "hashed" }` spreads each batch over all shards.
3. **The lecture's timestamp example:** `{ enrolled_at: 1 }` vs `{ enrolled_at: "hashed" }`.
4. **Low cardinality:** `{ city: 1 }` creates **jumbo chunks** that cannot be split or moved.
5. **Targeted vs scatter-gather:** compare "find one roll number", "all students from Lahore" and a roll-number range under each key.
6. **The balancer:** switch it off, add 50 admissions, then run it and read the migrations.

**What is simulated here:** a sharded cluster needs the `mongos` router binary, which is not part of the test MongoDB download. So the router, the config servers and the balancer logic run inside this app. The rest is real: each shard is its own MongoDB database (`sim_shard_0`, `sim_shard_1`, …), documents are really inserted into and moved between them, hashed keys use MongoDB's own `$toHashedIndexKey`, and every query really runs only on the shards shown. To keep things visible, a chunk splits after a few documents instead of 128 MB, and the balancer compares chunk counts.

### Replica set experiments (tab 6)

Press **Start replica set** first (takes ~10–15 s, uses ~300 MB RAM). Then try:

1. **Automatic failover:** 💥 Crash the PRIMARY. Nothing happens for ~10 s (heartbeats every 2 s, election timeout 10 s), then a secondary is elected. ▶ Start the old node: it rejoins as SECONDARY.
2. **Planned maintenance:** ⤵ Step down the primary: the handover takes well under a second.
3. **Stale reads:** ⏸ Pause replication on a secondary, write a few records with `w: 1`, read from that node directly: the result is marked **STALE**.
4. **Write concern:** time 50 writes with `w: 1` vs `w: "majority"`. With a paused secondary, `w: 3` times out while `w: "majority"` still succeeds.
5. **Losing the majority (CAP):** stop two nodes. The last one cannot win an election, so the cluster refuses all writes (MongoDB is CP).

## The sample data

Database `university`:

| Collection | Contents |
|---|---|
| `students` | 37 students from the class list, with **embedded** `address` and `courses[]` |
| `students_ref`, `enrollments`, `courses` | The same data **normalized** with references (for the embedding vs referencing tab) |
| `students_big` | Created by the Indexes tab (50k–200k generated students) |
| `devices`, `sensor_logs` | Created by the 16 MB demo |

Names and roll numbers come from the class attendance sheet. CGPA, cities, marks and fees are **made up** (generated with a fixed random seed, so everyone sees the same values). Four add/drop roll numbers (`BSEF22M001`–`004`) are placeholders.

## The query console

The editors understand normal `mongosh` syntax:

```js
db.students.find({ city: "Lahore", cgpa: { $gte: 3.5 } }, { name: 1, cgpa: 1, _id: 0 }).sort({ cgpa: -1 })
db.students.updateOne({ roll_no: "BITF23M014" }, { $inc: { "courses.0.mid_marks": 2 } })
db.students.aggregate([ { $group: { _id: "$city", n: { $sum: 1 } } } ])
```

`ObjectId("…")`, `ISODate("…")`, `NumberDecimal("…")` and `/regex/i` all work. Separate several commands with `;`. Press **Ctrl/⌘ + Enter** to run.

## Using your own MongoDB (optional)

To use a local MongoDB install or a free MongoDB Atlas cluster instead of the in-memory server, set `MONGODB_URI`. The data is then saved between runs and you can also open it in `mongosh` or MongoDB Compass.

macOS / Linux:

```bash
MONGODB_URI="mongodb://127.0.0.1:27017" npm start
```

Windows (PowerShell):

```powershell
$env:MONGODB_URI="mongodb://127.0.0.1:27017"; npm start
```

Load just the sample data (without starting the page): `npm run seed` with `MONGODB_URI` set.

## Troubleshooting

- **`npm install` is slow or fails while downloading MongoDB**: it needs internet access the first time. Try again on a better connection, or use `MONGODB_URI` with your own MongoDB.
- **Port 3000 is already in use**: run `PORT=3001 npm start` (PowerShell: `$env:PORT=3001; npm start`).
- **Something looks broken after experimenting**: click **↺ Reset data**. For the replica set tab use **■ Stop replica set** and start it again.
- **The replica set tab is slow on an old laptop**: it runs 3 extra MongoDB processes. Stop it with **■ Stop replica set** when you are done; `Ctrl + C` also stops everything.

## Project structure

```
server.js            Express server, starts MongoDB and loads the data
src/db.js            Connects to MONGODB_URI or starts the in-memory server
src/seed.js          Builds the class dataset (embedded + referenced versions)
src/shell.js         Mini mongosh: parses commands, runs them, formats results
src/bsonInspect.js   Labels every byte of a BSON document
src/routes.js        REST API used by the page
src/replset.js       Starts and controls the 3-node replica set (tab 6)
src/rsRoutes.js      REST API for the replica set tab
src/sharding.js      Sharding simulator: chunks, splits, balancer, query routing (tab 7)
src/shardRoutes.js   REST API for the sharding tab
public/              The web page (plain HTML, CSS, JavaScript; no build step)
data/students.json   Class list (roll number + name)
```
