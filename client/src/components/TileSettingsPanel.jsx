import React from 'react';
import { Settings } from 'lucide-react';
import useStore from '../store/useStore';
import { calculateArea, calculateTileRequirements } from '../utils/calculations';

const TileSettingsPanel = ({ roomId }) => {
  const { rooms, updateRoom } = useStore();
  const room = rooms.find((r) => r.id === roomId);

  if (!room) return null;

  const tileSettings = room.tileSettings || {};
  
  // Calculate tile area from tile markers
  const calculateTileArea = () => {
    if (!room.measurements?.floor || !room.calibration?.floor) return 0;
    
    const meterPerPixel = room.calibration.floor.mmPerPixel / 1000;
    let tileTotal = 0;

    room.measurements.floor.forEach((measurement) => {
      if (measurement.type === 'polygon' && measurement.isTileMarker) {
        const area = calculateArea(measurement.points, meterPerPixel);
        tileTotal += area;
      }
    });

    return tileTotal;
  };

  const tileArea = calculateTileArea();
  const requirements = calculateTileRequirements(tileArea, tileSettings) || {
    wasteArea: 0,
    areaWithWaste: 0,
    tilesNeeded: 0,
    boxesNeeded: 0
  };

  const handleSettingChange = (key, value) => {
    updateRoom(roomId, {
      tileSettings: {
        ...tileSettings,
        [key]: value,
      },
    });
  };

  return (
    <div className="p-4">
      <h3 className="font-semibold mb-3 flex items-center gap-2">
        <Settings className="w-4 h-4" />
        Tile Settings
      </h3>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium mb-1">Width (mm)</label>
            <input
              type="number"
              value={tileSettings.tileWidth || 600}
              onChange={(e) => handleSettingChange('tileWidth', parseInt(e.target.value) || 0)}
              className="w-full px-2 py-1.5 text-sm border border-input rounded bg-background focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Length (mm)</label>
            <input
              type="number"
              value={tileSettings.tileLength || 600}
              onChange={(e) => handleSettingChange('tileLength', parseInt(e.target.value) || 0)}
              className="w-full px-2 py-1.5 text-sm border border-input rounded bg-background focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">Layout Pattern</label>
          <select
            value={tileSettings.layout || 'stacked'}
            onChange={(e) => handleSettingChange('layout', e.target.value)}
            className="w-full px-2 py-1.5 text-sm border border-input rounded bg-background focus:ring-2 focus:ring-ring focus:outline-none"
          >
            <option value="stacked">Stacked</option>
            <option value="diagonal">Diagonal (+15%)</option>
            <option value="herringbone">Herringbone (+20%)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">Waste Percentage</label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="30"
              step="1"
              value={tileSettings.wastePercentage || 10}
              onChange={(e) => handleSettingChange('wastePercentage', parseInt(e.target.value))}
              className="flex-1"
            />
            <span className="text-sm font-medium w-12 text-right">
              {tileSettings.wastePercentage || 10}%
            </span>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">Tiles per Box</label>
          <input
            type="number"
            value={tileSettings.tilesPerBox || 4}
            onChange={(e) => handleSettingChange('tilesPerBox', parseInt(e.target.value) || 1)}
            className="w-full px-2 py-1.5 text-sm border border-input rounded bg-background focus:ring-2 focus:ring-ring focus:outline-none"
          />
        </div>

        <div className="border-t border-border pt-4 space-y-2">
          <h4 className="text-sm font-semibold">Calculations</h4>
          
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="text-muted-foreground">Tile Area:</div>
            <div className="font-medium text-right text-green-600">{(tileArea || 0).toFixed(2)} m²</div>
            
            <div className="text-muted-foreground">Waste ({tileSettings.wastePercentage || 10}%):</div>
            <div className="font-medium text-right">{(requirements.wasteArea || 0).toFixed(2)} m²</div>
            
            <div className="text-muted-foreground font-semibold">Total with Waste:</div>
            <div className="font-semibold text-right">{(requirements.areaWithWaste || 0).toFixed(2)} m²</div>
          </div>

          <div className="border-t border-border pt-2 mt-2 space-y-1">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Tiles Needed:</span>
              <span className="font-bold text-primary">{(requirements.tilesNeeded || 0).toLocaleString()}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Boxes Needed:</span>
              <span className="font-bold text-primary">{requirements.boxesNeeded || 0}</span>
            </div>
          </div>

          {tileArea === 0 && (
            <div className="bg-yellow-50 border border-yellow-200 rounded p-2 text-xs text-yellow-800 mt-3">
              <strong>Tip:</strong> Use the <strong>Tile Marker</strong> tool (green) to mark areas where tiles will be installed.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default TileSettingsPanel;
