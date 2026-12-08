// ASC 3D Takeoff — AI Skills (TASK 3).
//
// The promises this feature makes, held to account:
//
//   1. A skill is editable text — create, edit, delete, enable, disable.
//   2. A DISABLED skill leaves the prompt entirely, but keeps the writing.
//   3. It is PROVIDER-INDEPENDENT: the prompt engine renders skills identically regardless of
//      which vendor will read them, and no provider-specific branch exists anywhere in the path.
//   4. Loading skills can never take down an analysis.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiConfigService } from '../src/services/AiConfigService.js';
import { promptEngine } from '../src/ai/prompts/PromptEngine.js';
import { MEASUREMENT_PROFILES } from '../src/ai/geometry/postProcess.js';

const CONTEXT = { companyId: 'company-1', userId: 'user-1' };

// An in-memory stand-in for the skill half of AiConfigRepository.
function makeRepo(rows = []) {
  let seq = rows.length;
  const store = new Map(rows.map((r) => [r.id, r]));
  return {
    store,
    async listSkills(_ctx, { enabledOnly = false } = {}) {
      return [...store.values()]
        .filter((r) => (enabledOnly ? r.enabled : true))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    },
    async findSkill(_ctx, id) {
      return store.get(id) ?? null;
    },
    async findSkillByName(_ctx, name) {
      return [...store.values()].find((r) => r.name === name) ?? null;
    },
    async createSkill(_ctx, data) {
      const row = { id: `skill-${++seq}`, sortOrder: 0, enabled: true, ...data };
      store.set(row.id, row);
      return row;
    },
    async updateSkill(_ctx, id, data) {
      const row = store.get(id);
      if (!row) return null;
      Object.assign(row, data);
      return row;
    },
    async removeSkill(_ctx, id) {
      return store.delete(id);
    },
  };
}

const service = (rows) => new AiConfigService(makeRepo(rows), { env: {} });

const skill = (over = {}) => ({
  id: 'skill-1',
  name: 'Balcony',
  summary: 'Outdoor slab',
  content: '# Balcony\nAn outdoor slab attached to a unit.',
  enabled: true,
  sortOrder: 0,
  ...over,
});

// --- CRUD --------------------------------------------------------------------

test('creates a skill from a name and markdown', async () => {
  const svc = service();
  const created = await svc.createSkill(CONTEXT, {
    name: '  Garage  ',
    content: '# Garage\nAn enclosed vehicle space.',
  });
  assert.equal(created.name, 'Garage', 'the name is trimmed');
  assert.equal(created.enabled, true, 'a new skill is active by default');
  assert.match(created.content, /enclosed vehicle space/);
});

test('a skill needs a definition — an empty one is refused, not silently stored', async () => {
  const svc = service();
  await assert.rejects(() => svc.createSkill(CONTEXT, { name: 'Roof', content: '   ' }), /definition/i);
  await assert.rejects(() => svc.createSkill(CONTEXT, { name: '', content: 'text' }), /name/i);
});

test('one definition per name — a duplicate is refused on create and on rename', async () => {
  const svc = service([skill(), skill({ id: 'skill-2', name: 'Garage' })]);
  await assert.rejects(() => svc.createSkill(CONTEXT, { name: 'Garage', content: 'x' }), /already exists/i);
  await assert.rejects(() => svc.updateSkill(CONTEXT, 'skill-1', { name: 'Garage' }), /already exists/i);
  // …but renaming a skill to its OWN name is not a clash.
  const same = await svc.updateSkill(CONTEXT, 'skill-1', { name: 'Balcony' });
  assert.equal(same.name, 'Balcony');
});

test('enabling/disabling is a one-field update that never touches the definition', async () => {
  const svc = service([skill()]);
  const disabled = await svc.updateSkill(CONTEXT, 'skill-1', { enabled: false });
  assert.equal(disabled.enabled, false);
  assert.match(disabled.content, /outdoor slab/i, 'the writing survives being switched off');

  const enabled = await svc.updateSkill(CONTEXT, 'skill-1', { enabled: true });
  assert.equal(enabled.enabled, true);
});

test('deleting an unknown skill is a 404, not a silent success', async () => {
  const svc = service([skill()]);
  await assert.rejects(() => svc.removeSkill(CONTEXT, 'nope'), /not found/i);
  assert.deepEqual(await svc.removeSkill(CONTEXT, 'skill-1'), { removed: true, id: 'skill-1' });
});

// --- what reaches the model --------------------------------------------------

test('only ENABLED, non-empty skills are handed to an analysis', async () => {
  const svc = service([
    skill(),
    skill({ id: 'skill-2', name: 'Garage', enabled: false }),
    skill({ id: 'skill-3', name: 'Blank', content: '   ' }),
  ]);
  const enabled = await svc.enabledSkills(CONTEXT);
  assert.deepEqual(
    enabled.map((s) => s.name),
    ['Balcony']
  );
});

