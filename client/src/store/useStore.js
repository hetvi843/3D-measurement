import { create } from 'zustand';
import { uid } from '../utils/uid';

// Default values for every per-workspace (per-drawing) field. Centralised so the initial
// state, `resetWorkspace` and `clearProject` can never drift — and so that opening/switching
// to a drawing that doesn't define one of these fields resets it to a clean default instead of
// leaking the previous project's value (Sprint 2, Task 13 — legend/boundary/calibration/mode
// isolation). Returns FRESH object copies so no two workspaces share a mutable reference.
const DEFAULT_PAINT_SETTINGS = {
  coats: 2,
  coveragePerLitre: 10,
  includeCeiling: true,
  doors: 0,
  doorArea: 1.8,
  windows: 0,
  windowArea: 1.5,
};
const DEFAULT_ROOFING_SETTINGS = { pitchMultiplier: 1.118, wastePercentage: 10 };
// Shared measurement modifiers (Tasks 6/7), one per measurement type. `enabled: false` means
// "no workspace override" — the mode then falls back to its own existing settings (roofing's
// pitch + waste, tile's waste), which is what stops this being a second place to configure the
// same thing. See utils/measurementModifier.js for the full resolution order.
const DEFAULT_MODIFIERS = {
  area: { enabled: false, factor: 1, wastePercent: 0, label: '' },
  length: { enabled: false, factor: 1, wastePercent: 0, label: '' },
  volume: { enabled: false, factor: 1, wastePercent: 0, label: '' },
  tile: { enabled: false, factor: 1, wastePercent: 0, label: '' },
  paint: { enabled: false, factor: 1, wastePercent: 0, label: '' },
  roofing: { enabled: false, factor: 1, wastePercent: 0, label: '' },
};

// Fresh copies, so no two workspaces share a mutable modifier object — the same rule the other
// per-workspace defaults above follow. Written as an explicit two-level copy rather than with
// `structuredClone`, which needs a newer browser (Chrome 98 / Safari 15.4) than this bundle's
// build target guarantees, and which runs at module scope here — an unsupported browser would
// fail to load the store at all rather than degrade.
const cloneModifiers = () =>
  Object.fromEntries(Object.entries(DEFAULT_MODIFIERS).map(([mode, modifier]) => [mode, { ...modifier }]));
const DEFAULT_TILE_SETTINGS = {
  tileWidth: 600,
  tileLength: 600,
  layout: 'stacked',
  wastePercentage: 10,
  tilesPerBox: 4,
};

function workspaceDefaults() {
  return {
    pdfPages: [],
    rooms: [],
    activeRoomId: null,
    products: [],
    activeProductId: null,
    camera: null,
    cameraMode: 'perspective',
    activeTab: 'pages',
    viewerPrefs: {},
    blueprintBoundary: null,
    measurementTool: 'select',
    measurementMode: 'area',
    areaUnit: 'm2',
    volumeHeight: 2.7,
    paintSettings: { ...DEFAULT_PAINT_SETTINGS },
    roofingSettings: { ...DEFAULT_ROOFING_SETTINGS },
    globalTileSettings: { ...DEFAULT_TILE_SETTINGS },
    modifiers: cloneModifiers(),
  };
}

