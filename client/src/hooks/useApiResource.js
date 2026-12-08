// ASC 3D Takeoff — generic data-fetching hook.
//
// Wraps an async fetcher in the standard { data, loading, error, reload } lifecycle so
// every page gets consistent loading/error/empty handling. Guards against setting state
// after unmount and exposes a stable `reload` for retry buttons.

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * @param {() => Promise<any>} fetcher  async function returning the data
 * @param {Array} deps                  dependency list — refetches when these change
 */
export function useApiResource(fetcher, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const mounted = useRef(true);

  // The fetcher identity usually changes every render (inline arrow); pin it per-deps.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fetcher, deps);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await run();
      if (mounted.current) setData(result);
    } catch (err) {
      if (mounted.current) setError(err);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [run]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  return { data, loading, error, reload: load };
}

export default useApiResource;
