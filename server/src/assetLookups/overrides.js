// ASC 3D Takeoff — per-company overrides of a GLOBAL lookup row (TASK 3).
//
// The seeded building ontology is shared: those rows have companyId = NULL and are read-only to a
// tenant, because editing one would rewrite every other company's vocabulary. A company still
// needs to call a Door an "Exterior Door", or to stop offering an element it never assesses.
//
// An override records only that difference — a display name, a published flag — against the
// element type's OWN id. Nothing is copied and no id changes, so every measurement, asset, AI
// mapping and report that already points at that element type keeps pointing at it.
//
// This is the ONE implementation of that merge. Both readers of the ontology use it — the
// Asset Configuration API (AssetLookupService) and the AI pipeline (AiRepository.loadOntology) —
// so an element renamed or unpublished in Settings reads the same way everywhere.
//
// `cfg` is a kind's `overrides` descriptor from lookup.config.js:
//   { model, refField, fields }

/** A NULL override field means "inherit" — only the fields a company actually changed win. */
export function applyOverride(cfg, row, override) {
  if (!override) return row;
  const merged = { ...row };
  let changed = false;
  for (const field of cfg.fields) {
    if (override[field] != null) {
      merged[field] = override[field];
      changed = true;
    }
  }
  // Lets the admin UI show WHICH shared rows this company has adjusted.
  return changed ? { ...merged, isOverridden: true } : row;
}

/**
 * Merge each row's override (if any) over the row. No-op when the kind has no overrides, for an
 * unscoped (super-admin) session — which manages the global rows themselves and must see their
 * platform values — and for a tenant that has overridden nothing.
 */
export async function withOverrides(repo, context, cfg, rows) {
  if (!cfg || !context?.isScoped || rows.length === 0) return rows;
  const overrides = await repo.list(context, cfg.model, {
    where: { [cfg.refField]: { in: rows.map((r) => r.id) } },
  });
  if (!overrides.length) return rows;
  const byRef = new Map(overrides.map((o) => [o[cfg.refField], o]));
  return rows.map((row) => applyOverride(cfg, row, byRef.get(row.id)));
}

export default withOverrides;
