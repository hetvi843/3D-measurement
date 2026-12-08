import React, { useRef, useState, useMemo, useEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Grid, PerspectiveCamera, Text } from '@react-three/drei';
import * as THREE from 'three';
import useStore from '../store/useStore';

// Persist + restore the 3D viewer camera (position / target / zoom) into the drawing's scene
// so a refresh reopens the workspace exactly where the user left off (Sprint 2). Rendered
// INSIDE the Canvas so it can reach the live camera + OrbitControls via useThree().
const ViewerCameraPersistence = () => {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const setCamera = useStore((s) => s.setCamera);
  const restoredRef = useRef(false);
  const timerRef = useRef(null);

  // Restore the saved pose once, as soon as OrbitControls registers itself.
  useEffect(() => {
    if (restoredRef.current || !controls || !camera) return;
    const saved = useStore.getState().camera;
    if (saved) {
      const { position: p, target: t, zoom } = saved;
      if (Array.isArray(p) && p.length === 3) camera.position.set(p[0], p[1], p[2]);
      if (Array.isArray(t) && t.length === 3 && controls.target) {
        controls.target.set(t[0], t[1], t[2]);
      }
      if (typeof zoom === 'number' && Number.isFinite(zoom)) {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
      }
      controls.update?.();
    }
    restoredRef.current = true;
  }, [controls, camera]);

  // Save the pose (debounced) whenever the user orbits / pans / zooms.
  useEffect(() => {
    if (!controls) return undefined;
    const onChange = () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCamera({
          position: camera.position.toArray(),
          target: controls.target ? controls.target.toArray() : [0, 0, 0],
          zoom: camera.zoom,
          mode: 'perspective',
        });
      }, 400);
    };
    controls.addEventListener?.('change', onChange);
    return () => {
      controls.removeEventListener?.('change', onChange);
      clearTimeout(timerRef.current);
    };
  }, [controls, camera, setCamera]);

  return null;
};

