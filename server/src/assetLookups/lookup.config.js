// ASC 3D Takeoff — Asset lookup configuration (Sprint 2, Task 12).
//
// The four configurable, tenant-scoped asset lookups — Category, Type, Condition and
// Manufacturer — share one generic CRUD pipeline. This file is the single source of truth
// describing each: its Prisma model, natural-key field (for duplicate detection), create /
// update Zod schemas, and API serializer. No hardcoded enums anywhere — every value is data.

import { z } from 'zod';

const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();

const nameField = z.string().trim().min(1, 'Name is required').max(255);
const codeField = z
  .string()
  .trim()
  .min(1, 'Code is required')
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Code may only contain letters, numbers, hyphens and underscores');

// --- per-kind create bodies (update = partial, non-empty) -------------------
const categoryCreate = z
  .object({
    name: nameField,
    code: codeField,
    description: optionalText(2000),
    defaultUsefulLifeYrs: z.coerce.number().int().min(1).max(150).nullish(),
  })
  .strict();

const typeCreate = z
  .object({
    name: nameField,
    code: codeField,
    description: optionalText(2000),
  })
  .strict();

const conditionCreate = z
  .object({
    name: nameField,
    code: codeField,
    description: optionalText(2000),
    rank: z.coerce.number().int().min(0).max(100).nullish(),
  })
  .strict();

const manufacturerCreate = z
  .object({
    name: nameField,
    website: optionalText(500),
    notes: optionalText(2000),
  })
  .strict();

// The building ontology (Category → Element Type → Subtype). Element types/categories carry a
// colour (drives canvas/sidebar/export rendering); everything carries displayOrder + active.
const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be a 6-digit hex value like #3b82f6');
const displayOrderField = z.coerce.number().int().min(0).max(1_000_000).default(0);
// Robust boolean: JSON booleans AND the string forms the admin form sends ('true'/'false'/'').
const activeField = z
  .preprocess((v) => {
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === '1' || v === 1) return true;
    if (v === 'false' || v === '0' || v === 0 || v === '' || v == null) return false;
    return v;
  }, z.boolean())
  .default(true);

const buildingCategoryCreate = z
  .object({
    name: nameField,
    code: codeField,
    color: hexColor.default('#64748b'),
    icon: optionalText(64),
    description: optionalText(2000),
    displayOrder: displayOrderField,
    active: activeField,
  })
  .strict();

// Other names this element goes by ("Lift" is also "Elevator", "EL"). Read by the AI classifier
// so a drawing's vocabulary can meet the platform's without a synonym list hardcoded in the code.
// Accepts a real array OR a comma-separated string (which is what a plain admin form posts), and
// normalizes to lowercase, trimmed, de-duplicated, non-empty.
const aliasesField = z
  .preprocess(
    (v) => {
      if (v == null || v === '') return [];
      const list = Array.isArray(v) ? v : String(v).split(',');
      const cleaned = list
        .map((item) => String(item).trim().toLowerCase())
        .filter((item) => item !== '');
      return [...new Set(cleaned)];
    },
    z.array(z.string().max(120)).max(50)
  )
  .default([]);

const buildingElementCreate = z
  .object({
    name: nameField,
    code: codeField,
    color: hexColor.default('#64748b'),
    buildingCategoryId: z.string().uuid('buildingCategoryId must be a valid UUID').nullish(),
    icon: optionalText(64),
    aliases: aliasesField,
    parentClassification: optionalText(120),
    description: optionalText(2000),
    displayOrder: displayOrderField,
    active: activeField,
  })
  .strict();

const buildingSubtypeCreate = z
  .object({
    buildingElementTypeId: z.string().uuid('A parent building element type is required'),
    name: nameField,
    code: codeField,
    description: optionalText(2000),
    displayOrder: displayOrderField,
    active: activeField,
  })
  .strict();

const byOrderThenName = [{ displayOrder: 'asc' }, { name: 'asc' }];