const useStore = create((set, get) => ({
  // Active project (the parent object). A 3D Takeoff session is always scoped to a Project
  // that has been saved to the database — `projectId` is the DB id, set once the user
  // creates/opens a project. Drawings, rooms, measurements and exports below belong to it.
  projectId: null,
  projectName: 'Untitled Project',
  setProjectName: (name) => set({ projectName: name }),
  // Bind the takeoff session to a saved (persisted) project.
  setActiveProject: (project) =>
    set({ projectId: project?.id ?? null, projectName: project?.name ?? 'Untitled Project' }),

  // Active drawing (per-drawing isolation). Every drawing owns its own workspace: pages,
  // rooms, measurements, materials and scene. The sync layer loads/saves scoped to this id;
  // switching it swaps the whole workspace without destroying the other drawing's work.
  activeDrawingId: null,
  setActiveDrawingId: (id) => set({ activeDrawingId: id }),

  // PDF Pages
  pdfPages: [], // { id, thumbnail, pageNum, category: 'floor'|'elevation'|'roof'|'ceiling'|'siteplan'|'other', name: string }
  setPdfPages: (pages) => set({ pdfPages: pages }),
  updatePageCategory: (pageId, category) =>
    set((state) => ({
      pdfPages: state.pdfPages.map((page) =>
        page.id === pageId ? { ...page, category } : page
      ),
    })),
  updatePageName: (pageId, name) =>
    set((state) => ({
      pdfPages: state.pdfPages.map((page) =>
        page.id === pageId ? { ...page, name } : page
      ),
    })),

  // Room Cards
  rooms: [], // { id, name, floorPageId, elevationPageId, floorArea, wallArea, tileSettings, calibration, measurements }
  // Replace the whole rooms collection (used when restoring a project from the server).
  setRooms: (rooms) => set({ rooms: Array.isArray(rooms) ? rooms : [] }),
  addRoom: (room) =>
    set((state) => ({
      rooms: [...state.rooms, { id: uid(), ...room }],
    })),
  updateRoom: (roomId, updates) =>
    set((state) => ({
      rooms: state.rooms.map((room) =>
        room.id === roomId ? { ...room, ...updates } : room
      ),
    })),
  deleteRoom: (roomId) =>
    set((state) => ({
      rooms: state.rooms.filter((room) => room.id !== roomId),
    })),

  // Current active room for measurement
  activeRoomId: null,
  setActiveRoomId: (roomId) => set({ activeRoomId: roomId }),

  // Measurement tool state. `line` draws an OPEN path (a wall run) with the same interaction as
  // `polygon` — it just finishes instead of closing, and yields length instead of area.
  measurementTool: 'select', // 'select'|'rectangle'|'polygon'|'line'|'exclusion'|'calibration'|'tilemarker'|'tilepolygon'|'blueprintarea'
  setMeasurementTool: (tool) => set({ measurementTool: tool }),

  // Measurement mode — what the user is measuring. Drives which controls the workspace shows:
  // which draw tools the toolbar offers, and which summary the sidebar renders (Tile keeps the
  // full tile settings panel; Area/Volume show a generic measurement summary; Length shows the
  // length-only summary; Paint/Roofing are placeholders). Persisted per-drawing via the scene
  // viewState so a refresh restores it. Defaults to 'area' so the platform reads as a general
  // Building Assessment tool; existing tile work is untouched and reachable via Tile mode.
  measurementMode: 'area', // 'area'|'length'|'volume'|'tile'|'paint'|'roofing'
  setMeasurementMode: (mode) => set({ measurementMode: mode }),

  // Display area unit (Task 4). Areas are stored internally in m²; this only changes how
  // areas/perimeters/volumes are shown across the sidebar, export and reports. Persisted with
  // the scene so a refresh restores the user's chosen unit. 'm2' | 'ft2'.
  areaUnit: 'm2',
  setAreaUnit: (u) => set({ areaUnit: u === 'ft2' ? 'ft2' : 'm2' }),

  // Default extrusion height (metres) used by Volume mode when a space has no per-space
  // height set. Persisted alongside the scene.
  volumeHeight: 2.7,
  setVolumeHeight: (h) => set({ volumeHeight: Number(h) || 0 }),

  // Paint mode parameters (persisted per drawing via scene viewState). Wall area is derived
  // from perimeter × wall height; ceiling area from the net floor area; deductions from the
  // door/window counts × their unit areas; paint volume from coverage × coats.
  paintSettings: {
    coats: 2,
    coveragePerLitre: 10, // m² per litre per coat
    includeCeiling: true,
    doors: 0,
    doorArea: 1.8, // m² per door
    windows: 0,
    windowArea: 1.5, // m² per window
  },
  setPaintSettings: (s) =>
    set((state) => ({ paintSettings: { ...state.paintSettings, ...s } })),

  // Roofing mode parameters (persisted per drawing). Actual roof area = plan (net) area ×
  // pitch multiplier; total adds a waste allowance.
  roofingSettings: {
    pitchMultiplier: 1.118, // ~26.5° (6:12) default
    wastePercentage: 10,
  },
  setRoofingSettings: (s) =>
    set((state) => ({ roofingSettings: { ...state.roofingSettings, ...s } })),

  // Shared measurement modifiers, one per measurement type (Tasks 6/7). A modifier never changes
  // a measured figure — it produces an ADJUSTED value alongside the raw one, in the sidebar and
  // in every export. Persisted per drawing via the scene viewState.
  modifiers: cloneModifiers(),
  setModifier: (mode, patch) =>
    set((state) => ({
      modifiers: {
        ...state.modifiers,
        [mode]: { ...(state.modifiers[mode] || DEFAULT_MODIFIERS[mode]), ...patch },
      },
    })),
  setModifiers: (next) =>
    set(() => ({ modifiers: { ...cloneModifiers(), ...(next || {}) } })),

  // Blueprint boundary for AI detection (per room). The LEGEND region is no longer a user-drawn
  // object — legend detection is automatic (server-side heading + revision/title exclusion), so
  // there is no "Legend" polygon on the drawing. Legend lives only in Symbols / Knowledge / AI.
  blueprintBoundary: null, // { x, y, width, height } in canvas coordinates
  setBlueprintBoundary: (boundary) => set({ blueprintBoundary: boundary }),

  // Global tile settings (defaults)
  globalTileSettings: {
    tileWidth: 600, // mm
    tileLength: 600, // mm
    layout: 'stacked', // 'stacked'|'diagonal'|'herringbone'
    wastePercentage: 10,
    tilesPerBox: 4,
  },
  setGlobalTileSettings: (settings) =>
    set((state) => ({
      globalTileSettings: { ...state.globalTileSettings, ...settings },
    })),

  // Products catalog
  products: [], // { id, name, color, height, width, depth, type: 'carpet'|'cabinet'|'chair'|'door'|'custom' }
  // Replace the whole products collection (used when restoring a project from the server).
  setProducts: (products) => set({ products: Array.isArray(products) ? products : [] }),
  addProduct: (product) =>
    set((state) => ({
      products: [...state.products, { id: uid(), ...product }],
    })),
  updateProduct: (productId, updates) =>
    set((state) => ({
      products: state.products.map((p) =>
        p.id === productId ? { ...p, ...updates } : p
      ),
    })),
  deleteProduct: (productId) =>
    set((state) => ({
      products: state.products.filter((p) => p.id !== productId),
    })),

  // Active product for placement tool
  activeProductId: null,
  setActiveProductId: (productId) => set({ activeProductId: productId }),

  // --- 3D viewer persistence (per-drawing scene) ---------------------------
  // Camera pose for the 3D viewer: { position:[x,y,z], target:[x,y,z], zoom, mode }. Saved
  // into the drawing's scene so a refresh restores the view exactly where it was left.
  camera: null,
  setCamera: (camera) => set({ camera }),
  // Camera projection mode ('perspective' | 'orthographic').
  cameraMode: 'perspective',
  setCameraMode: (mode) => set({ cameraMode: mode }),
  // Which workspace tab was open (pages | rooms | products | measure | export).
  activeTab: 'pages',
  setActiveTab: (tab) => set({ activeTab: tab }),
  // Free-form viewer preferences (grid, labels, wireframe, …).
  viewerPrefs: {},
  setViewerPrefs: (prefs) =>
    set((state) => ({ viewerPrefs: { ...state.viewerPrefs, ...prefs } })),

  // Reset the whole per-drawing workspace to clean defaults (used when switching drawings AND
  // before hydrating a newly-opened project). Keeps the active project; the sync layer then
  // hydrates the target. Resetting EVERY workspace field (not just some) is what guarantees a
  // project/drawing never inherits the previous one's legend, boundary, mode, units or
  // settings (Task 13).
  resetWorkspace: () => set(workspaceDefaults()),

  // Clear all data (returns the takeoff to the create/open-project gate)
  clearProject: () =>
    set({
      projectId: null,
      projectName: 'Untitled Project',
      activeDrawingId: null,
      ...workspaceDefaults(),
    }),
}));

export default useStore;