const Room3DModel = ({ measurements, calibrationData, roomName, tileMarkers, productMarkers, paintMarkers, wallPaintMarkers, wallHeight = 2.5, wallPaintsData = [], wallTilesData = [], wallWindowsData = [], wallProductsData = [] }) => {
  if (!measurements || measurements.length === 0 || !calibrationData) {
    return null;
  }

  const meterPerPixel = calibrationData.mmPerPixel / 1000;

  // Calculate center point for proper positioning
  const centerPoint = useMemo(() => {
    if (measurements.length === 0) return { x: 0, z: 0 };
    
    let sumX = 0, sumZ = 0, count = 0;
    measurements.forEach((measurement) => {
      if (measurement.type === 'polygon' && !measurement.isExclusion) {
        measurement.points.forEach(p => {
          sumX += p.x * meterPerPixel;
          sumZ += p.y * meterPerPixel;
          count++;
        });
      }
    });
    
    return { x: sumX / count, z: sumZ / count };
  }, [measurements, meterPerPixel]);

  // Calculate bounding box for unified floor
  const floorBounds = useMemo(() => {
    if (measurements.length === 0) return null;
    
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    
    measurements.forEach((measurement) => {
      if (measurement.type === 'polygon' && !measurement.isExclusion) {
        measurement.points.forEach(p => {
          const x = (p.x * meterPerPixel) - centerPoint.x;
          const z = (p.y * meterPerPixel) - centerPoint.z;
          minX = Math.min(minX, x);
          minZ = Math.min(minZ, z);
          maxX = Math.max(maxX, x);
          maxZ = Math.max(maxZ, z);
        });
      }
    });
    
    return { minX, minZ, maxX, maxZ };
  }, [measurements, meterPerPixel, centerPoint]);

  // Create walls by collecting all edges from all rooms
  const wallsData = useMemo(() => {
    const walls = [];
    const wallThickness = 0.15;

    measurements.forEach((measurement) => {
      if (measurement.type === 'polygon' && !measurement.isExclusion) {
        const points = measurement.points;
        const hiddenWalls = measurement.hiddenWalls || [];

        // Create wall segments for each edge
        for (let i = 0; i < points.length; i++) {
          // Skip this edge if it's marked as hidden
          if (hiddenWalls.includes(i)) {
            continue;
          }

          const start = points[i];
          const end = points[(i + 1) % points.length];

          const startX = (start.x * meterPerPixel) - centerPoint.x;
          const startZ = (start.y * meterPerPixel) - centerPoint.z;
          const endX = (end.x * meterPerPixel) - centerPoint.x;
          const endZ = (end.y * meterPerPixel) - centerPoint.z;

          const length = Math.sqrt(
            Math.pow(endX - startX, 2) + Math.pow(endZ - startZ, 2)
          );
          
          const midX = (startX + endX) / 2;
          const midZ = (startZ + endZ) / 2;
          const angle = Math.atan2(endZ - startZ, endX - startX);

          walls.push({
            length,
            midX,
            midZ,
            angle,
            height: wallHeight,
            thickness: wallThickness,
            measurementId: measurement.id, // Track which measurement this wall belongs to
            wallIndex: i, // Track which edge index this wall is
          });
        }
      }
    });

    return walls;
  }, [measurements, meterPerPixel, centerPoint, wallHeight]);

  // Create tile markers for 3D visualization with extrusion
  const tilesData = useMemo(() => {
    if (!tileMarkers || tileMarkers.length === 0) return [];
    
    const tiles = [];

    tileMarkers.forEach((marker) => {
      if (marker.type === 'polygon') {
        const points = marker.points.map(
          (p) => new THREE.Vector2(
            (p.x * meterPerPixel) - centerPoint.x, 
            -((p.y * meterPerPixel) - centerPoint.z) // Negate Z to flip vertically
          )
        );
        const shape = new THREE.Shape(points);
        
        // Create extruded geometry for 3D tiles
        const extrudeSettings = {
          steps: 1,
          depth: 0.01, // 10mm thick tiles
          bevelEnabled: false,
        };
        
        tiles.push({ shape, extrudeSettings });
      }
    });

    return tiles;
  }, [tileMarkers, meterPerPixel, centerPoint]);

  // Create product markers for 3D visualization (boxes)
  const productsData = useMemo(() => {
    if (!productMarkers || productMarkers.length === 0) return [];
    
    const products = [];

    productMarkers.forEach((marker) => {
      if (marker.type === 'polygon' && marker.points.length >= 3) {
        // Calculate bounding box for the product
        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
        
        marker.points.forEach(p => {
          const x = (p.x * meterPerPixel) - centerPoint.x;
          const z = (p.y * meterPerPixel) - centerPoint.z;
          minX = Math.min(minX, x);
          minZ = Math.min(minZ, z);
          maxX = Math.max(maxX, x);
          maxZ = Math.max(maxZ, z);
        });
        
        const width = maxX - minX;
        const depth = maxZ - minZ;
        const height = marker.productHeight || 1.0;
        const centerX = (minX + maxX) / 2;
        const centerZ = (minZ + maxZ) / 2;
        
        products.push({
          width,
          depth,
          height,
          centerX,
          centerZ,
          color: marker.productColor || '#8b5cf6',
          name: marker.roomName || marker.productName || 'Product',
        });
      }
    });

    return products;
  }, [productMarkers, meterPerPixel, centerPoint]);

  // Create paint area markers for 3D visualization (colored floor areas)
  const paintData = useMemo(() => {
    if (!paintMarkers || paintMarkers.length === 0) return [];
    
    const paints = [];

    paintMarkers.forEach((marker) => {
      if (marker.type === 'polygon') {
        const points = marker.points.map(
          (p) => new THREE.Vector2(
            (p.x * meterPerPixel) - centerPoint.x, 
            -((p.y * meterPerPixel) - centerPoint.z)
          )
        );
        const shape = new THREE.Shape(points);
        
        paints.push({ 
          shape, 
          color: marker.paintColor || '#ef4444',
          name: marker.roomName || 'Paint Area'
        });
      }
    });

    return paints;
  }, [paintMarkers, meterPerPixel, centerPoint]);

  // Create wall paint data (paint areas placed on elevation view)
  const wallPaintData = useMemo(() => {
    if (!wallPaintMarkers || wallPaintMarkers.length === 0) return [];
    
    const wallPaints = [];

    wallPaintMarkers.forEach((marker) => {
      if (marker.type === 'polygon' && marker.points.length >= 3) {
        // For wall paint, we'll create rectangles on walls
        // Calculate bounding box
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        
        marker.points.forEach(p => {
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        });
        
        // Convert to meters using calibration
        const width = (maxX - minX) * meterPerPixel;
        const height = (maxY - minY) * meterPerPixel;
        
        wallPaints.push({
          width,
          height,
          color: marker.paintColor || '#ef4444',
          name: marker.roomName || 'Wall Paint',
          // Store relative position (0-1) for placement on walls
          relativeX: 0.5, // center of wall
          relativeY: height / 2 / wallHeight, // position from floor
        });
      }
    });

    return wallPaints;
  }, [wallPaintMarkers, meterPerPixel, wallHeight]);

  return (
    <group position={[0, 0, 0]}>
      {/* Unified Floor - single large floor covering entire building */}
      {floorBounds && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[
          (floorBounds.minX + floorBounds.maxX) / 2,
          0,
          (floorBounds.minZ + floorBounds.maxZ) / 2
        ]} receiveShadow>
          <planeGeometry 
            args={[
              floorBounds.maxX - floorBounds.minX + 2, // Add 2m padding
              floorBounds.maxZ - floorBounds.minZ + 2
            ]} 
          />
          <meshStandardMaterial 
            color="#a8a8a8" 
            side={THREE.DoubleSide}
            roughness={0.9}
            metalness={0.1}
          />
        </mesh>
      )}

      {/* Walls - all room boundaries become walls */}
      {wallsData.map((wall, index) => {
        // Find wall paints specifically for this wall by matching measurementId and wallIndex
        const paintsForThisWall = wallPaintsData.filter(p => 
          p.measurementId === wall.measurementId && p.wallIndex === wall.wallIndex
        );
        
        return (
          <group key={`wall-group-${index}`}>
            {/* Base wall */}
            <mesh
              position={[wall.midX, wall.height / 2, wall.midZ]}
              rotation={[0, wall.angle, 0]}
              castShadow
              receiveShadow
            >
              <boxGeometry args={[wall.length, wall.height, wall.thickness]} />
              <meshStandardMaterial 
                color="#fafafa"
                roughness={0.8}
                metalness={0.15}
              />
            </mesh>
            
            {/* Wall paint patches for this specific wall */}
            {paintsForThisWall.map((paint, pIdx) => {
              // Calculate paint position on wall
              // paint.x and paint.y are normalized (0-1) coordinates on the wall canvas
              // x=0 is left edge, x=1 is right edge
              // y=0 is top (ceiling), y=1 is bottom (floor)
              const paintCenterX = (paint.x + paint.width / 2 - 0.5) * wall.length;
              const paintCenterY = (1 - paint.y - paint.height / 2) * wall.height;
              
              // Determine which side of the wall to place the paint
              // Inner = inside the room (negative normal direction)
              // Outer = outside the room (positive normal direction)
              const sideMultiplier = (paint.wallSide || 'inner') === 'outer' ? 1 : -1;
              const normalOffset = sideMultiplier * (wall.thickness / 2 + 0.01);
              
              return (
                <mesh
                  key={`wallpaint-${index}-${pIdx}`}
                  position={[
                    wall.midX + Math.cos(wall.angle + Math.PI / 2) * normalOffset - Math.cos(wall.angle) * paintCenterX,
                    paintCenterY,
                    wall.midZ + Math.sin(wall.angle + Math.PI / 2) * normalOffset - Math.sin(wall.angle) * paintCenterX
                  ]}
                  rotation={[0, wall.angle + (sideMultiplier === -1 ? Math.PI : 0), 0]}
                >
                  <planeGeometry args={[
                    paint.width * wall.length,
                    paint.height * wall.height
                  ]} />
                  <meshStandardMaterial 
                    color={paint.color}
                    side={THREE.DoubleSide}
                    roughness={0.5}
                  />
                </mesh>
              );
            })}
            
            {/* Legacy: Wall paint from elevation view (distributed across walls) */}
            {wallPaintData.length > 0 && paintsForThisWall.length === 0 && index < wallPaintData.length && (
              <mesh
                position={[
                  wall.midX + Math.cos(wall.angle + Math.PI / 2) * (wall.thickness / 2 + 0.01),
                  wallPaintData[index % wallPaintData.length].height / 2 + 0.1,
                  wall.midZ + Math.sin(wall.angle + Math.PI / 2) * (wall.thickness / 2 + 0.01)
                ]}
                rotation={[0, wall.angle, 0]}
              >
                <planeGeometry args={[
                  Math.min(wallPaintData[index % wallPaintData.length].width, wall.length * 0.8),
                  Math.min(wallPaintData[index % wallPaintData.length].height, wall.height * 0.8)
                ]} />
                <meshStandardMaterial 
                  color={wallPaintData[index % wallPaintData.length].color}
                  side={THREE.DoubleSide}
                  roughness={0.5}
                />
              </mesh>
            )}
            
            {/* Wall tiles for this specific wall */}
            {wallTilesData.filter(t => 
              t.measurementId === wall.measurementId && t.wallIndex === wall.wallIndex
            ).map((tile, tIdx) => {
              const tileCenterX = (tile.x + tile.width / 2 - 0.5) * wall.length;
              const tileCenterY = (1 - tile.y - tile.height / 2) * wall.height;
              const sideMultiplier = (tile.wallSide || 'inner') === 'outer' ? 1 : -1;
              const normalOffset = sideMultiplier * (wall.thickness / 2 + 0.02);
              
              return (
                <mesh
                  key={`walltile-${index}-${tIdx}`}
                  position={[
                    wall.midX + Math.cos(wall.angle + Math.PI / 2) * normalOffset - Math.cos(wall.angle) * tileCenterX,
                    tileCenterY,
                    wall.midZ + Math.sin(wall.angle + Math.PI / 2) * normalOffset - Math.sin(wall.angle) * tileCenterX
                  ]}
                  rotation={[0, wall.angle + (sideMultiplier === -1 ? Math.PI : 0), 0]}
                >
                  <planeGeometry args={[
                    tile.width * wall.length,
                    tile.height * wall.height
                  ]} />
                  <meshStandardMaterial 
                    color={tile.color || '#e5e7eb'}
                    side={THREE.DoubleSide}
                    roughness={0.9}
                    metalness={0.1}
                  />
                </mesh>
              );
            })}
            
            {/* Wall windows for this specific wall - creates a hole effect with glass */}
            {wallWindowsData.filter(w => 
              w.measurementId === wall.measurementId && w.wallIndex === wall.wallIndex
            ).map((win, wIdx) => {
              const winCenterX = (win.x + win.width / 2 - 0.5) * wall.length;
              const winCenterY = (1 - win.y - win.height / 2) * wall.height;
              const sideMultiplier = (win.wallSide || 'inner') === 'outer' ? 1 : -1;
              const normalOffset = sideMultiplier * (wall.thickness / 2 + 0.02);
              
              return (
                <group key={`wallwindow-${index}-${wIdx}`}>
                  {/* Window frame */}
                  <mesh
                    position={[
                      wall.midX + Math.cos(wall.angle + Math.PI / 2) * normalOffset - Math.cos(wall.angle) * winCenterX,
                      winCenterY,
                      wall.midZ + Math.sin(wall.angle + Math.PI / 2) * normalOffset - Math.sin(wall.angle) * winCenterX
                    ]}
                    rotation={[0, wall.angle + (sideMultiplier === -1 ? Math.PI : 0), 0]}
                  >
                    <planeGeometry args={[
                      win.width * wall.length,
                      win.height * wall.height
                    ]} />
                    <meshStandardMaterial 
                      color="#87ceeb"
                      side={THREE.DoubleSide}
                      transparent={true}
                      opacity={0.5}
                      roughness={0.1}
                      metalness={0.3}
                    />
                  </mesh>
                  {/* Window frame border */}
                  <mesh
                    position={[
                      wall.midX + Math.cos(wall.angle + Math.PI / 2) * (normalOffset + 0.01) - Math.cos(wall.angle) * winCenterX,
                      winCenterY,
                      wall.midZ + Math.sin(wall.angle + Math.PI / 2) * (normalOffset + 0.01) - Math.sin(wall.angle) * winCenterX
                    ]}
                    rotation={[0, wall.angle + (sideMultiplier === -1 ? Math.PI : 0), 0]}
                  >
                    <boxGeometry args={[
                      win.width * wall.length + 0.08,
                      win.height * wall.height + 0.08,
                      0.06
                    ]} />
                    <meshStandardMaterial 
                      color="#4a5568"
                      roughness={0.8}
                    />
                  </mesh>
                </group>
              );
            })}
            
            {/* Wall products for this specific wall */}
            {wallProductsData.filter(p => 
              p.measurementId === wall.measurementId && p.wallIndex === wall.wallIndex
            ).map((product, pIdx) => {
              const productCenterX = (product.x + product.width / 2 - 0.5) * wall.length;
              const productCenterY = (1 - product.y - product.height / 2) * wall.height;
              const sideMultiplier = (product.wallSide || 'inner') === 'outer' ? 1 : -1;
              const productDepth = product.productDepth || 0.05;
              const normalOffset = sideMultiplier * (wall.thickness / 2 + productDepth / 2 + 0.01);
              
              return (
                <group key={`wallproduct-${index}-${pIdx}`}>
                  {/* Product box */}
                  <mesh
                    position={[
                      wall.midX + Math.cos(wall.angle + Math.PI / 2) * normalOffset - Math.cos(wall.angle) * productCenterX,
                      productCenterY,
                      wall.midZ + Math.sin(wall.angle + Math.PI / 2) * normalOffset - Math.sin(wall.angle) * productCenterX
                    ]}
                    rotation={[0, wall.angle + (sideMultiplier === -1 ? Math.PI : 0), 0]}
                  >
                    <boxGeometry args={[
                      product.width * wall.length,
                      product.height * wall.height,
                      productDepth
                    ]} />
                    <meshStandardMaterial 
                      color={product.productColor || '#8b5cf6'}
                      roughness={0.4}
                      metalness={0.3}
                    />
                  </mesh>
                  {/* Product label */}
                  <Text
                    position={[
                      wall.midX + Math.cos(wall.angle + Math.PI / 2) * (normalOffset + 0.03) - Math.cos(wall.angle) * productCenterX,
                      productCenterY + product.height * wall.height / 2 + 0.1,
                      wall.midZ + Math.sin(wall.angle + Math.PI / 2) * (normalOffset + 0.03) - Math.sin(wall.angle) * productCenterX
                    ]}
                    fontSize={0.08}
                    color="#374151"
                    anchorX="center"
                    anchorY="middle"
                    outlineWidth={0.005}
                    outlineColor="#ffffff"
                  >
                    {product.roomName || product.productName || 'Product'}
                  </Text>
                </group>
              );
            })}
          </group>
        );
      })}

      {/* Tile Markers - White tiles floating above floor with thickness */}
      {tilesData.map((tile, idx) => (
        <mesh 
          key={`tile-${idx}`} 
          rotation={[-Math.PI / 2, 0, 0]} 
          position={[0, 0.015, 0]} 
          receiveShadow 
          castShadow
        >
          <extrudeGeometry args={[tile.shape, tile.extrudeSettings]} />
          <meshStandardMaterial 
            color="#ffffff" 
            roughness={0.15}
            metalness={0.6}
            emissive="#ffffff"
            emissiveIntensity={0.25}
          />
        </mesh>
      ))}

      {/* Paint Areas - colored floor areas */}
      {paintData.map((paint, idx) => (
        <mesh 
          key={`paint-${idx}`} 
          rotation={[-Math.PI / 2, 0, 0]} 
          position={[0, 0.005, 0]} 
          receiveShadow
        >
          <shapeGeometry args={[paint.shape]} />
          <meshStandardMaterial 
            color={paint.color} 
            side={THREE.DoubleSide}
            roughness={0.5}
            metalness={0.1}
          />
        </mesh>
      ))}

      {/* Products - 3D boxes */}
      {productsData.map((product, idx) => (
        <group key={`product-${idx}`}>
          <mesh
            position={[product.centerX, product.height / 2, product.centerZ]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[product.width, product.height, product.depth]} />
            <meshStandardMaterial 
              color={product.color}
              roughness={0.4}
              metalness={0.3}
            />
          </mesh>
          {/* Product label */}
          <Text
            position={[product.centerX, product.height + 0.2, product.centerZ]}
            fontSize={0.15}
            color="#374151"
            anchorX="center"
            anchorY="middle"
            outlineWidth={0.01}
            outlineColor="#ffffff"
          >
            {product.name}
          </Text>
        </group>
      ))}

      {/* Room Name Label */}
      <Text
        position={[0, 3.5, 0]}
        fontSize={0.4}
        color="#374151"
        anchorX="center"
        anchorY="middle"
        outlineWidth={0.02}
        outlineColor="#ffffff"
      >
        {roomName}
      </Text>
    </group>
  );
};

