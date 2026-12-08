// ASC 3D Takeoff — tenant (company) selection store.
//
// Global client state (Zustand) for the company a SUPER_ADMIN is acting within. A super
// admin has no owning company, so tenant-scoped writes require an X-Company-Id header
// (see resolveTenant on the backend). This store is the single source of truth for that
// selection; it persists to localStorage and keeps the shared httpClient in sync so the
// header is attached to every request automatically.
//
// Ordinary users never use this — their company comes from their JWT — so the selection
// stays cleared and no header is sent.

import { create } from 'zustand';
import { setCompanyId } from '../services/httpClient';

const STORAGE_KEY = 'asc.companyId';

function readPersisted() {
  try {
    return localStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function persist(id) {
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable (private mode) — in-memory selection still works */
  }
}

// Seed the httpClient from any persisted selection BEFORE the first request fires (e.g. a
// hard refresh that restores the session): the header is then correct immediately.
const initialSelected = readPersisted();
setCompanyId(initialSelected);

const useTenantStore = create((set, get) => ({
  // 'idle' | 'loading' | 'ready' | 'needs-selection' | 'empty' | 'error'
  status: 'idle',
  companies: [],
  selectedCompanyId: initialSelected,
  error: null,

  setStatus: (status) => set({ status }),
  setError: (error) => set({ error, status: 'error' }),
  setCompanies: (companies) => set({ companies: Array.isArray(companies) ? companies : [] }),

  // Choose the active company: persist it, sync the httpClient header, mark ready.
  selectCompany: (id) => {
    persist(id);
    setCompanyId(id);
    set({ selectedCompanyId: id, status: 'ready' });
  },

  // Clear all tenant selection (ordinary users / logout). No header is sent afterwards.
  reset: () => {
    persist(null);
    setCompanyId(null);
    set({ companies: [], selectedCompanyId: null, status: 'ready', error: null });
  },

  selectedCompany: () => {
    const { companies, selectedCompanyId } = get();
    return companies.find((c) => c.id === selectedCompanyId) || null;
  },
}));

export default useTenantStore;
