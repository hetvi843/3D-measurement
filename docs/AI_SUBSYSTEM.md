# AI Subsystem — Blueprint Understanding

The Building Assessment Platform's AI layer. It reads a blueprint, learns the project's own
vocabulary, proposes measurement boundaries, classifies them against the shared building
ontology, and lets the user review and approve everything before a single measurement exists.

**It runs today with no API keys at all.** Adding a key and setting `AI_PROVIDER` is the only
step required to switch to live analysis — no code changes anywhere.

---

## The workflow

```
Upload Blueprint
   ↓
OCR ─────────────────  the page's text, with coordinates and confidence
   ↓
Legend Detection ────  "SL = Strata Lot", "B = Balcony", "P = Parking"
   ↓
Project Knowledge ───  the project's memory: its legend + its rules
   ↓
AI Understanding ────  the model reads the page against that knowledge
   ↓
Boundary Proposal ───  closed polygons, traced from the drawing's own wall lines
   ↓
Space Classification   onto Building Category → Element Type → Subtype
   ↓
USER REVIEW ─────────  approve / reject / redraw / rename / reclassify
   ↓
Measurements ────────  created through the EXISTING measurement engine
   ↓
Assets → Assessments → Reserve Funds → Reports   (unchanged)
```

**The AI never makes an irreversible decision.** It writes *proposals*, never measurements.
There is no code path from the AI service into `takeoff_measurements` — deliberately, so that no
future change can quietly start writing user data.

---

## Design rules

| Rule | How it is enforced |
|---|---|
| Provider-agnostic | Every vendor implements one `AIProvider` interface. Nothing outside `providers/` knows a vendor exists. |
| No hardcoded model names | Providers read their model from config; config reads it from env. Vendor defaults live in exactly one file (`ai.config.js`). |
| No hardcoded prompts | Every prompt is built by `PromptEngine`. There is no prompt string anywhere in React. |
| No hardcoded blueprint rules | "Ignore north arrows", "use the external perimeter" are *rows in the project's Knowledge file* that the user can edit or delete. |
| No duplicated lookup tables | Classification targets the existing Building ontology, loaded through the existing `AssetLookupRepository`. |
| No duplicated geometry | Approved proposals become measurements through the existing client measurement engine. |
| Nothing is faked | **There is no mock provider.** With none connected the subsystem reports `configured: false` and refuses to analyse. See `docs/AI_CONFIGURATION.md`. |
| Nothing dead-ends | A page with no vector line work is **segmented from its image**, and the run says which route the geometry took. No unexplained warnings. |

---

## Providers

```
                    ┌──────────────┐
   pipeline ───────▶│  AIProvider  │   one interface: complete(AiRequest) → AiResponse
                    └──────┬───────┘
        ┌──────────┬───────┴────┬────────────┬──────────────┐
   OpenAI      Claude       Gemini     AzureOpenAI      Local
```

Configured **per company** in Settings → AI Configuration (keys encrypted at rest, never sent to
the browser), or from the environment for a single-tenant install. See `docs/AI_CONFIGURATION.md`.

The base class owns the cross-vendor concerns once: configuration guard, timeout, retry with
backoff (429/5xx only — a 4xx is our bug and retrying it just burns money), JSON coercion, and
`verify()` (Test Connection: a real, minimal completion).

All five talk over `fetch`. No vendor SDK is a dependency: these APIs are single JSON POSTs, the
server deploys by copying source onto a volume (so a new npm dependency is a deploy hazard), and
request shaping stays explicit and unit-testable with an injected fake `fetch`.

### THERE IS NO MOCK PROVIDER

There used to be one, and it was the most dangerous thing in the subsystem: with no credentials the
registry silently substituted a fake provider that produced plausible-looking spaces, indefinitely.
A quantity surveyor could approve a fabricated boundary into a real measurement, on a real project,
believing an AI had read the drawing.

It is **deleted, not disabled**. `createProvider('mock')` returns `null`. `resolveProvider()` returns
`{ provider: null, configured: false, reason }` and every caller deals with that honestly:

