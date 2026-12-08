# SCOUT & the Central Knowledge Repository

    Multiple Knowledge Sources
             ↓
        SCOUT Agent
             ↓
    Central Knowledge Repository
             ↓
    Takeoff → JANUS → Assessments → Reserve Funds → Reports

The platform's single source of truth for what it **knows**, as distinct from what it has
**measured**. One repository, many readers. Takeoff queries it today; JANUS will query the same
service, and neither owns a copy of anything.

---

## The rule this exists to enforce

**Knowledge is not owned by a module.** There is no "Takeoff's knowledge" and there will be no
"JANUS's knowledge" — there is one repository, and a module *asks* it. Concretely:

- Takeoff's classifier gets a project's legend and rules from `KnowledgeService.projectContext()`.
  It no longer reaches into the `project_knowledge` table itself.
- A manufacturer's manual uploaded once is visible to Takeoff, Assessments and Reserve Funds
  without being copied anywhere.
- Re-ingesting the same document is a **no-op**, not a duplicate — enforced by a content hash and a
  unique index, not by convention.

### "Not duplicating knowledge", precisely

A project's legend already lives in `project_knowledge`: small, structured, hand-curated, and read
by the classifier on every analysis. The Knowledge Service does **not** copy it into
`knowledge_documents`. It *exposes* it — `projectContext()` reads the authoritative row through
`ProjectKnowledgeService` and presents it as one facet of the project's knowledge, beside the
retrievable documents. **One fact, one home, many readers.**

---

## The three layers

| Layer | Table | What it is |
|---|---|---|
| **Source** | `knowledge_sources` | Where knowledge comes from: a manual, a spec, a building code, a past project, an inspection report, an asset library, a future API |
| **Document** | `knowledge_documents` | One item from a source. The extracted text lives here; the original binary stays on the storage volume |
| **Chunk** | `knowledge_chunks` | A retrievable passage — the unit search returns, an answer cites, and an embedding will later attach to |

A source is **company-wide** by default (`projectId IS NULL`) — a building code is knowledge the
whole company shares, and making people re-upload it per project is exactly the duplication this
repository exists to end. Setting `projectId` scopes it to one project. **A project search sees
both.**

---

## Retrieval vs. synthesis — the distinction the whole design rests on

**RETRIEVE** — find the passages that bear on a question, and cite them.
Needs **no AI provider**. It is Postgres full-text (`websearch_to_tsquery` + `ts_rank_cd`): real
stemming, real ranking, real phrase queries. Costs nothing, works offline, and every claim points
at a document a person can open and check. **This always works.**

**SYNTHESISE** — read those passages and answer in prose, grounded in them.
Needs a connected LLM (Settings → AI Configuration). When none is connected, SCOUT returns the
retrieved passages and says plainly that it cannot write the answer up. **It does not compose one
out of the snippets and present it as reasoning.**

### Grounding is enforced, not requested

- The prompt is built from the retrieved passages **only**.
- The model is instructed to answer from them alone and to say so when they do not contain the
  answer.
- Every answer carries the citations it was built from.
- **A question with no retrieval hits never reaches the model.** There is nothing to ground an
  answer in, and a confident sentence about a building code that came from the model's training
  data — presented as if it came from the customer's document library — is the single worst failure
  this subsystem could have.

---

## Chunking

Retrieval works on passages, not documents. A 200-page manual is one document and a hopeless
retrieval unit: it matches every query and answers none.

1. **Never split mid-sentence.** A chunk ending `"...the membrane must be replaced every"` is worse
   than useless — retrieved alone it says the opposite of what the document says.
2. **Overlap.** A fact straddling a boundary is otherwise findable in neither half. The overlap is a
   whole sentence, not a fixed character count cut mid-word.
3. **Keep the heading.** A passage from under *"Section 7 — Roof Coverings"* means something
   different from the same words with no heading.

Sentence splitting survives technical prose: `12.5 mm`, `Fig. 3`, `approx.` and `e.g.` do not end a
sentence. Chunking is **model-free and deterministic** — the chunks that exist today are exactly the
chunks that will be embedded tomorrow, so enabling semantic search is a *backfill*, not a
re-ingestion of anyone's document library.

---

## Extraction

| Input | How | Failure |
|---|---|---|
| PDF | `pdf-parse` reads the embedded text layer — exact and free for a born-digital manual, spec or code | A **scanned** PDF has no text layer → the document is stored as `FAILED`, **with its reason**, and stays visible until someone deals with it |
| `.txt` `.md` `.csv` `.json` | read directly | empty → `FAILED` |

An extractor either produces the document's real text or it **fails loudly**. It never returns a
plausible-looking summary of a file it could not read. A silently-mangled extraction poisons the
repository permanently, because nobody re-reads a document that already says `INDEXED`.

---

## Embeddings (reserved, not implemented)

`server/src/knowledge/EmbeddingProvider.js` is an interface with **no implementations**, and the
codebase is honest about that: nothing calls it, `knowledge_chunks.embedding` is null everywhere,
and there is no "semantic search" toggle that secretly runs a keyword query.

What is already in place so that turning it on is a small change:

- `knowledge_chunks.embedding` (JSONB) + `.embeddingModel` exist and are migrated.
- Chunking is deterministic, so no re-ingestion is needed.
- Retrieval is behind **one method** (`KnowledgeRepository.search`). Hybrid ranking replaces its
  body and no caller changes.
- The provider abstraction is the same shape as the LLM one, so an embedding model is chosen in
  Settings → AI Configuration exactly as a chat model is, and is never hardcoded.

---

## API

All under `/api/knowledge`, tenant-scoped (app-layer `companyId` injection **and** Postgres RLS).

| Method | Path | Role |
|---|---|---|
| `GET` | `/status` | any |
| `GET` | `/search?q=` | any |
| `POST` | `/ask` | any |
| `GET` | `/projects/:projectId/context` | any |
| `GET` | `/sources` | any |
| `POST` | `/sources` | ADMIN / INSPECTOR |
| `PUT` | `/sources/:id` | ADMIN / INSPECTOR |
| `DELETE` | `/sources/:id` | ADMIN |
| `POST` | `/sources/:id/documents` | ADMIN / INSPECTOR |
| `GET` | `/documents` | any |
| `DELETE` | `/documents/:id` | ADMIN / INSPECTOR |

**Reads are open to every authenticated user** — the entire point of a central repository is that
the whole company can consult it. **Writes require an elevated role**: knowledge anyone can edit is
knowledge nobody can rely on, and a building code with a quietly-wrong clause in it is worse than no
building code at all.

### Tenant isolation in raw SQL

`search()` is the one raw-SQL query in the module, because ranked full-text is not expressible
through the Prisma query API. Raw SQL bypasses the *application-layer* tenant filter (the client
extension rewrites `args.where`, and there is no `where` to rewrite), so **the tenant predicate is
written into the statement explicitly, as a bound parameter** — and the query still runs inside
`scopedTransaction`, so RLS is active on the connection as well. Two independent layers, exactly as
everywhere else; neither of them is the one being trusted.

---

## UI

`/knowledge` — Ask SCOUT, and manage sources and documents. The capability line above the answer box
says *before you ask* whether you will get a written answer or cited passages, depending on whether
a provider is connected.
