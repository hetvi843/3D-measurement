// ASC 3D Takeoff — the measurement tool flow (Create/Open Project → Restore → Workspace).
//
// Product direction: Projects are the parent object. Before the tool opens, the user must
// have an active project saved in the database (CreateProjectGate). The session is then
// scoped to that project (store.projectId) and the entire takeoff document is persisted to
// and restored from the server (useTakeoffSync) — drawings, rooms, measurements, exports
// all belong to the project and survive a refresh.
//
// Two ways in:
//   • /takeoff                    → create-project gate (unless one is active)
//   • /takeoff?projectId=<uuid>   → open an existing project (from its detail page)
//
// Full-screen experience with its own chrome, so it renders OUTSIDE the AppShell.

import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, AlertTriangle } from 'lucide-react';
import useStore from '../store/useStore';
import useTenantStore from '../store/useTenantStore';
import { projectsApi } from '../services/resources';
import { useTakeoffSync, setActiveDrawingPointer } from '../hooks/useTakeoffSync';
import { perfMark } from '../utils/perf';
import CreateProjectGate from './CreateProjectGate';
import Landing from './Landing';
import ProjectWorkspace from './ProjectWorkspace';

export default function TakeoffApp() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedProjectId = searchParams.get('projectId');
  const requestedDrawingId = searchParams.get('drawingId');

  const projectId = useStore((s) => s.projectId);
  const pdfPages = useStore((s) => s.pdfPages);
  const setActiveProject = useStore((s) => s.setActiveProject);
  const setProjectName = useStore((s) => s.setProjectName);

  const [currentView, setCurrentView] = useState('landing');
  const [openingError, setOpeningError] = useState(null);
  const [adoptingCompany, setAdoptingCompany] = useState(false);
  const autoOpenedRef = useRef(false);
  const adoptTriedRef = useRef(false);

  // Server-backed persistence: hydrate on open + debounced autosave throughout. Per-drawing
  // isolation: the sync layer tracks the active drawing and exposes a switcher.
  // Persistence, incl. unload-safe "save on exit" (refresh / tab close / browser close / in-app
  // navigation away), is owned entirely by useTakeoffSync — see its exit-listener effect.
  const { status, loaded, loadError, retry, uploadDrawing, drawings, activeDrawingId, switchDrawing } =
    useTakeoffSync(projectId);

  // P1 — cross-company open. A SUPER_ADMIN acts within ONE selected company at a time, so
  // opening a project owned by another company 404s ("couldn't load this project"). When a
  // load fails, resolve the project's owning company; if it differs from the selected one,
  // adopt it and retry — so any project opens regardless of the current selection (deep links,
  // company switches, bookmarks). Tried at most once per project (no loops); a genuine 404
  // (missing project / non-super-admin) falls through to the normal error screen.
  useEffect(() => {
    adoptTriedRef.current = false;
  }, [requestedProjectId]);
  useEffect(() => {
    if (!loadError || !projectId || adoptTriedRef.current) return;
    adoptTriedRef.current = true;
    setAdoptingCompany(true);
    projectsApi
      .resolveTenant(projectId)
      .then((info) => {
        const current = useTenantStore.getState().selectedCompanyId;
        if (info?.companyId && info.companyId !== current) {
          useTenantStore.getState().selectCompany(info.companyId);
          retry(); // reload the takeoff now that the correct company is selected
        }
      })
      .catch(() => {
        /* not found / not permitted — leave the normal error screen */
      })
      .finally(() => setAdoptingCompany(false));
  }, [loadError, projectId, retry]);

  // Which project the URL is pointing at drives EVERYTHING (Sprint 2 navigation rework):
  //   • bare /takeoff (no ?projectId)   → the Create/Open chooser (never auto-resumes a
  //     previous session, so entering from the sidebar always offers the gate).
  //   • /takeoff?projectId=<uuid>       → open that project; the param STAYS in the URL so a
  //     refresh restores the same project instead of dropping back to the gate.
  //
  // Key perf property: we bind `projectId` in the store IMMEDIATELY from the URL param so
  // `useTakeoffSync` starts hydrating right away and the shell renders — instead of blocking
  // the whole UI behind `projectsApi.get`. The full project record is only needed for the
  // display name, so it's fetched in the BACKGROUND (in parallel with the takeoff hydrate).
  useEffect(() => {
    if (!requestedProjectId) return undefined;
    if (projectId === requestedProjectId) {
      // Already in this project: honor a requested drawing by switching to it, then drop just
      // the drawingId param (keep projectId so a refresh stays on this project).
      if (requestedDrawingId && requestedDrawingId !== activeDrawingId) {
        switchDrawing(requestedDrawingId);
      }
      if (requestedDrawingId) setSearchParams({ projectId: requestedProjectId }, { replace: true });
      return undefined;
    }
    // Pre-set the target drawing BEFORE opening so the sync layer hydrates the right one.
    if (requestedDrawingId) setActiveDrawingPointer(requestedProjectId, requestedDrawingId);

    // Bind the active project id NOW (non-blocking). This unblocks useTakeoffSync and the
    // shell render on the very next commit. Keep ?projectId in the URL (drop only drawingId).
    setActiveProject({ id: requestedProjectId });
    if (requestedDrawingId) setSearchParams({ projectId: requestedProjectId }, { replace: true });
    setOpeningError(null);

    // Background: fetch the project record just to fill in the real name (best-effort — the
    // takeoff load already handles a missing/foreign project via its own load-error screen).
    // Guard the update on the CURRENT active project (read fresh from the store) rather than
    // this effect's lifecycle: binding projectId above re-runs the effect, so a cancel flag
    // would wrongly discard the result. The store check also prevents a late response for a
    // previously-opened project from overwriting the name after the user opened another one.
    const endGet = perfMark('projectsApi.get (background name)');
    projectsApi
      .get(requestedProjectId)
      .then((project) => {
        endGet();
        if (project?.name && useStore.getState().projectId === project.id) {
          setProjectName(project.name);
        }
      })
      .catch(() => {
        endGet('failed');
      });
    return undefined;
  }, [
    requestedProjectId,
    requestedDrawingId,
    projectId,
    activeDrawingId,
    switchDrawing,
    setActiveProject,
    setProjectName,
    setSearchParams,
  ]);

  // After a successful restore, jump straight to the workspace if there are drawings.
  useEffect(() => {
    autoOpenedRef.current = false;
  }, [projectId]);
  useEffect(() => {
    if (loaded && pdfPages.length > 0 && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      setCurrentView('workspace');
    }
  }, [loaded, pdfPages.length]);

  // Bare /takeoff (no project selected in the URL) → always show the Create/Open chooser.
  // Opening or creating a project from the gate sets ?projectId, which shows the workspace and
  // survives a refresh. This is why entering from the sidebar never auto-resumes a session.
  if (!requestedProjectId) {
    return (
      <div className="h-full overflow-auto bg-background">
        {openingError && (
          <div className="bg-red-50 px-4 py-2 text-center text-sm text-red-700">{openingError}</div>
        )}
        <CreateProjectGate
          onReady={(project) => {
            setCurrentView('landing');
            if (project?.id) setSearchParams({ projectId: project.id });
          }}
        />
      </div>
    );
  }

  // A deep-link open is pending only for the SINGLE render between mount and the effect above
  // binding `projectId`. This guard keeps that one frame from flashing the gate.
  const openPending = projectId !== requestedProjectId && !openingError;
  if (openPending) {
    return <FullScreenLoader label="Opening project…" />;
  }

  // Restore failed — offer a retry rather than risk overwriting saved work. While we're
  // resolving/adopting the project's owning company (P1 cross-company open), show the loader
  // instead of the error so a same-session recovery never flashes an error screen.
  if (loadError && !adoptingCompany) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-background px-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Couldn’t load this project</h1>
          <p className="mt-1 text-sm text-slate-500">
            We couldn’t restore your saved takeoff. Autosave is paused so nothing is overwritten.
          </p>
        </div>
        <button
          type="button"
          onClick={retry}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Try again
        </button>
      </div>
    );
  }

  // Restoring the saved document.
  if (!loaded) {
    return <FullScreenLoader label="Restoring your takeoff…" />;
  }

  return (
    <div className="h-full bg-background">
      {currentView === 'landing' || pdfPages.length === 0 ? (
        <Landing
          onProjectStart={() => setCurrentView('workspace')}
          onUploadDrawing={uploadDrawing}
          saveStatus={status}
          onRetrySave={retry}
          drawings={drawings}
          activeDrawingId={activeDrawingId}
          onOpenDrawing={async (id) => {
            if (id && id !== activeDrawingId) await switchDrawing(id);
            setCurrentView('workspace');
          }}
        />
      ) : (
        <ProjectWorkspace
          onBackToLanding={() => setCurrentView('landing')}
          saveStatus={status}
          onRetrySave={retry}
          drawings={drawings}
          activeDrawingId={activeDrawingId}
          onSwitchDrawing={switchDrawing}
        />
      )}
    </div>
  );
}

function FullScreenLoader({ label }) {
  return (
    <div className="flex h-full items-center justify-center bg-background text-slate-500">
      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
      {label}
    </div>
  );
}