| Caller | With no provider |
|---|---|
| `GET /ai/status` | `configured: false`, with the reason and the catalog |
| AI Assist panel | an empty state naming what is missing and who can fix it |
| `POST /ai/analyze` | **409 `AI_PROVIDER_NOT_CONFIGURED`** — no run, no proposals, nothing written |

**What still runs without a provider, and is never called AI:** the drawing's own vector line work
traced into closed rooms, its own text layer read exactly, its own legend parsed, and the
deterministic classifier onto the shared ontology. That is measurement engineering, and it is real.
The pipeline reports the `ai` stage as `skipped`, with its reason — the workflow the UI draws never
quietly omits the step that did not happen.

---

## OCR (TASK 3) — automatic, per page

```
PDF page
   │
   ├── has an embedded text layer?  ──▶  READ IT (exact glyphs, exact coordinates, free)
   │                                     ↳ this is a VECTOR page
   │
   └── no text layer → it's a SCAN  ──▶  OCR the raster
                                          ├─ Google/Azure Vision, if a key is set
                                          └─ else Tesseract (local, free, no key)
```

The choice is made **per page, not per document** — a real drawing set routinely mixes a vector
floor plan with a scanned survey in the same PDF. `OCR_PROVIDER=auto` (the default) does this;
naming an engine pins it.

One `OcrProvider` interface; every engine normalized to one contract:
`{ page, blocks: [{ text, confidence, bbox, pixelBbox }] }`, boxes normalized to 0..1 of the page.

| Engine | Needs | Notes |
|---|---|---|
| `pdf-text-layer` | nothing | **Always preferred when a text layer exists.** A vector PDF already *contains* its text at exact coordinates. OCR-ing a raster of that text throws the answer away and pays to approximate it back. |
| `tesseract` | nothing | Ships with the server. Free, local, no key. The automatic fallback for **scanned** drawings. |
| `google-vision` | `GOOGLE_VISION_API_KEY` | `DOCUMENT_TEXT_DETECTION`, word-level boxes. `auto` prefers it if keyed. |
| `azure-vision` | `AZURE_VISION_*` | Image Analysis 4.0 `read`. |
| `openai-vision` | an OpenAI/Azure key | Reads text well, but its *coordinates* are estimates, not measurements — so its confidence is capped and **`auto` never picks it**. Name it explicitly if you want that trade. |
| `none` | nothing | The terminal state: the page is a scan and no engine could run. Reads nothing and **says so**. It does not invent text — a fabricated legend row becomes a fabricated measurement becomes a fabricated reserve-fund line. |

---

## Boundary detection engine (TASK 10)

A real planar-subdivision algorithm over the drawing's line work — not a bounding-box heuristic.

1. **filter** — drop everything that isn't a wall. Segments whose midpoint falls inside an OCR
   text box (text, dimension strings, the north arrow, symbols) or the legend region are removed.
   This is how "ignore text and dimensions" is honoured *from evidence on the page*, with no
   drawing-specific rules.
2. **split** — cut every segment at its crossings, producing a proper planar graph.
3. **weld** — snap endpoints a scan left a fraction apart.
4. **bridge** — close doorway-sized gaps. Without this, one broken pixel leaves a room open and
   *no* face is found — the single most common reason naive detection returns nothing.
5. **faces** — walk half-edges, always taking the clockwise-most turn, to enumerate the minimal
   cycles: the closed polygons.
6. **classify** — outer perimeter, inner regions, holes, courtyards (by nesting and area ratio).

Where do the line segments come from? **The PDF itself.** `client/src/services/pdfVectorService.js`
walks the page's operator list and extracts its real path geometry at upload time. This is why
boundary detection produces genuinely correct rooms with no API key.

---

## Project Knowledge (TASK 5) — the project's memory

One document per project. **Per-project, never global** — two projects may both use "B" and mean
different things by it.

