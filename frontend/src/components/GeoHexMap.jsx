import React, { useEffect, useRef } from 'react';
import L from 'leaflet';

export default function GeoHexMap({
  orthomosaic,
  imageVersion,
  roads,
  buildings,
  showRoads,
  showBuildings,
  manualReviewMode,
  onFeatureReviewRequest,
  onManualBoxDrawn,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const crsModeRef = useRef(null);
  const layersRef = useRef({
    ortho: null,
    roads: null,
    buildings: null,
    drawRect: null,
  });

  const callbacksRef = useRef({ onFeatureReviewRequest, onManualBoxDrawn });
  callbacksRef.current = { onFeatureReviewRequest, onManualBoxDrawn };

  const manualModeRef = useRef(manualReviewMode);
  manualModeRef.current = manualReviewMode;

  const isPixelCrs = orthomosaic?.metadata?.crs === 'pixel';

  // Initialize (or re-initialize if CRS changes) Leaflet map
  useEffect(() => {
    if (!containerRef.current) return;
    const targetMode = isPixelCrs ? 'pixel' : 'geo';
    if (mapRef.current && crsModeRef.current === targetMode) return;

    if (mapRef.current) {
      mapRef.current.stop();
      mapRef.current.remove();
      mapRef.current = null;
    }

    crsModeRef.current = targetMode;
    const map = L.map(containerRef.current, {
      crs: isPixelCrs ? L.CRS.Simple : L.CRS.EPSG3857,
      center: isPixelCrs ? [350, 640] : [17.386, 78.478],
      zoom: isPixelCrs ? 0 : 16,
      minZoom: isPixelCrs ? -3 : 14,
      maxZoom: isPixelCrs ? 4 : 20,
      zoomControl: true,
      zoomAnimation: false,
      attributionControl: false,
    });

    mapRef.current = map;

    // Manual rectangle drawing
    let isDrawing = false;
    let startLatLng = null;

    map.on('mousedown', (e) => {
      if (!manualModeRef.current) return;
      isDrawing = true;
      startLatLng = e.latlng;
      if (layersRef.current.drawRect) {
        map.removeLayer(layersRef.current.drawRect);
      }
      layersRef.current.drawRect = L.rectangle([startLatLng, startLatLng], {
        color: '#f59e0b',
        weight: 2,
        fillColor: '#fbbf24',
        fillOpacity: 0.25,
        dashArray: '4 4',
      }).addTo(map);
    });

    map.on('mousemove', (e) => {
      if (!isDrawing || !startLatLng || !layersRef.current.drawRect) return;
      layersRef.current.drawRect.setBounds([startLatLng, e.latlng]);
    });

    map.on('mouseup', (e) => {
      if (!isDrawing || !startLatLng) return;
      isDrawing = false;
      const bounds = L.latLngBounds(startLatLng, e.latlng);
      startLatLng = null;

      const sw = bounds.getSouthWest();
      const ne = bounds.getNorthEast();
      const minDelta = crsModeRef.current === 'pixel' ? 12 : 0.00004;
      if (Math.abs(ne.lat - sw.lat) < minDelta || Math.abs(ne.lng - sw.lng) < minDelta) {
        if (layersRef.current.drawRect) {
          map.removeLayer(layersRef.current.drawRect);
          layersRef.current.drawRect = null;
        }
        return;
      }

      const polygonGeoJson = {
        type: 'Polygon',
        coordinates: [[
          [sw.lng, sw.lat],
          [ne.lng, sw.lat],
          [ne.lng, ne.lat],
          [sw.lng, ne.lat],
          [sw.lng, sw.lat],
        ]],
      };
      callbacksRef.current.onManualBoxDrawn(polygonGeoJson);
    });
  }, [isPixelCrs]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // Toggle map dragging in manual review mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (manualReviewMode) {
      map.dragging.disable();
      map.getContainer().style.cursor = 'crosshair';
    } else {
      map.dragging.enable();
      map.getContainer().style.cursor = '';
      if (layersRef.current.drawRect) {
        map.removeLayer(layersRef.current.drawRect);
        layersRef.current.drawRect = null;
      }
    }
  }, [manualReviewMode]);

  // Render stitched panorama / orthomosaic ImageOverlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !orthomosaic?.imageUrl || !orthomosaic?.metadata?.bounds) return;

    if (layersRef.current.ortho) map.removeLayer(layersRef.current.ortho);
    const bounds = orthomosaic.metadata.bounds;
    const url = `${orthomosaic.imageUrl}?v=${imageVersion}`;
    const overlay = L.imageOverlay(url, bounds, { opacity: 1 }).addTo(map);
    layersRef.current.ortho = overlay;
    map.fitBounds(bounds, { padding: [12, 12], animate: false });
  }, [orthomosaic, imageVersion, isPixelCrs]);

  // Render Roads / Paths (Blue LineStrings)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (layersRef.current.roads) map.removeLayer(layersRef.current.roads);
    if (!roads || !showRoads) return;

    layersRef.current.roads = L.geoJSON(roads, {
      style: (feature) => {
        const status = feature.properties?.review_status;
        return {
          color: status === 'rejected' ? '#64748b' : '#2563eb',
          weight: status === 'accepted' ? 5 : 3.5,
          opacity: status === 'rejected' ? 0.35 : 0.9,
        };
      },
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        layer.bindTooltip(`${p.name || p.id} (AI ${(Number(p.confidence || 0.8) * 100).toFixed(0)}%)`);
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (manualModeRef.current) {
            callbacksRef.current.onFeatureReviewRequest({
              feature_id: p.id,
              feature_type: 'road',
              label: `${p.name || p.id}`,
              confidence: p.confidence,
            });
          }
        });
      },
    }).addTo(map);
  }, [roads, showRoads, isPixelCrs]);

  // Render Buildings / Structures (Red Polygons)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (layersRef.current.buildings) map.removeLayer(layersRef.current.buildings);
    if (!buildings || !showBuildings) return;

    layersRef.current.buildings = L.geoJSON(buildings, {
      style: (feature) => {
        const p = feature.properties || {};
        let color = '#dc2626';
        let fillColor = '#ef4444';
        let fillOpacity = 0.28;

        if (p.review_status === 'accepted') {
          color = '#16a34a';
          fillColor = '#22c55e';
        } else if (p.review_status === 'rejected') {
          color = '#64748b';
          fillColor = '#94a3b8';
          fillOpacity = 0.12;
        }
        return { color, weight: 2.5, fillColor, fillOpacity };
      },
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        layer.bindTooltip(`${p.id} (${p.structure_type || 'structure'}, ${p.review_status || 'pending'})`);
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (manualModeRef.current) {
            callbacksRef.current.onFeatureReviewRequest({
              feature_id: p.id,
              feature_type: 'building',
              label: `Structure ${p.id} (${p.structure_type || 'building'})`,
              confidence: p.confidence,
            });
          }
        });
      },
    }).addTo(map);
  }, [buildings, showBuildings, isPixelCrs]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
