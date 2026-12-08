# 3D Model Feature - User Guide

## Overview

The 3D Model feature allows you to visualize your floor plan measurements in a three-dimensional view with interactive controls.

## How to Use

### 1. Prerequisites

Before generating a 3D model, you need:
- ✅ Calibrated scale (use the Ruler tool on Floor view)
- ✅ At least one measurement on the floor plan (polygon or rectangle)

### 2. Accessing 3D View

1. Go to the **Measure** tab
2. Select a room that has measurements
3. Click the **3D Model** button (next to Floor and Elevation tabs)

### 3. Generating the Model

1. You'll see a "Generate 3D Model" button
2. Click it and wait ~1.5 seconds for generation
3. The 3D model will appear with your floor plan converted to 3D

### 4. 3D Controls

**Mouse Controls:**
- 🖱️ **Left Click + Drag**: Rotate the camera around the model
- 🖱️ **Right Click + Drag**: Pan/move the view
- ⚙️ **Scroll Wheel**: Zoom in/out

**Buttons:**
- **Regenerate**: Click to go back and regenerate the model
- **Floor/Elevation/3D Model tabs**: Switch between different views

### 5. What You'll See

The 3D model includes:
- **Floor**: Your measured floor area with accurate dimensions
- **Walls**: Automatically extruded from floor perimeter (2.5m default height)
- **Room Label**: Floating above the room showing the name
- **Grid**: Reference grid for scale (1m squares)
- **Lighting**: Realistic shadows and lighting

## Technical Details

### How It Works

1. **Polygon Conversion**: Your 2D floor measurements (polygons) are converted to 3D shapes
2. **Wall Extrusion**: The perimeter of each polygon is automatically extruded vertically
3. **Calibration**: Uses your calibration data to ensure accurate 3D scaling
4. **Real-time Rendering**: Three.js renders the model with interactive controls

### Default Settings

- **Wall Height**: 2.5 meters (8.2 feet)
- **Wall Thickness**: 0.1 meters (10cm)
- **Floor Color**: Light gray (#d4d4d8)
- **Wall Color**: Slightly darker gray (#e4e4e7)
- **Grid Size**: 1 meter squares

## Future Enhancements (Planned)

### Phase 2 Features:
- [ ] **Custom Wall Heights**: Set different heights per wall
- [ ] **Tile Texture Mapping**: Apply actual tile textures to surfaces
- [ ] **3D Tile Area Selection**: Click walls/floors to define tile zones in 3D
- [ ] **Door/Window Openings**: Automatically detect and create openings
- [ ] **Multiple Rooms**: View multiple rooms together
- [ ] **Export 3D Model**: Export as OBJ, STL, or GLTF format
- [ ] **VR Mode**: View in virtual reality
- [ ] **Measurements in 3D**: Show dimensions directly on the 3D model
- [ ] **Material Library**: Choose different materials for walls/floors
- [ ] **Lighting Controls**: Adjust time of day and lighting

### Phase 3 Features:
- [ ] **Elevation Data Integration**: Use elevation views for accurate wall heights
- [ ] **Furniture Placement**: Add furniture and fixtures
- [ ] **Cost Estimation in 3D**: Visual cost breakdown
- [ ] **Animation**: Walkthrough animation
- [ ] **Collaboration**: Share 3D view with clients

## Troubleshooting

### "Calibration required before generating 3D view"
**Solution**: Go to Floor view, click the Ruler tool, and calibrate the scale first.

### "No measurements found"
**Solution**: Go to Floor view and add at least one measurement using Rectangle or Polygon tools.

### Model looks wrong or distorted
**Solution**: 
- Check your calibration is correct
- Ensure measurements are accurate
- Try regenerating the model

### Performance issues / Laggy
**Solution**: 
- Close other tabs
- Reduce browser zoom
- Use a modern browser (Chrome, Edge, Firefox)

### Black screen or nothing loads
**Solution**:
- Check browser console for errors (F12)
- Ensure WebGL is supported (visit: get.webgl.org)
- Update graphics drivers

## Technical Requirements

- **Browser**: Modern browser with WebGL support
- **WebGL**: Version 2.0 or higher
- **RAM**: Recommended 4GB+ for large models
- **Graphics**: Dedicated GPU recommended for best performance

## Tips for Best Results

1. **Accurate Calibration**: Take time to calibrate precisely
2. **Clean Measurements**: Remove overlapping or duplicate polygons
3. **Close Polygons**: Ensure all polygons are properly closed
4. **Regular Shapes**: Simple shapes render faster and cleaner
5. **Check Scale**: Verify dimensions look reasonable before generating

## Examples

### Simple Rectangular Room
1. Measure a rectangular bathroom: 3m × 2.5m
2. Generate 3D model
3. See a box with 2.5m high walls

### L-Shaped Room
1. Use polygon tool to outline L-shape
2. Calibrate scale
3. Generate 3D model
4. See accurate L-shaped room in 3D

### Multiple Areas
1. Measure main area and separate zones
2. Generate shows all areas with shared walls

---

## Keyboard Shortcuts (Coming Soon)

- `R` - Reset camera view
- `G` - Toggle grid
- `T` - Top-down view
- `F` - Front view
- `S` - Side view
- `Space` - Toggle rotation

---

**Current Version**: 1.0
**Last Updated**: December 2025
**Status**: ✅ Live and Functional
