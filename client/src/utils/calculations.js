export const calculateArea = (points, scale = 1) => {
  // Calculate area using Shoelace formula
  if (points.length < 3) return 0;

  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].y;
    area -= points[j].x * points[i].y;
  }
  area = Math.abs(area / 2);

  // Convert from pixels² to m² using scale factor
  return area * (scale * scale);
};

export const calculateDistance = (point1, point2) => {
  const dx = point2.x - point1.x;
  const dy = point2.y - point1.y;
  return Math.sqrt(dx * dx + dy * dy);
};

// Tile defaults — applied when a room has no explicit tileSettings yet, so the sidebar and the
// export compute the same numbers instead of silently producing NaN (root-cause fix: the panel
// previously read undefined dims when tileSettings was `{}`).
export const DEFAULT_TILE_SETTINGS = {
  tileWidth: 600, // mm
  tileLength: 600, // mm
  layout: 'stacked',
  wastePercentage: 10,
  tilesPerBox: 4,
};

export const calculateTileRequirements = (area, tileSettings = {}) => {
  const tileWidth = Number(tileSettings.tileWidth) || DEFAULT_TILE_SETTINGS.tileWidth;
  const tileLength = Number(tileSettings.tileLength) || DEFAULT_TILE_SETTINGS.tileLength;
  const layout = tileSettings.layout || DEFAULT_TILE_SETTINGS.layout;
  const wastePercentage = Number.isFinite(Number(tileSettings.wastePercentage))
    ? Number(tileSettings.wastePercentage)
    : DEFAULT_TILE_SETTINGS.wastePercentage;
  const tilesPerBox = Number(tileSettings.tilesPerBox) || DEFAULT_TILE_SETTINGS.tilesPerBox;

  const safeArea = Math.max(0, Number(area) || 0);
  const wasteArea = safeArea * (wastePercentage / 100);
  const areaWithWaste = safeArea + wasteArea;

  // Convert tile dimensions from mm to m
  const tileAreaM2 = (tileWidth * tileLength) / 1000000;
  if (!(tileAreaM2 > 0) || safeArea === 0) {
    return { tilesNeeded: 0, boxesNeeded: 0, totalArea: safeArea, wasteArea, areaWithWaste };
  }

  // Base number of tiles
  let tilesNeeded = Math.ceil(safeArea / tileAreaM2);

  // Add waste percentage
  const wasteMultiplier = 1 + wastePercentage / 100;
  tilesNeeded = Math.ceil(tilesNeeded * wasteMultiplier);

  // Layout adjustments
  if (layout === 'diagonal') {
    tilesNeeded = Math.ceil(tilesNeeded * 1.15); // 15% more for diagonal
  } else if (layout === 'herringbone') {
    tilesNeeded = Math.ceil(tilesNeeded * 1.2); // 20% more for herringbone
  }

  // Calculate boxes needed
  const boxesNeeded = Math.ceil(tilesNeeded / tilesPerBox);

  return {
    tilesNeeded,
    boxesNeeded,
    totalArea: safeArea,
    wasteArea,
    areaWithWaste,
  };
};

export const exportToCSV = (rooms, projectName) => {
  const headers = [
    'Room Name',
    'Floor Area (m²)',
    'Wall Area (m²)',
    'Total Area (m²)',
    'Tile Size (mm)',
    'Layout',
    'Waste %',
    'Tiles Needed',
    'Boxes Needed',
  ];

  const rows = rooms.map((room) => {
    const floorArea = room.floorArea || 0;
    const wallArea = room.wallArea || 0;
    const totalArea = floorArea + wallArea;
    const tileSettings = room.tileSettings || {};
    const requirements = calculateTileRequirements(totalArea, tileSettings);

    return [
      room.name,
      floorArea.toFixed(2),
      wallArea.toFixed(2),
      totalArea.toFixed(2),
      `${tileSettings.tileWidth}×${tileSettings.tileLength}`,
      tileSettings.layout,
      tileSettings.wastePercentage,
      requirements.tilesNeeded,
      requirements.boxesNeeded,
    ];
  });

  const csvContent = [
    headers.join(','),
    ...rows.map((row) => row.join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${projectName}-calculations.csv`;
  a.click();
  URL.revokeObjectURL(url);
};

export const formatArea = (area) => {
  return area.toFixed(2);
};

export const snapToPoint = (point, points, threshold = 10) => {
  for (const p of points) {
    const distance = calculateDistance(point, p);
    if (distance < threshold) {
      return p;
    }
  }
  return point;
};