```markdown
# Project Knowledge

## Legend
| Abbreviation | Meaning    | Building Element | Status   |
| ---          | ---        | ---              | ---      |
| SL           | Strata Lot | apartment        | approved |
| B            | Balcony    | balcony          | approved |

## Rules
- [ignore] Ignore north arrows.
- [prefer] Measure spaces to the external perimeter.
- [map]    Treat P as Parking.

## Notes
Level 3 was re-drawn in 2019.
```

Stored canonically as JSON; rendered to and parsed back from Markdown losslessly, so the user can
edit whichever face they prefer. The rules are **data**: a project with different conventions
edits its rules, and nothing in the codebase changes.

`map` rules ("Treat P as Parking") also drive the deterministic classifier directly.

---

## Classification (TASK 12)

Deterministic — a lookup problem, not a language problem. It targets the **existing** ontology
(Building Category → Element Type → Subtype, managed in Settings → Asset Configuration). No second
lookup table, no enum, no hardcoded category list.

Resolution order, strongest evidence first:

1. **Knowledge legend** — this project's approved legend. A user-approved mapping beats everything.
2. **Knowledge `map` rule** — "Treat P as Parking".
3. **Exact code / name** — the label *is* an element ("Balcony").
4. **Alias** — the label is a configured *other name* for an element (see below).
5. **Token match** — the label *contains* a name or alias ("UNIT 12 BALCONY"). The longest match
   wins, so "LIFT LOBBY" is a Lift Lobby, not a Lift.
6. **Normalized match** — punctuation/case/plural-insensitive.

Anything that survives all six is left **unclassified**, deliberately. An unclassified space the
user fixes in two clicks is a far better outcome than a confidently wrong one that ships into a
reserve-fund report.

### Aliases — how `EL → Elevator → Lift` works without a hardcoded synonym list

The drawing says **`EL`**. The legend expands it to **`Elevator`**. The platform's ontology calls
it **`Lift`**. All three are the same building element.

There were only two ways to bridge that: hardcode a synonym table in the classifier — which is
exactly the "hardcoded blueprint rules" this platform must not have — or make every company
hand-map every drawing's vocabulary, forever.

So it is neither. `BuildingElementType.aliases` is **configurable data**, managed in Settings →
Asset Configuration next to the rest of the ontology, seeded with sensible defaults, extendable
per tenant, and read by the deterministic classifier. Adding a regional term is a form field, not
a deployment.

```
Lift            aliases: lift, elevator, el, elev
Staircase       aliases: staircase, stair, stairs, stairwell, st
Hallway         aliases: hallway, corridor, passage, circulation
Electrical Room aliases: electrical, elec, switch room, meter room
Parking         aliases: parking, p, car park, garage
```

---

## Learning (TASK 11)

> "When the user corrects one balcony, the AI should recognize similar balconies."

Correcting a proposal writes a legend row into the project's Knowledge (`B = Balcony`), then
re-derives suggestions for every other proposal built on the same code. Two consequences:

- **It is inspectable.** The learning is not a hidden weight; it is a row the user can read,
  change or delete. A wrong lesson is one edit to fix, not a retrain.
- **It persists and compounds.** The next drawing added to this project starts already knowing
  `B = Balcony` and classifies balconies correctly on the first pass.

And it still never auto-applies: the correction *suggests* the other Bs, and the user approves
the sweep.

---

## Confidence (TASK 14)

| Band | Threshold | Colour | Behaviour |
|---|---|---|---|
| High | ≥ 0.85 | 🟢 green | Highlighted. **Still requires approval.** |
| Medium | ≥ 0.60 | 🟡 yellow | Requires approval. |
| Low | < 0.60 | 🔴 red | Requires approval, and is **never** included in "approve all". |

`requiresApproval` is `true` for every band. High confidence is not consent.

Confidence is combined honestly — a proposal is only as good as the weakest link that produced it:
how sure we are of the **shape**, and how sure we are of **what it is**. Three "probably"s are not
a "definitely", so the signals are multiplied (geometric mean), not averaged.

A room traced from the drawing's own wall lines but which nothing named is **medium**: the shape is
trustworthy, the label isn't. A boundary *estimated* from a label position on a scan is **low** —
and that is exactly the case the bulk-approve gate exists for.

