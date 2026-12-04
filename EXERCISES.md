# Lab: MongoDB in Action

**Cloud Computing · Lecture 23 · MongoDB & Distributed Document Databases**

Work through the tabs of the playground in order. **Every question needs a typed answer.** Questions marked **📷** also need **one screenshot** as proof that you ran it yourself (10 screenshots in total).

## How to answer and submit

1. Download the answer template **[Lab-23-Answer-Template.docx](docs/Lab-23-Answer-Template.docx)** (on GitHub, open it and click the download button) and fill in your name and roll number.
2. **Typed answers:** type them under each question. When a question asks for a command, paste the command as text, not as a picture. For "Explain" questions, write 2–4 sentences in your own words.
3. **Screenshots (📷):** paste one screenshot below the typed answer. Crop it to the part of the page named in the table below. Use your computer's screenshot tool (Windows: `Win + Shift + S`; Mac: `Cmd + Shift + 4`); photos of the screen taken with a phone are not accepted.
4. Save the file as **PDF**, named `RollNo_Name_Lab23.pdf` (for example `BITF23M014_Nabiha_Lab23.pdf`).
5. Upload the PDF through the **Google Form: [https://forms.gle/tKUf5aLS7PzBPdNz7](https://forms.gle/tKUf5aLS7PzBPdNz7)** (sign in with your Google account). One submission per student.

| Q | What the screenshot must show |
|---|---|
| 1 | Tab 1 with **your own roll number** selected (the SQL tables vs MongoDB document card) |
| 13 | The collection table with **your inserted row** highlighted in green |
| 22 | The 16 MB card with the red "MongoDB refused the write" message |
| 28 | **Your own** pipeline: the stage flow with document counts and the final output |
| 31 | The Explain view after creating the index (IXSCAN, documents examined = 1) |
| 36 | The event timeline with the line "… is the new PRIMARY … s after the old primary was lost" |
| 40 | The read panel showing the red **STALE** badge |
| 42 | The cluster card with the "No majority" banner |
| 44 | "Where did the last batch go?" with the 🔥 write hotspot message |
| 48 | The shard cards with **JUMBO** chunks |

> Your answers to questions 1, 2, 5, 13–15, 18 and 20 depend on your own roll number and your own inserted document, so they will differ from your classmates'. Identical submissions will be treated as copied.

> **Before you start:** run `npm start`, open http://localhost:3000 and press **↺ Reset data** so your numbers match everyone else's. If you break something, reset again. Nothing you do here affects anyone else.

---

## Part A: The document model (tab 1)

1. Select **your own roll number** in the student list. How many SQL tables and JOINs would be needed to read your profile? How many MongoDB queries? **📷**
2. How many bytes is your document as **JSON text**, and how many as **BSON**? Which is bigger, and why does MongoDB still prefer BSON?
3. In the BSON byte viewer, click the field `cgpa`. What is its BSON type, and how many bytes does the **value** use?
4. Compare the *Plain JSON* and *Extended JSON* panels. What happened to `_id`, `enrolled_on` and `fee.amount` in plain JSON?
5. Read your document's `_id` in the ObjectId card. On what date and time was it "created"? Then press **Generate a new ObjectId** twice. Which part changes, and which stays the same?
6. **Explain:** why can MongoDB generate unique ids on many servers at the same time without asking a central server?

## Part B: CRUD (tab 2)

7. Run **Filter + projection (Listing 2)**. How many students from Lahore have a CGPA ≥ 3.5?
8. Modify that query to return students from **Faisalabad** with CGPA **< 3.5**, sorted by CGPA (highest first). Write your command.
9. Using `countDocuments`, how many students are **inactive**?
10. Using `distinct`, list the cities. How many distinct cities are there?
11. Find all students taking **Operating Systems (CS-301)**, showing only `name` and the matching course. How many are there?
12. Find students who scored **≥ 30 in Cloud Computing (EI-339)** using `$elemMatch`. How many? Now run the same idea **without** `$elemMatch` (see the tip on the page). How many results now, and why are some of them wrong?
13. Insert **yourself** as a new student with at least: `roll_no` (use `BITF23M9xx`), `name`, `city`, `cgpa`, `active`, and an embedded `courses` array with 2 courses. Show the green row in the collection. **📷**
14. Try to insert yourself again with the same `roll_no`. Copy the error code and explain it.
15. Give yourself +3 marks in your first course with `$inc`. Then add a third course with `$push`.
16. Run **updateMany: Dean's list**. How many documents were modified? Why did MongoDB not need `ALTER TABLE` to add the `deans_list` field?
17. Run the **Upsert** preset twice. What is different between the first and the second result?
18. Delete your own document. Then delete all inactive students. How many were deleted?
19. **Explain:** in the collection table some cells show **—**. What does that mean, and how is it different from `NULL` in SQL?

## Part C: Embedding vs referencing (tab 3)

20. Press **Compare** for your roll number. Fill in the table:

    | Approach | Round trips | Average time |
    |---|---|---|
    | A · Embedded | | |
    | B · Referenced (app joins) | | |
    | C · Referenced + `$lookup` | | |

21. Rename course **EI-339**. How many documents were modified in the embedded design and in the referenced design? What is the trade-off?
22. In the 16 MB demo, keep pressing **+7 days**. After how many days does MongoDB refuse the write? Copy the error message. **📷**
23. Press **🔧 Fix** and add 14 more days. Why does it never fail now? What is this pattern called?
24. **Explain:** give one real example (not from the page) where you would **embed**, and one where you would **reference**. Justify each with the 16 MB rule or the access pattern.

## Part D: Aggregation pipeline (tab 4)

25. Run **Average CGPA by city (Listing 2)**. Which city has the highest average CGPA among active students?
26. Run **Top 5 in Cloud Computing**. Why does the document count go **up** after `$unwind`? Which number does it go up to?
27. Switch off the `$match` stage in "Top 5 in Cloud Computing" and run it again. What changes in the result and why?
28. Build your own pipeline: **the average `mid_marks` per student** (across all their courses), top 5 students, showing `name` and the average rounded to 1 decimal. Write all your stages. **📷**
29. Run **Unpaid fees by city**. What is the total outstanding amount for Lahore? Why is the `fee.amount` field stored as `Decimal128` and not as a normal number?

## Part E: Indexes & explain() (tab 5)

30. Generate 100,000 students. Run step 1. Record **documents examined**, **documents returned** and the plan stage.
31. Create the `roll_no` index (step 3) and run the same query again (step 5). Record the same three values. By what factor did the work go down? **📷**
32. Run step 6 **before** creating the compound index. MongoDB uses an index, but the page warns "Index used, but poorly". What is the index used for, and how many documents were examined?
33. Create the compound index `{ city: 1, semester: 1, cgpa: -1 }` and re-run. Then run step 7. What does `PROJECTION_COVERED` mean, and how many documents were examined?
34. **Explain:** indexes make reads faster. What do they cost?

## Part F: Replica sets (tab 6)

35. Start the replica set. Which node became PRIMARY? What is the election term?
36. Crash the PRIMARY. How many seconds passed until a new PRIMARY was elected (see the event timeline)? Which lecture numbers (heartbeat interval, election timeout) explain this time? **📷**
37. Start the crashed node again. What role does it come back with? Does it have the writes it missed?
38. Use **Step down primary** instead. How long did the election take this time, and why is it so much faster?
39. Run **Mark 50** with `w: 1` and then with `w: "majority"`. Record the time per write for each. Why is majority slower?
40. Pause replication on one secondary. Mark 3 attendances with `w: 1`, then read **directly from the paused node**. What does the page show? Now read with `primary`. What is the term for this behaviour? **📷**
41. With the secondary still paused, try `w: 3`. What happens? Then try `w: "majority"`. Why does one succeed and the other fail?
42. Shut down **two** nodes. What role does the last node have? Can you write? Can you read (which read preference works)? **📷**
43. **Explain:** using your observations from 42, is MongoDB a **CP** or an **AP** system? Why does a replica set use an **odd** number of nodes?

## Part G: Sharding (tab 7)

44. Shard on `{ roll_no: 1 }` with 3 shards and add 10 new admissions three times. Where did each batch go? What is this problem called? **📷**
45. Repeat with `{ roll_no: "hashed" }`. Record the write distribution of the last batch.
46. With the **ranged** key, the balancer evens out the number of documents per shard. Why does that **not** fix the problem from question 44?
47. With `{ roll_no: "hashed" }`, route these queries and record how many shards each one contacted: (a) Find one student by roll_no, (b) Range of roll numbers, (c) All students from Lahore. Repeat with `{ roll_no: 1 }`. Explain the differences.
48. Shard on `{ city: 1 }` and add 50 admissions. What is a **jumbo chunk**, and why can the balancer not fix it? **📷**
49. Turn the balancer off, use `{ enrolled_at: 1 }`, and add 50 admissions. Then run the balancer. How many migrations happened?
50. **Explain:** you are designing the `orders` collection for an online store with 100,000 orders per second. Which shard key would you choose and why? Mention hotspots and query targeting.

---

### Bonus

- Find something in the playground that surprised you, write the command, and explain what you learned.
- Try one of the playground commands in real `mongosh` (see *Using your own MongoDB* in the README) and compare the output.
