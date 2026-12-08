# Settings → AI Configuration

Where an administrator connects the AI provider their company's analyses use. **Per company** —
because a tenant's credentials, spend and data-residency choices are its own, and one company's key
must never analyse another company's drawings.

---

## The four rules

### 1. Nothing is preselected

The platform ships with **no vendor, no key, and no default**. A takeoff platform that quietly sends
a client's drawings to a vendor nobody chose is not a product, it is an incident.

### 2. There is no mock

This is the change that matters most. The subsystem used to fall back to a `MockProvider` whenever
no credentials were present — so an unconfigured system produced plausible-looking "AI" results
forever, and a quantity surveyor could approve a fabricated boundary into a real measurement on a
real project believing an AI had read the drawing.

**The mock is deleted, not disabled.** `createProvider('mock')` returns `null`. With nothing
connected:

- `GET /ai/status` → `configured: false`, with a reason and the catalog of providers to choose from
- the AI Assist panel → an empty state naming what is missing and who can fix it
- `POST /ai/analyze` → **409 `AI_PROVIDER_NOT_CONFIGURED`**. No run is written. No proposal is
  created.

**What still works with no provider**, and is never described as AI: drawing, measuring,
calibration, export, OCR, the drawing's own vector geometry, symbol detection, and knowledge search.

### 3. A key is write-only

It is encrypted with **AES-256-GCM** (`server/src/lib/secretBox.js`) and **never returned**. The API
sends `hasApiKey` and the last four characters — enough to recognise the key you set, useless to
anyone who intercepts the response. `toApi()` is the only serializer and it does not read the
ciphertext column at all.

- Saving with the key field **empty keeps the stored key**, so changing the model does not mean
  re-typing a secret you cannot see.
- `clearApiKey` is the only way a key leaves.
- A tampered or wrongly-keyed envelope opens to **nothing**, never to a wrong value — so a rotated
  encryption secret surfaces as "re-enter your key", not as a vendor 401 in the middle of an
  analysis.

### 4. Test Connection is a real call

The server asks the model to answer, with these credentials, at this endpoint — the same path a real
analysis takes. **A green tick means the model replied.** It cannot mean anything else, which is
why it is worth having. A test that checked the key's *format* would pass for a revoked key.

`Provider Status` is therefore a fact with a timestamp, not an assumption:

| Badge | Means |
|---|---|
| **Connected** | someone tested it and the model answered |
| **Not tested** | it has credentials, but nobody has proven they work |
| **Failed** | it was tested and the vendor said no — the reason is on the card |

Editing a configuration **resets the status to Not tested**: what was proven to work was the *old*
configuration.

---

## Providers

Driven entirely by `server/src/ai/providerCatalog.js`. Adding a sixth vendor is a change to that
file plus one provider class — the UI, the validator and the registry all render from it.

| Provider | Requires | Notes |
|---|---|---|
| OpenAI | `apiKey` | |
| Claude (Anthropic) | `apiKey` | |
| Google Gemini | `apiKey` | |
| Azure OpenAI | `apiKey`, `endpoint`, `deployment` | Azure addresses a **deployment**, not a model name |
| **Local model** | `baseUrl`, `model` | Any OpenAI-compatible server you run yourself — Ollama, LM Studio, vLLM. **No key required.** Nothing leaves your network |

No model id appears in any provider class. The catalog holds the vendor defaults; a configuration
overrides them.

---

## Resolution order

    1. the company's DEFAULT provider row      (Settings → AI Configuration)
    2. the environment                         (AI_PROVIDER + its key)
    3. nothing                                 → reported honestly, and refused

The environment path exists for backward compatibility (a deployment configured before this screen
existed keeps working, untouched) and for a single-tenant install configured entirely from its
`.env`.

**A company default that is *incomplete* does not silently fall through to the environment.** The
administrator chose Azure and half-configured it; quietly running the environment's OpenAI instead
would bill the wrong account and send drawings to the wrong vendor, under a settings screen that
says Azure. It refuses, and names the missing fields.

---

## Deployment

```bash
# REQUIRED in production if administrators will store keys through the UI.
AI_CONFIG_ENCRYPTION_KEY=$(openssl rand -base64 32)
```

Without it, the server derives an encryption key from `JWT_ACCESS_SECRET` — secure, but it couples
the two: rotating it makes stored provider keys unreadable (they are reported as such, never
silently wrong). With **neither** set, saving a key is **refused** rather than stored in plaintext,
and the settings screen says so before anyone types one in.

**Always set `AI_CONFIG_ENCRYPTION_KEY` in production.** `auth.config.js` ships a *development
default* for `JWT_ACCESS_SECRET`, and a key derived from a publicly-known string is not a secret.

Migration: `20260714120000_ai_config_and_knowledge`.

```bash
docker compose exec -T server npx prisma migrate deploy
```

---

## API

| Method | Path | Role |
|---|---|---|
| `GET` | `/api/ai/status` | any (credential-free) |
| `GET` | `/api/ai/config` | COMPANY_ADMIN |
| `PUT` | `/api/ai/config/:provider` | COMPANY_ADMIN |
| `DELETE` | `/api/ai/config/:provider` | COMPANY_ADMIN |
| `POST` | `/api/ai/config/:provider/default` | COMPANY_ADMIN |
| `POST` | `/api/ai/config/:provider/test` | COMPANY_ADMIN |

Connecting a provider spends the company's money and sends its drawings to a third party. That is an
**administrative** decision, not an operational one — an INSPECTOR who can approve a boundary cannot
connect a provider.