const ThreeViewer = ({ measurements, elevationMeasurements, calibrationData, roomName, wallHeight = 2.5, wallPaints = [], wallTiles = [], wallWindows = [], wallProducts = [] }) => {
  const [isGenerating, setIsGenerating] = useState(false);
  const [showModel, setShowModel] = useState(false);

  const handleGenerate = () => {
    setIsGenerating(true);
    // Simulate generation time
    setTimeout(() => {
      setShowModel(true);
      setIsGenerating(false);
    }, 1500);
  };

  if (!calibrationData) {
    return (
      <div className="h-full flex items-center justify-center bg-muted">
        <div className="text-center p-8">
          <p className="text-muted-foreground mb-2">
            Calibration required before generating 3D view
          </p>
          <p className="text-sm text-muted-foreground">
            Please calibrate the scale in the Floor or Elevation view first
          </p>
        </div>
      </div>
    );
  }

  if (!measurements || measurements.length === 0) {
    return (
      <div className="h-full flex items-center justify-center bg-muted">
        <div className="text-center p-8">
          <p className="text-muted-foreground mb-2">No room boundaries found</p>
          <p className="text-sm text-muted-foreground">
            Use the Rectangle tool to draw room boundaries for 3D generation
          </p>
        </div>
      </div>
    );
  }

  // Filter only room boundary measurements (rectangle tool) for 3D generation
  const roomBoundaryMeasurements = measurements.filter(
    m => m.type === 'polygon' && !m.isExclusion && m.isRoomBoundary
  );

  // Filter tile markers
  const tileMarkers = measurements.filter(
    m => m.type === 'polygon' && m.isTileMarker
  );

  // Filter product markers
  const productMarkers = measurements.filter(
    m => m.type === 'polygon' && m.isProduct
  );

  // Filter paint markers (floor paint from floor measurements)
  const paintMarkers = measurements.filter(
    m => m.type === 'polygon' && m.isPaint
  );

  // Filter wall paint markers (from elevation measurements)
  const wallPaintMarkers = (elevationMeasurements || []).filter(
    m => m.type === 'polygon' && m.isPaint
  );

  if (roomBoundaryMeasurements.length === 0) {
    return (
      <div className="h-full flex items-center justify-center bg-muted">
        <div className="text-center p-8">
          <p className="text-muted-foreground mb-2">No room boundaries found</p>
          <p className="text-sm text-muted-foreground">
            Use the <strong>Rectangle tool</strong> to draw room boundaries for 3D generation.
            <br />
            Use <strong>Tile Marker</strong> for tile areas.
          </p>
        </div>
      </div>
    );
  }

  if (!showModel) {
    return (
      <div className="h-full flex items-center justify-center bg-muted">
        <div className="text-center p-8">
          <div className="mb-6">
            <div className="w-16 h-16 mx-auto mb-4 bg-primary/10 rounded-full flex items-center justify-center">
              <svg
                className="w-8 h-8 text-primary"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                />
              </svg>
            </div>
            <h3 className="text-lg font-semibold mb-2">Generate 3D Model</h3>
            <p className="text-sm text-muted-foreground mb-6">
              Create a 3D visualization from your floor plan measurements
            </p>
          </div>

          <button
            onClick={handleGenerate}
            disabled={isGenerating}
            className="px-6 py-3 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isGenerating ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                    fill="none"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                Generating 3D Model...
              </span>
            ) : (
              'Generate 3D Model'
            )}
          </button>

          <div className="mt-6 text-xs text-muted-foreground">
            <p>• Floor measurements will be converted to 3D geometry</p>
            <p>• Walls will be automatically extruded</p>
            <p>• You can rotate and zoom the 3D view</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full relative bg-gradient-to-b from-slate-50 to-slate-100">
      {/* Controls Info */}
      <div className="absolute top-4 left-4 z-10 bg-white/90 backdrop-blur rounded-lg p-3 shadow-lg text-xs">
        <div className="font-semibold mb-2">3D Controls</div>
        <div className="space-y-1 text-muted-foreground">
          <div>🖱️ Left Click + Drag: Rotate</div>
          <div>🖱️ Right Click + Drag: Pan</div>
          <div>⚙️ Scroll: Zoom</div>
        </div>
      </div>

      {/* Regenerate Button */}
      <div className="absolute top-4 right-4 z-10">
        <button
          onClick={() => {
            setShowModel(false);
          }}
          className="px-4 py-2 bg-white/90 backdrop-blur border border-border rounded-md hover:bg-white transition-colors text-sm"
        >
          Regenerate
        </button>
      </div>

      {/* 3D Canvas */}
      <Canvas shadows camera={{ position: [8, 8, 8], fov: 50 }}>
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.05}
          minDistance={3}
          maxDistance={30}
          maxPolarAngle={Math.PI / 2.1}
          target={[0, 0, 0]}
        />
        <ViewerCameraPersistence />

        {/* Lighting */}
        <ambientLight intensity={0.5} />
        <directionalLight
          position={[10, 15, 10]}
          intensity={1.2}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-far={50}
          shadow-camera-left={-10}
          shadow-camera-right={10}
          shadow-camera-top={10}
          shadow-camera-bottom={-10}
        />
        <hemisphereLight intensity={0.3} groundColor="#444444" />

        {/* Grid */}
        <Grid
          args={[30, 30]}
          cellSize={1}
          cellThickness={0.5}
          cellColor="#9ca3af"
          sectionSize={5}
          sectionThickness={1.5}
          sectionColor="#6b7280"
          fadeDistance={50}
          fadeStrength={1}
          followCamera={false}
          position={[0, -0.01, 0]}
        />

        {/* 3D Model */}
        <Room3DModel
          measurements={roomBoundaryMeasurements}
          calibrationData={calibrationData}
          roomName={roomName}
          tileMarkers={tileMarkers}
          productMarkers={productMarkers}
          paintMarkers={paintMarkers}
          wallPaintMarkers={wallPaintMarkers}
          wallHeight={wallHeight}
          wallPaintsData={wallPaints}
          wallTilesData={wallTiles}
          wallWindowsData={wallWindows}
          wallProductsData={wallProducts}
        />
      </Canvas>

      {/* Info Panel */}
      <div className="absolute bottom-4 left-4 z-10 bg-white/90 backdrop-blur rounded-lg p-3 shadow-lg text-xs">
        <div className="font-semibold mb-1">{roomName}</div>
        <div className="text-muted-foreground space-y-1">
          <div>Room Boundaries: {roomBoundaryMeasurements.length}</div>
          <div>Wall Height: {wallHeight}m</div>
          {tileMarkers.length > 0 && (
            <div className="flex items-center gap-1">
              <div className="w-3 h-3 bg-white border border-gray-300 rounded"></div>
              <span>Tile Areas: {tileMarkers.length}</span>
            </div>
          )}
          {productMarkers.length > 0 && (
            <div className="flex items-center gap-1">
              <div className="w-3 h-3 bg-purple-500 rounded"></div>
              <span>Products: {productMarkers.length}</span>
            </div>
          )}
          {paintMarkers.length > 0 && (
            <div className="flex items-center gap-1">
              <div className="w-3 h-3 bg-orange-500 rounded"></div>
              <span>Floor Paint: {paintMarkers.length}</span>
            </div>
          )}
          {wallPaintMarkers.length > 0 && (
            <div className="flex items-center gap-1">
              <div className="w-3 h-3 bg-red-500 rounded"></div>
              <span>Wall Paint: {wallPaintMarkers.length}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ThreeViewer;
