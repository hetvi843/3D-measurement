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

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <header className="bg-card border-b border-border px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button
              onClick={onBackToLanding}
              className="flex items-center text-muted-foreground hover:text-foreground transition-colors"
            >
              <Home className="w-5 h-5 mr-2" />
              Back
            </button>
            <div className="h-6 w-px bg-border"></div>
            <h1 className="text-xl font-semibold">{projectName}</h1>

            {/* Per-drawing workspace switcher. Each drawing owns its own rooms / measurements
                / materials / scene; switching flushes the current drawing's autosave first. */}
            {drawings.length > 0 && (
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-muted-foreground" />
                <select
                  value={activeDrawingId || ''}
                  onChange={(e) => onSwitchDrawing?.(e.target.value)}
                  className="rounded-md border border-border bg-white py-1.5 pl-2.5 pr-8 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-ring"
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
              </div>
            )}
          </div>

          <div className="flex items-center gap-4">
            <SaveStatus status={saveStatus} onRetry={onRetrySave} />
            <span className="text-sm text-muted-foreground">
              {rooms.length} {rooms.length === 1 ? 'Space' : 'Spaces'}
            </span>
          </div>
        </div>
      </header>

      {/* Navigation Tabs */}
      <nav className="bg-card border-b border-border px-6">
        <div className="flex gap-1">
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
    className={`flex items-center gap-2 px-4 py-3 border-b-2 transition-colors ${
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
