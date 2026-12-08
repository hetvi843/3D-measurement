// ASC 3D Takeoff — building ontology (Category → Element Type → Subtype).
//
// Loads the tenant's configurable building ontology from the SINGLE source of truth the Asset
// Configuration manages (`/api/asset-lookups/building-{categories,elements,element-subtypes}`) —
// global defaults plus anything the company added. This replaces the old hardcoded client
// constants: the Takeoff measurement editor, the Assets form and the export all read from here,
// so what a company configures once flows everywhere.
//
// Cached at module scope (keyed by the active company) so switching tabs/spaces doesn't refetch.
// Only ACTIVE rows are returned, sorted by displayOrder. `subtypesFor(typeId)` narrows the
// (small) subtype set client-side, so selecting an element type never triggers a new request.

import { useCallback, useEffect, useState } from 'react';
import { assetLookupsApi } from '../services/resources';
import { getCompanyId } from '../services/httpClient';

let cache = { companyId: undefined, data: null, promise: null };

const activeSorted = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .filter((r) => r.active !== false)
    .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || String(a.name).localeCompare(b.name));

async function fetchOntology() {
  const [categories, types, subtypes] = await Promise.all([
    assetLookupsApi.list('building-categories'),
    assetLookupsApi.list('building-elements'),
    assetLookupsApi.list('building-element-subtypes'),
  ]);
  return {
    categories: activeSorted(categories),
    types: activeSorted(types),
    subtypes: activeSorted(subtypes),
  };
}

function load(companyId, force = false) {
  if (!force && cache.companyId === companyId && cache.data) return Promise.resolve(cache.data);
  if (!force && cache.promise && cache.companyId === companyId) return cache.promise;
  const p = fetchOntology()
    .then((data) => {
      cache = { companyId, data, promise: null };
      return data;
    })
    .catch((err) => {
      cache = { companyId, data: null, promise: null };
      throw err;
    });
  cache = { companyId, data: null, promise: p };
  return p;
}

const EMPTY = { categories: [], types: [], subtypes: [] };

export function useBuildingElementTypes() {
  const companyId = getCompanyId();
  const [data, setData] = useState(() =>
    cache.companyId === companyId && cache.data ? cache.data : EMPTY
  );
  const [loading, setLoading] = useState(() => !(cache.companyId === companyId && cache.data));
  const [error, setError] = useState(null);

  const run = useCallback(
    (force) => {
      let cancelled = false;
      setLoading(true);
      load(companyId, force)
        .then((d) => {
          if (!cancelled) {
            setData(d);
            setError(null);
          }
        })
        .catch((e) => {
          if (!cancelled) setError(e);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    },
    [companyId]
  );

  useEffect(() => run(false), [run]);

  const refresh = useCallback(() => run(true), [run]);
  const subtypesFor = useCallback(
    (typeId) => (typeId ? data.subtypes.filter((s) => s.buildingElementTypeId === typeId) : []),
    [data.subtypes]
  );

  return {
    categories: data.categories,
    types: data.types,
    subtypes: data.subtypes,
    subtypesFor,
    loading,
    error,
    refresh,
  };
}

export default useBuildingElementTypes;
