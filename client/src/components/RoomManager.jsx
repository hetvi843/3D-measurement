import React, { useState } from 'react';
import { Plus, Trash2, Edit2, Ruler } from 'lucide-react';
import useStore from '../store/useStore';

const RoomManager = ({ onMeasure }) => {
  const { rooms, pdfPages, addRoom, updateRoom, deleteRoom, setActiveRoomId, globalTileSettings } = useStore();
  const [isCreating, setIsCreating] = useState(false);
  const [newRoom, setNewRoom] = useState({
    name: '',
    floorPageId: '',
    elevationPageId: '',
  });

  // Plan-view pages usable as a space's primary measurable surface. A ceiling / roof / site
  // plan is a horizontal plan view measured exactly like a floor plan — previously only
  // 'floor' pages were offered, so a page tagged Ceiling/Roof/Site Plan was a dead end and
  // "didn't appear" anywhere (Sprint 2, Task 7). Elevation pages stay on the elevation slot.
  const PLAN_CATEGORIES = ['floor', 'roof', 'ceiling', 'siteplan', 'other'];
  const floorPages = pdfPages.filter((p) => PLAN_CATEGORIES.includes(p.category || 'other'));
  const elevationPages = pdfPages.filter((p) => p.category === 'elevation');

  const handleCreateRoom = () => {
    if (!newRoom.name || !newRoom.floorPageId) {
      alert('Please provide a space name and select a plan page');
      return;
    }

    addRoom({
      ...newRoom,
      floorArea: 0,
      wallArea: 0,
      tileSettings: { ...globalTileSettings },
      calibration: { floor: null, elevation: null },
      measurements: { floor: [], walls: [] },
    });

    setNewRoom({ name: '', floorPageId: '', elevationPageId: '' });
    setIsCreating(false);
  };

  const handleMeasureRoom = (roomId) => {
    setActiveRoomId(roomId);
    onMeasure();
  };

  return (
    <div className="h-full overflow-auto p-3 pb-24 sm:p-6">
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="mb-1 text-xl font-bold sm:mb-2 sm:text-2xl">Space Management</h2>
            <p className="text-muted-foreground">
              Create spaces by pairing floor plans with elevation views
            </p>
          </div>
          <button
            onClick={() => setIsCreating(true)}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors"
          >
            <Plus className="w-4 h-4" />
            New Space
          </button>
        </div>

        {/* Create Room Form */}
        {isCreating && (
          <div className="bg-card border border-border rounded-lg p-4 mb-6 sm:p-6">
            <h3 className="text-lg font-semibold mb-4">Create New Space</h3>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-2">Space Name *</label>
                <input
                  type="text"
                  value={newRoom.name}
                  onChange={(e) => setNewRoom({ ...newRoom, name: e.target.value })}
                  placeholder="e.g., Lobby, Roof Deck, Unit 4B"
                  className="w-full px-4 py-2 border border-input rounded-md bg-background focus:ring-2 focus:ring-ring focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Plan Page *</label>
                  <select
                    value={newRoom.floorPageId}
                    onChange={(e) => setNewRoom({ ...newRoom, floorPageId: e.target.value })}
                    className="w-full px-4 py-2 border border-input rounded-md bg-background focus:ring-2 focus:ring-ring focus:outline-none"
                  >
                    <option value="">Select a floor / ceiling / roof / site plan page</option>
                    {floorPages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.name || `Page ${page.pageNum}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-2">Elevation (Optional)</label>
                  <select
                    value={newRoom.elevationPageId}
                    onChange={(e) => setNewRoom({ ...newRoom, elevationPageId: e.target.value })}
                    className="w-full px-4 py-2 border border-input rounded-md bg-background focus:ring-2 focus:ring-ring focus:outline-none"
                  >
                    <option value="">Select elevation page</option>
                    {elevationPages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.name || `Page ${page.pageNum}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex gap-3 justify-end">
                <button
                  onClick={() => {
                    setIsCreating(false);
                    setNewRoom({ name: '', floorPageId: '', elevationPageId: '' });
                  }}
                  className="px-4 py-2 border border-border rounded-md hover:bg-accent transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateRoom}
                  className="px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors"
                >
                  Create Space
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Room Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.map((room) => (
            <RoomCard
              key={room.id}
              room={room}
              pdfPages={pdfPages}
              onMeasure={() => handleMeasureRoom(room.id)}
              onDelete={() => {
                if (confirm(`Delete space "${room.name}"?`)) {
                  deleteRoom(room.id);
                }
              }}
            />
          ))}
        </div>

        {rooms.length === 0 && !isCreating && (
          <div className="text-center py-12 text-muted-foreground">
            <p>No spaces created yet. Click "New Space" to get started.</p>
          </div>
        )}
      </div>
    </div>
  );
};

const RoomCard = ({ room, pdfPages, onMeasure, onDelete }) => {
  const floorPage = pdfPages.find((p) => p.id === room.floorPageId);
  const elevationPage = pdfPages.find((p) => p.id === room.elevationPageId);

  return (
    <div className="bg-card border border-border rounded-lg overflow-hidden hover:shadow-lg transition-shadow">
      <div className="p-4 border-b border-border">
        <div className="flex items-start justify-between">
          <h3 className="text-lg font-semibold">{room.name}</h3>
          <button
            onClick={onDelete}
            className="text-muted-foreground hover:text-destructive transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        <div className="flex gap-2">
          {floorPage && (
            <div className="flex-1">
              <img
                src={floorPage.thumbnail}
                alt="Floor"
                className="w-full h-24 object-cover rounded border border-border"
              />
              <p className="text-xs text-muted-foreground mt-1">Floor: {floorPage.name || `Page ${floorPage.pageNum}`}</p>
            </div>
          )}
          {elevationPage && (
            <div className="flex-1">
              <img
                src={elevationPage.thumbnail}
                alt="Elevation"
                className="w-full h-24 object-cover rounded border border-border"
              />
              <p className="text-xs text-muted-foreground mt-1">Elevation: {elevationPage.name || `Page ${elevationPage.pageNum}`}</p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <span className="text-muted-foreground">Floor:</span>
            <span className="ml-1 font-medium">{room.floorArea?.toFixed(2) || 0} m²</span>
          </div>
          <div>
            <span className="text-muted-foreground">Wall:</span>
            <span className="ml-1 font-medium">{room.wallArea?.toFixed(2) || 0} m²</span>
          </div>
        </div>

        <button
          onClick={onMeasure}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors"
        >
          <Ruler className="w-4 h-4" />
          Measure
        </button>
      </div>
    </div>
  );
};

export default RoomManager;