const partialNonEmpty = (schema) =>
  schema.partial().refine((d) => Object.keys(d).length > 0, {
    message: 'At least one field must be provided',
  });

function shape(fields) {
  return (row) => {
    if (!row) return row;
    const out = { id: row.id, isGlobal: row.companyId == null };
    for (const f of fields) out[f] = row[f] ?? null;
    out.createdAt = row.createdAt;
    out.updatedAt = row.updatedAt;
    return out;
  };
}

// kind (URL segment) → { model, key, label, createSchema, updateSchema, toApi }
export const LOOKUP_KINDS = {
  categories: {
    model: 'assetCategory',
    key: 'code',
    label: 'Asset category',
    createSchema: categoryCreate,
    updateSchema: partialNonEmpty(categoryCreate),
    toApi: shape(['name', 'code', 'description', 'defaultUsefulLifeYrs']),
  },
  types: {
    model: 'assetType',
    key: 'code',
    label: 'Asset type',
    createSchema: typeCreate,
    updateSchema: partialNonEmpty(typeCreate),
    toApi: shape(['name', 'code', 'description']),
  },
  conditions: {
    model: 'assetCondition',
    key: 'code',
    label: 'Asset condition',
    createSchema: conditionCreate,
    updateSchema: partialNonEmpty(conditionCreate),
    toApi: shape(['name', 'code', 'description', 'rank']),
  },
  manufacturers: {
    model: 'manufacturer',
    key: 'name',
    label: 'Manufacturer',
    createSchema: manufacturerCreate,
    updateSchema: partialNonEmpty(manufacturerCreate),
    toApi: shape(['name', 'website', 'notes']),
  },
  // ---- Building ontology (Category → Element Type → Subtype) ----------------
  // ONE shared classification consumed by measurements, assets, assessments, reserve funds,
  // reports and exports. All three levels ride this same generic pipeline.
  'building-categories': {
    model: 'buildingCategory',
    key: 'code',
    label: 'Building category',
    orderBy: byOrderThenName,
    createSchema: buildingCategoryCreate,
    updateSchema: partialNonEmpty(buildingCategoryCreate),
    toApi: shape(['name', 'code', 'color', 'icon', 'description', 'displayOrder', 'active']),
  },
  'building-elements': {
    model: 'buildingElementType',
    key: 'code',
    label: 'Building element type',
    orderBy: byOrderThenName,
    // Per-company overrides of a GLOBAL element type (TASK 3). The seeded ontology is shared, so
    // a tenant cannot edit those rows directly — but it can record its own display name and
    // published state against them. `fields` is the closed set an override may carry: renaming
    // and unpublishing only. Everything else about a shared element type (its code, colour,
    // category, aliases) stays platform-wide, which is what keeps AI mappings and reporting
    // consistent across companies. Ids never change, so existing measurements keep resolving.
    overrides: {
      model: 'buildingElementTypeOverride',
      refField: 'buildingElementTypeId',
      fields: ['name', 'active'],
    },
    createSchema: buildingElementCreate,
    updateSchema: partialNonEmpty(buildingElementCreate),
    toApi: shape([
      'name', 'code', 'color', 'buildingCategoryId', 'icon', 'aliases',
      'parentClassification', 'description', 'displayOrder', 'active',
    ]),
  },
  'building-element-subtypes': {
    model: 'buildingElementSubtype',
    key: 'code',
    label: 'Building element subtype',
    // Subtypes are scoped to a parent element type: uniqueness of `code` and list filtering
    // are both narrowed by this field (?parentId=<buildingElementTypeId>).
    parentField: 'buildingElementTypeId',
    orderBy: byOrderThenName,
    createSchema: buildingSubtypeCreate,
    updateSchema: partialNonEmpty(buildingSubtypeCreate),
    toApi: shape(['buildingElementTypeId', 'name', 'code', 'description', 'displayOrder', 'active']),
  },
};

export const LOOKUP_KIND_NAMES = Object.keys(LOOKUP_KINDS);
