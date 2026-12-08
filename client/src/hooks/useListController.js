// ASC 3D Takeoff — list page state (pagination + search + filters + sorting).
//
// Keeps `page`, an *applied* search term (committed on submit, not per keystroke),
// arbitrary `filters` (applied immediately, e.g. a status dropdown), and an optional
// `sort` ({ sortBy, sortOrder }). `params` is ready to hand to a resource list() call;
// `deps` is the matching dependency array for useApiResource.
//
// Backward compatible: pages that pass nothing get the original page+search behaviour.

import { useMemo, useState } from 'react';

export function useListController({
  pageSize = 20,
  initialFilters = {},
  initialSort = null, // e.g. { sortBy: 'name', sortOrder: 'asc' }
} = {}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [filters, setFilters] = useState(initialFilters);
  const [sort, setSort] = useState(initialSort);

  const onSearchChange = (e) => setSearch(e.target.value);
  const onSearchSubmit = (e) => {
    e?.preventDefault?.();
    setApplied(search.trim());
    setPage(1);
  };

  // Set/clear a single filter (empty string / null / undefined removes it). Resets to
  // page 1 since the result set changes.
  const setFilter = (key, value) => {
    setFilters((prev) => {
      const next = { ...prev };
      if (value === '' || value === null || value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
    setPage(1);
  };

  // Toggle sort on a column: asc → desc → asc. Selecting a new column starts at asc.
  const toggleSort = (sortBy) => {
    setSort((prev) => {
      const order = prev?.sortBy === sortBy && prev?.sortOrder === 'asc' ? 'desc' : 'asc';
      return { sortBy, sortOrder: order };
    });
    setPage(1);
  };

  // Only include defined filter values so the query string stays clean.
  const cleanFilters = useMemo(() => {
    const out = {};
    for (const [k, v] of Object.entries(filters)) {
      if (v !== '' && v !== null && v !== undefined) out[k] = v;
    }
    return out;
  }, [filters]);

  const params = {
    page,
    pageSize,
    ...(applied ? { search: applied } : {}),
    ...cleanFilters,
    ...(sort ? { sortBy: sort.sortBy, sortOrder: sort.sortOrder } : {}),
  };

  return {
    page,
    setPage,
    search,
    applied,
    onSearchChange,
    onSearchSubmit,
    filters,
    setFilter,
    sort,
    toggleSort,
    params,
    deps: [page, applied, JSON.stringify(cleanFilters), sort?.sortBy, sort?.sortOrder],
  };
}

export default useListController;