---

## API

All under `/api/ai`, behind `authenticate` + `resolveTenant`. Reads are open to any tenant user;
every write requires `COMPANY_ADMIN` or `INSPECTOR`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/ai/status` | What the AI can currently do. Credential-free — booleans only. |
| `GET` | `/ai/projects/:id/context` | Ontology + knowledge + status, one round-trip. |
| `POST` | `/ai/analyze` | Run the pipeline for one page. |
| `GET` | `/ai/projects/:id/proposals` | The review queue. |
| `PUT` | `/ai/proposals/:id` | Reshape / rename / reclassify (TASK 15). |
| `POST` | `/ai/review` | Approve or reject. Returns `measurementSeeds`. |
| `POST` | `/ai/measurements` | Record which measurement each approved proposal became. |
| `POST` | `/ai/learn` | A correction teaches the project. |
| `POST` | `/ai/learn/apply` | Apply it to the similar spaces the user approved. |
| `GET`/`PUT` | `/ai/projects/:id/knowledge` | The project's memory. |
| `GET` | `/ai/projects/:id/knowledge.md` | …as Markdown. |
| `POST` | `/ai/projects/:id/knowledge/legend` | Merge detected legend entries (TASK 6). |

### What this replaced

`/api/detect-rooms`, `/api/analyze-scale`, `/api/measurement-help` and `/api/detect-features` are
**gone**. They were **unauthenticated and untenanted** — any caller on the internet could POST an
image and spend the account's OpenAI credit — and they hardcoded both their prompts and their
model names (`gpt-4.1`, `gemini-2.0-flash-exp`). Every capability they had now lives behind auth
and tenancy.

---

## Data model

Three additive tables (migration `20260713120000_ai_subsystem`), each with the same two-layer
tenant isolation as everything else (app-layer `companyId` injection + Postgres RLS):

- **`project_knowledge`** — one document per project. The memory.
- **`ai_analysis_runs`** — which provider/engine ran, what it cost, what it found, per-stage trace.
- **`ai_proposals`** — the review queue. Geometry normalized 0..1 (so it survives the page being
  re-rendered at any raster scale), classification denormalized onto the row *and* keyed by real
  FKs into the shared ontology.

Plus `takeoff_pages.vectorsKey` — the storage key for a page's extracted text layer + line work,
kept on the volume beside its images (a large blueprint carries tens of thousands of segments).

---

## Going live

```bash
# .env
AI_PROVIDER=claude
ANTHROPIC_API_KEY=sk-ant-...

# for SCANNED drawings only (a vector PDF needs no OCR at all):
cd server && npm install tesseract.js
OCR_PROVIDER=tesseract
```

Restart. That is the entire change. The pipeline, the review workflow, the confidence bands, the
classification and the measurement generation all behave identically — only *who answers* changes.

---

## Tests

```bash
cd server && npm test     # 201 tests
cd client && npm test     #  57 tests
```

Covering: provider selection and fallback, request shaping for all four vendors, key-never-leaks,
retry semantics, JSON coercion; OCR normalization and the text-layer merge; legend parsing (inline
*and* two-column tables); Knowledge Markdown round-trip; prompt generation; the boundary engine
(closed polygons, gap bridging, courtyards, text exclusion, determinism); classification and
learning; confidence banding; the full pipeline end-to-end with no credentials; the review
workflow, the low-confidence gate, and proposal → measurement conversion.


---

## Geometry: two ways in, one way out (the "No vector line work available" fix)

A page reported *"No vector line work available for this page"* and stopped there. That one message
was hiding three completely different causes, none of which the user could act on. All three are
fixed.

```
PDF page
   │
   ├── has vector line work?  ──▶  USE IT            geometry.source = 'pdf-vector'
   │                               (exact, free, straight from the CAD file)
   │
   └── no vector data        ──▶  SEGMENT THE IMAGE  geometry.source = 'raster-segmentation'
                                  (adaptive binarize → run extraction → merge)
