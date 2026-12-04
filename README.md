# MongoDB in Action

An interactive, visual MongoDB playground for **Cloud Computing, Lecture 23: MongoDB & Distributed Document Databases** (BSIT F23, PUCIT Old Campus).

Every button runs a **real query on a real MongoDB server** on your own laptop. You see the exact `mongosh` command, the result, and the documents changing in the collection. You can crash nodes of a real replica set and watch MongoDB elect a new primary.

![Sharding: a write hotspot caused by a ranged shard key](docs/screenshots/12-sharding-hotspot.png)

**Contents:** [Quick start](#quick-start) · [What's inside](#whats-inside) · [Lab exercises](#lab-exercises) · [Sample data](#the-sample-data) · [Query console](#the-query-console) · [Own MongoDB](#using-your-own-mongodb-optional) · [Troubleshooting](#troubleshooting)

---

## Quick start

You need **Node.js 18 or newer** and **Git**. You do **not** need to install MongoDB.

```bash
git clone https://github.com/irfan-farooq-dev/mongodb-in-action.git
cd mongodb-in-action
npm install
npm start
```

Open **http://localhost:3000**. Stop with `Ctrl + C`.

- `npm install` downloads a real MongoDB server binary (~75 MB) the first time, so it needs internet once.
- `npm start` runs MongoDB **in memory** and loads the class data. All changes are lost when you stop it, and **↺ Reset data** restores the original data at any time.
- Use **◐ System / ☀ Light / ☾ Dark** in the header to pick a theme (remembered in your browser).

<details>
<summary><b>First time? Installing Node.js and Git</b></summary>

- **Windows:** install the LTS version from [nodejs.org](https://nodejs.org) and Git from [git-scm.com](https://git-scm.com/download/win). Use the default options, then open a new **PowerShell** or **Git Bash** window.
- **macOS:** install the LTS version from [nodejs.org](https://nodejs.org). Git comes with the Xcode command line tools: run `xcode-select --install` once (or `brew install node git` if you use Homebrew).
- **Linux:** `sudo apt install nodejs npm git` (Ubuntu/Debian), or use [nvm](https://github.com/nvm-sh/nvm) for a recent Node.js.

Check with `node -v` (should print v18 or higher) and `git --version`.

</details>

---

## What's inside

| Tab | Lecture | What you can do |
|---|---|---|
| 1 · Document Model | §2–3 | One student as a single document vs 5 SQL tables + JOINs · JSON vs Extended JSON · hover over the **real BSON bytes** · anatomy of an ObjectId · SQL → MongoDB terms |
| 2 · CRUD | §2, §5 | 28 ready-made commands (insert, find, operators, arrays, `$elemMatch`, `$set` / `$inc` / `$push` / `arrayFilters`, upsert, delete) and **flexible schema** demos, each with its SQL equivalent. Edit and run anything; changed rows are highlighted. |
| 3 · Embedding vs Referencing | §4 | Read a profile 3 ways and compare round trips · rename a course to see the cost of duplication · grow a document until MongoDB hits the **16 MB limit**, then fix it |
| 4 · Aggregation Pipeline | §5 | Build pipelines stage by stage and see how many documents come out of each stage |
| 5 · Indexes & explain() | extra | 100,000 generated students · COLLSCAN vs IXSCAN · compound indexes (ESR rule) · covered queries · visual `explain()` |
| 6 · Replica Set & Failover | §6, §8 | A **real 3-node replica set**: crash the primary and watch the election, pause replication to get **stale reads**, compare write concerns and read preferences, live oplog |
| 7 · Sharding | §7 | Choose a shard key, insert through **mongos**, watch chunks split and migrate, see **write hotspots** and **targeted vs scatter-gather** queries |

### 1 · Document model

The same student as 5 normalized SQL tables (4 JOINs) vs one MongoDB document (1 read):

![SQL tables vs one document](docs/screenshots/01-document-vs-sql.png)

Hover over the real BSON bytes of the document. Every value carries a type byte and its field name, and strings and sub-documents carry a length:

![BSON byte viewer](docs/screenshots/02-bson-bytes.png)

### 2 · CRUD

Pick a command, read what it does and its SQL equivalent, edit it, run it:

![CRUD console](docs/screenshots/03-crud-console.png)

The collection below updates live. Updated rows are amber, and **—** means the field does not exist in that document (flexible schema):

![Collection with highlighted rows](docs/screenshots/04-crud-collection-highlights.png)

### 3 · Embedding vs referencing

Reading a full profile: 1 query (embedded) vs 3 round trips vs `$lookup`:

![Embedding vs referencing](docs/screenshots/05-embed-vs-reference.png)

An unbounded array of sensor readings grows until MongoDB **refuses the write** at 16 MB:

![16 MB document limit](docs/screenshots/06-16mb-limit.png)

### 4 · Aggregation pipeline

Documents flow through the stages like an assembly line. `$unwind` turns 32 students into 129 course enrolments:

![Aggregation pipeline](docs/screenshots/07-aggregation-pipeline.png)

### 5 · Indexes & explain()

Without an index MongoDB examines all 100,000 documents to return 1:

![COLLSCAN](docs/screenshots/08-explain-collscan.png)

### 6 · Replica set & failover

The primary was crashed (`kill -9`). The secondaries wait for missed heartbeats (every 2 s) and hold an election after 10 s:

![Failover in progress](docs/screenshots/09-replica-failover.png)

![Election timeline](docs/screenshots/10-replica-election-timeline.png)

Replication on one secondary is paused, so a read from it returns **stale** data (eventual consistency):

![Stale read](docs/screenshots/11-replica-stale-read.png)

**Experiments** (press **Start replica set** first: ~10–15 s, ~300 MB RAM):

1. **Automatic failover:** 💥 Crash the PRIMARY. About 11 s later a secondary is elected. ▶ Start the old node: it rejoins as SECONDARY and catches up from the oplog.
2. **Planned maintenance:** ⤵ Step down the primary: the handover takes well under a second.
3. **Stale reads:** ⏸ Pause replication on a secondary, write with `w: 1`, read from that node directly.
4. **Write concern:** time 50 writes with `w: 1` vs `w: "majority"`. With a paused secondary, `w: 3` times out but `w: "majority"` succeeds.
5. **Losing the majority (CAP):** stop two nodes. The last one cannot win an election, so writes are refused: MongoDB is **CP**.

### 7 · Sharding

With a ranged `{ roll_no: 1 }` key every new admission lands on one shard (see the image at the top). With `{ roll_no: "hashed" }` the writes spread out:

![Hashed shard key](docs/screenshots/13-sharding-hashed.png)

mongos sends a query with the shard key to one shard (**targeted**), and a query without it to every shard (**scatter-gather**):

![Query routing](docs/screenshots/14-sharding-query-routing.png)

**Experiments:** the hotspot with `{ roll_no: 1 }` · hashing fixes it · the lecture's timestamp example `{ enrolled_at: 1 }` · **jumbo chunks** with the low-cardinality key `{ city: 1 }` · targeted vs scatter-gather under each key · the balancer on and off.

> **What is simulated:** a sharded cluster needs the `mongos` router binary, which is not part of the test MongoDB download. So the router, the config servers and the balancer logic run inside this app. The rest is real: each shard is its own MongoDB database (`sim_shard_0`, `sim_shard_1`, …), documents are really inserted into and moved between them, hashed keys use MongoDB's own `$toHashedIndexKey`, and every query really runs only on the shards shown. To keep things visible, a chunk splits after a few documents instead of 128 MB, and the balancer compares chunk counts.

---

## Lab exercises

[**EXERCISES.md**](EXERCISES.md) has 50 questions in 7 parts, one per tab: hands-on tasks ("insert yourself as a student", "crash the primary and time the election") and short explanation questions (embedding vs referencing, CP vs AP, choosing a shard key). Press **↺ Reset data** before you start so your numbers match.

**Submitting:** type your answers in the Word template [docs/Lab-23-Answer-Template.docx](docs/Lab-23-Answer-Template.docx), add the 10 screenshots marked 📷, save it as PDF and upload it through the [Google Form](https://forms.gle/tKUf5aLS7PzBPdNz7).

---

## The sample data

Database `university`:

| Collection | Contents |
|---|---|
| `students` | 32 students from the class list, with **embedded** `address` and `courses[]` |
| `students_ref`, `enrollments`, `courses` | The same data **normalized** with references (tab 3) |
| `students_big` | Created by the Indexes tab (50k–200k generated students) |
| `devices`, `sensor_logs` | Created by the 16 MB demo |

The replica set (tab 6) has its own `university.attendance` collection, and the sharding tab (tab 7) uses the databases `sim_shard_0` … `sim_shard_3`.

Names and roll numbers come from the class attendance sheet. CGPA (always between 3.00 and 3.99), cities, marks and fees are **made up**, generated with a fixed seed so everyone sees the same values. They are not real student records.

## The query console

The editors in the CRUD and Indexes tabs understand normal `mongosh` syntax:

```js
db.students.find({ city: "Lahore", cgpa: { $gte: 3.5 } }, { name: 1, cgpa: 1, _id: 0 }).sort({ cgpa: -1 })
db.students.updateOne({ roll_no: "BITF23M014" }, { $inc: { "courses.0.mid_marks": 2 } })
db.students.aggregate([ { $group: { _id: "$city", n: { $sum: 1 } } } ])
```

`ObjectId("…")`, `ISODate("…")`, `NumberDecimal("…")` and `/regex/i` all work. Separate several commands with `;`. Press **Ctrl/⌘ + Enter** to run.

## Using your own MongoDB (optional)

To use a local MongoDB install or a free MongoDB Atlas cluster instead of the in-memory server, set `MONGODB_URI`. The data is then kept between runs, and you can also open it in `mongosh` or MongoDB Compass.

macOS / Linux:

```bash
MONGODB_URI="mongodb://127.0.0.1:27017" npm start
```

Windows (PowerShell):

```powershell
$env:MONGODB_URI="mongodb://127.0.0.1:27017"; npm start
```

To only load the sample data, run `npm run seed` with `MONGODB_URI` set. The replica set tab always starts its own 3 local nodes.

## Troubleshooting

- **`npm install` is slow or fails while downloading MongoDB:** it needs internet the first time. Try again on a better connection, or use `MONGODB_URI` with your own MongoDB.
- **Port 3000 is already in use:** run `PORT=3001 npm start` (PowerShell: `$env:PORT=3001; npm start`).
- **Something looks broken after experimenting:** click **↺ Reset data**. In the replica set tab use **■ Stop replica set** and start it again.
- **The replica set tab is slow on an old laptop:** it runs 3 extra MongoDB processes. Stop it with **■ Stop replica set** when you are done; `Ctrl + C` stops everything.
- **Windows asks to allow network access for `mongod`:** this is the local test database. Allowing "private networks" is enough (it only listens on 127.0.0.1).

## Project structure

```
server.js            Express server, starts MongoDB and loads the data
src/db.js            Connects to MONGODB_URI or starts the in-memory server
src/seed.js          Builds the class dataset (embedded + referenced versions)
src/shell.js         Mini mongosh: parses commands, runs them, formats results
src/bsonInspect.js   Labels every byte of a BSON document
src/routes.js        REST API for tabs 1–5
src/replset.js       Starts and controls the 3-node replica set (tab 6)
src/rsRoutes.js      REST API for the replica set tab
src/sharding.js      Sharding simulator: chunks, splits, balancer, query routing (tab 7)
src/shardRoutes.js   REST API for the sharding tab
public/              The web page (plain HTML, CSS, JavaScript; no build step)
data/students.json   Class list (roll number + name)
docs/screenshots/    Images used in this README
EXERCISES.md         Lab worksheet
```

## License

[MIT](LICENSE) © 2026 Irfan Farooq
