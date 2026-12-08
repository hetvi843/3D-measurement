import React from 'react';
import { Home, Settings, FileText, Download, Package, Layers } from 'lucide-react';
import useStore from '../store/useStore';
import PageManager from './PageManager';
import RoomManager from './RoomManager';
import MeasurementCanvas from './MeasurementCanvas';
import ExportPanel from './ExportPanel';
import ProductsPanel from './ProductsPanel';
import SaveStatus from './takeoff/SaveStatus';

const ProjectWorkspace = ({
  onBackToLanding,
  saveStatus,
  onRetrySave,
  drawings = [],
  activeDrawingId = null,
  onSwitchDrawing,
}) => {
  const { projectName, rooms, activeRoomId, activeTab, setActiveTab } = useStore();
  // The active drawing carries its owning building (Company → Project → Building → Drawing) —
  // passed to the canvas so a measurement can be turned into an asset with the full hierarchy.
  const activeDrawing = drawings.find((d) => d.id === activeDrawingId) || null;

  const drawingSelect = (
    <select
      value={activeDrawingId || ''}
      onChange={(e) => onSwitchDrawing?.(e.target.value)}
      className="w-full min-w-0 max-w-full truncate rounded-md border border-border bg-white py-1.5 pl-2.5 pr-8 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring md:w-auto md:max-w-xs"
      title="Switch drawing"
    >
      {drawings.map((d) => (
        <option key={d.id} value={d.id}>
          {d.building?.name ? `${d.building.name} — ` : ''}
          {d.name}
          {d.pageCount ? ` · ${d.pageCount}p` : ''}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex h-full flex-col">
      {/* Header — one row on desktop; on phones the drawing switcher drops to its own
          full-width row and the project name truncates instead of wrapping. */}
      <header className="bg-card border-b border-border px-3 py-2.5 sm:px-6 sm:py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
            <button
              onClick={onBackToLanding}
              className="flex shrink-0 items-center rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground sm:p-0"
              aria-label="Back"
            >
              <Home className="h-5 w-5 sm:mr-2" />
              <span className="hidden sm:inline">Back</span>
            </button>
            <div className="hidden h-6 w-px shrink-0 bg-border sm:block"></div>
            <h1 className="min-w-0 truncate text-base font-semibold sm:text-xl" title={projectName}>
              {projectName}
            </h1>

            {/* Per-drawing workspace switcher. Each drawing owns its own rooms / measurements
                / materials / scene; switching flushes the current drawing's autosave first. */}
            {drawings.length > 0 && (
              <div className="hidden min-w-0 items-center gap-2 md:flex">
                <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
                {drawingSelect}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            <SaveStatus status={saveStatus} onRetry={onRetrySave} />
            <span className="whitespace-nowrap text-xs text-muted-foreground sm:text-sm">
              {rooms.length} {rooms.length === 1 ? 'Space' : 'Spaces'}
            </span>
          </div>

          {drawings.length > 0 && (
            <div className="flex w-full min-w-0 items-center gap-2 md:hidden">
              <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
              {drawingSelect}
            </div>
          )}
        </div>
      </header>

      {/* Navigation Tabs */}
      {/* Tabs scroll sideways on phones rather than being clipped. */}
      <nav className="bg-card border-b border-border px-1 sm:px-6">
        <div className="scrollbar-none flex gap-1 overflow-x-auto">
          <TabButton
            active={activeTab === 'pages'}
            onClick={() => setActiveTab('pages')}
            icon={<FileText className="w-4 h-4" />}
            label="Pages"
          />
          <TabButton
            active={activeTab === 'rooms'}
            onClick={() => setActiveTab('rooms')}
            icon={<Settings className="w-4 h-4" />}
            label="Spaces"
          />
          <TabButton
            active={activeTab === 'products'}
            onClick={() => setActiveTab('products')}
            icon={<Package className="w-4 h-4" />}
            label="Products"
          />
          <TabButton
            active={activeTab === 'measure'}
            onClick={() => setActiveTab('measure')}
            icon={<Settings className="w-4 h-4" />}
            label="Measure"
            disabled={!activeRoomId}
          />
          <TabButton
            active={activeTab === 'export'}
            onClick={() => setActiveTab('export')}
            icon={<Download className="w-4 h-4" />}
            label="Export"
          />
        </div>
      </nav>

      {/* Main Content. `measure` needs an active room; if a restored session lands on it
          without one (e.g. the room was deleted), fall back to the rooms list so the panel
          is never blank. */}
      <main className="flex-1 overflow-hidden">
        {/* The drawing is what carries the ORIGINAL filename and the source PDF — the two things
            the page cards and the preview need to stop saying "Page 1" over a blurred thumbnail. */}
        {activeTab === 'pages' && <PageManager drawing={activeDrawing} />}
        {(activeTab === 'rooms' || (activeTab === 'measure' && !activeRoomId)) && (
          <RoomManager onMeasure={() => setActiveTab('measure')} />
        )}
        {activeTab === 'products' && <ProductsPanel />}
        {activeTab === 'measure' && activeRoomId && <MeasurementCanvas activeDrawing={activeDrawing} />}
        {activeTab === 'export' && <ExportPanel />}
      </main>
    </div>
  );
};

const TabButton = ({ active, onClick, icon, label, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors sm:gap-2 sm:px-4 sm:py-3 sm:text-base ${
      active
        ? 'border-primary text-primary'
        : 'border-transparent text-muted-foreground hover:text-foreground'
    } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
  >
    {icon}
    <span className="font-medium">{label}</span>
  </button>
);

export default ProjectWorkspace;