test('a failure to load skills never takes down the analysis', async () => {
  const broken = new AiConfigService(
    {
      listSkills() {
        throw new Error('database is down');
      },
    },
    { env: {} }
  );
  assert.deepEqual(await broken.enabledSkills(CONTEXT), []);
});

// --- provider independence ---------------------------------------------------

test('skills are rendered into the prompt verbatim, as plain markdown', () => {
  const request = promptEngine.buildSpacesRequest({
    ocr: { blocks: [] },
    knowledge: {},
    profile: MEASUREMENT_PROFILES.area,
    skills: [
      { name: 'Balcony', content: '# Balcony\nMeasure to the inside face of the balustrade.', enabled: true },
      { name: 'Garage', content: 'An enclosed vehicle space.', enabled: true },
    ],
  });

  assert.match(request.prompt, /AI Skills/);
  assert.match(request.prompt, /### Balcony/);
  assert.match(request.prompt, /inside face of the balustrade/);
  assert.match(request.prompt, /### Garage/);
  // The company's definition must WIN over the model's general knowledge, or a skill is decoration.
  assert.match(request.prompt, /the definition wins/i);
});

test('a disabled or empty skill never reaches the prompt', () => {
  const request = promptEngine.buildSpacesRequest({
    ocr: { blocks: [] },
    knowledge: {},
    skills: [
      { name: 'Off', content: 'should not appear', enabled: false },
      { name: 'Empty', content: '   ', enabled: true },
    ],
  });
  assert.doesNotMatch(request.prompt, /should not appear/);
  assert.doesNotMatch(request.prompt, /AI Skills/);
});

test('no skills at all leaves the prompt exactly as it was before skills existed', () => {
  const withNone = promptEngine.buildSpacesRequest({ ocr: { blocks: [] }, knowledge: {}, skills: [] });
  const withUndefined = promptEngine.buildSpacesRequest({ ocr: { blocks: [] }, knowledge: {} });
  assert.equal(withNone.prompt, withUndefined.prompt);
  assert.doesNotMatch(withNone.prompt, /AI Skills/);
});

test('the rendered request carries no provider-specific field — it is vendor-neutral', () => {
  const request = promptEngine.buildSpacesRequest({
    ocr: { blocks: [] },
    knowledge: {},
    skills: [skill()],
  });
  // The request shape is the same one every provider already consumes.
  assert.deepEqual(
    Object.keys(request).sort(),
    ['context', 'images', 'json', 'prompt', 'schema', 'system', 'task'].sort()
  );
  const serialized = JSON.stringify(request);
  for (const vendor of ['openai', 'anthropic', 'claude', 'gemini', 'azure']) {
    assert.doesNotMatch(serialized.toLowerCase(), new RegExp(`"${vendor}"`), `${vendor} leaked into the request`);
  }
});

// --- measurement-aware prompting (TASK 2) ------------------------------------

test('the prompt states the measurement type and asks for the right shape', () => {
  const area = promptEngine.buildSpacesRequest({
    ocr: { blocks: [] },
    knowledge: {},
    profile: MEASUREMENT_PROFILES.area,
  });
  assert.match(area.prompt, /\*\*Area\*\* measurement/);
  assert.match(area.prompt, /ENCLOSED SPACE/);
  assert.match(area.prompt, /At least 3 points/);

  const length = promptEngine.buildSpacesRequest({
    ocr: { blocks: [] },
    knowledge: {},
    profile: MEASUREMENT_PROFILES.length,
  });
  assert.match(length.prompt, /\*\*Length\*\* measurement/);
  assert.match(length.prompt, /OPEN path/);
  assert.match(length.prompt, /At least 2 points/);
  // A Length run is a different question, so it gets a different system message.
  assert.notEqual(length.system, area.system);

  const roofing = promptEngine.buildSpacesRequest({
    ocr: { blocks: [] },
    knowledge: {},
    profile: MEASUREMENT_PROFILES.roofing,
  });
  assert.match(roofing.prompt, /ROOF BOUNDARIES/);
  assert.match(roofing.prompt, /ridges, hips, valleys/);
});

test('the prompt names the two failure modes the client actually reported', () => {
  const request = promptEngine.buildSpacesRequest({ ocr: { blocks: [] }, knowledge: {} });
  assert.match(request.prompt, /Return each real thing ONCE/);
  assert.match(request.prompt, /Boundaries must not overlap/);
  // TASK 5 — grouping is asked for in the model's own answer, not bolted on afterwards.
  assert.match(request.prompt, /SAME `group` name/);
});