```

### Cause 1 — the source PDF was thrown away

Vectors were extracted once, at upload, and the PDF was discarded. A drawing uploaded before
extraction existed could **never** be repaired: the only workaround was to delete it and re-upload,
losing every measurement on it.

`takeoff_drawings.sourceFileKey` now keeps the original, and
`POST /projects/:id/drawings/:drawingId/vectors` re-extracts in place. For the drawings already in
the system (whose source is gone), the Drawing Manager offers **"Re-attach the original PDF"** —
which restores exact geometry without touching a single measurement, room or asset.

### Cause 2 — a real parser bug (Form XObjects)

`extractWallSegments` walked the pdf.js operator list but ignored `paintFormXObjectBegin` /
`paintFormXObjectEnd`. A Form XObject is a reusable content stream **with its own matrix**, and
pdf.js inlines it between those two ops rather than emitting a save+transform pair. Nearly every CAD
exporter nests the drawing inside one.

So the form's contents were projected with the *page's* matrix instead of the form's: the segments
were not missing, they were **wrong** — scaled and offset, usually far enough off-page to be
discarded. A perfectly good vector drawing reported "no vector line work". Fixed in
`client/src/services/pdfVectorService.js` (the op is now treated as save + transform, exactly as the
canvas backend does).

### Cause 3 — the drawing genuinely is a raster

A scan has no vector line work and never will. `server/src/ai/geometry/rasterVectorizer.js` reads the
pixels instead:

1. **decode** — a minimal PNG decoder (zlib + un-filter; no native dependency, because this server
   deploys by copying source onto a volume)
2. **binarize** — Sauvola-style adaptive threshold over an integral image. A global threshold fails
   on a real scan in the worst way: the sheet is darker at the spine than the margin, so one
   threshold either dissolves the walls on one side or keeps the paper grain on the other
3. **run-extract** — long axis-aligned runs of ink, which is what a wall *is* on a floor plan.
   Small gaps are bridged (a door tick, a dimension arrow, scanner noise); anything too short to be
   a wall is dropped
4. **merge** — a 3px-thick wall yields one run per pixel row; the stack collapses to the single line
   down its middle, or the boundary engine would trace hairline "rooms" between the edges of one wall

The output is segments in page-normalized coordinates — the *same* thing the vector path emits — so
the existing boundary engine traces rooms from a scan exactly as it does from a CAD export. Nothing
downstream knows the difference, and **the run says which route it took**, because "traced from CAD"
and "read off a scan" deserve very different amounts of trust.

It finds **axis-aligned** walls. That is not a shortcut: floor plans are overwhelmingly orthogonal,
and a diagonal wall left untraced is a boundary the user drags into place — whereas a Hough transform
over a noisy scan produces confident garbage.

---

## Drawing symbols (what "Legend" used to be called)

The panel is now **Symbols**, because "Legend" told nobody anything. It is the drawing's own symbol
key: the table on the sheet that says "SL" means Strata Lot. Approve a symbol once and every space
labelled with that code classifies itself — on this drawing, and on every drawing added to the
project later.

### Orphan entries — root cause

The two-column parser ran over **every text block on the page** when no legend region was marked. On
a real sheet that means the title block, the revision table, the general notes and every dimension
callout get grouped into "rows" — and any short capitalised token sitting to the left of a phrase
became a legend entry. That is where `A → Issued for construction` came from. **The parser was not
looking at a legend; it was looking at the whole sheet.**

A legend is a **table**, and now it must look like one:

- a two-column entry must belong to an **aligned column of entries** (≥3 rows whose keys share an x
  position, within tolerance). One stray pair is a coincidence, not a legend
- inside a region the user *marked*, one row is enough — they drew the box and said "this is it"
- an inline row (`SL = Strata Lot`) is self-evidencing and accepted anywhere on the sheet
- a "meaning" that is empty, a dimension (`1200mm`), a scale (`1:100`) or another key is **dropped at
  the parser** — never suggested, so nobody is asked to adjudicate a row that means nothing
- the usable-meaning filter runs **after** clustering, so one junk row inside a real legend does not
  shrink the table below the evidence threshold and take the good rows with it
