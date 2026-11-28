import React, { useEffect, useRef } from 'react';
import L from 'leaflet';

export default function GeoHexMap({
  orthomosaic,
  wards,
  roads,
  buildings,
  complaints,
  drainageBuffer,
  showRoads,
  showBuildings,
  showComplaints,
  manualReviewMode,
  selectedWardId,
  encroachingIds,
  onMapClick,
  onFeatureReviewRequest,
  onManualBoxDrawn,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef({
    ortho: null,
    wards: null,
    drainage: null,
    roads: null,
    buildings: null,
    complaints: null,
    drawRect: null,
  });

  // Keep latest callbacks in refs so Leaflet event listeners never go stale
  const callbacksRef = useRef({ onMapClick, onFeatureReviewRequest, onManualBoxDrawn });
  callbacksRef.current = { onMapClick, onFeatureReviewRequest, onManualBoxDrawn };

  const manualModeRef = useRef(manualReviewMode);
  manualModeRef.current = manualReviewMode;

  // Initialize Leaflet map once (100% offline ImageOverlay, no external tiles)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [17.386, 78.478],
      zoom: 16,
      minZoom: 14,
      maxZoom: 20,
      zoomControl: true,
      attributionControl: false,
    });

    mapRef.current = map;

    map.on('click', (e) => {
      if (!manualModeRef.current) {
        callbacksRef.current.onMapClick(e.latlng);
      }
    });

    // Manual rectangle drawing for REQ-012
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

      // Ignore tiny accidental clicks
      const sw = bounds.getSouthWest();
      const ne = bounds.getNorthEast();
      if (Math.abs(ne.lat - sw.lat) < 0.00004 || Math.abs(ne.lng - sw.lng) < 0.00004) {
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

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Toggle map dragging when entering/leaving manual review mode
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

  // Render Orthomosaic ImageOverlay (REQ-001)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !orthomosaic?.imageUrl || !orthomosaic?.metadata?.bounds) return;

    if (layersRef.current.ortho) map.removeLayer(layersRef.current.ortho);
    const bounds = orthomosaic.metadata.bounds;
    const overlay = L.imageOverlay(orthomosaic.imageUrl, bounds, { opacity: 1 }).addTo(map);
    layersRef.current.ortho = overlay;
    map.fitBounds(bounds, { padding: [12, 12] });
  }, [orthomosaic]);

  // Render Ward Boundaries
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (layersRef.current.wards) map.removeLayer(layersRef.current.wards);
    if (!wards) return;

    layersRef.current.wards = L.geoJSON(wards, {
      style: (feature) => {
        const isSel = feature.properties?.ward_id === selectedWardId;
        return {
          color: isSel ? '#f8fafc' : '#94a3b8',
          weight: isSel ? 2.5 : 1.5,
          dashArray: isSel ? undefined : '6 6',
          fillColor: '#ffffff',
          fillOpacity: isSel ? 0.06 : 0.0,
        };
      },
      onEachFeature: (feature, layer) => {
        layer.on('click', (e) => {
          if (!manualModeRef.current) {
            callbacksRef.current.onMapClick(e.latlng);
          }
        });
      },
    }).addTo(map);
  }, [wards, selectedWardId]);

  // Render Drainage Buffer Zone
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (layersRef.current.drainage) map.removeLayer(layersRef.current.drainage);
    if (!drainageBuffer) return;

    layersRef.current.drainage = L.geoJSON(drainageBuffer, {
      style: {
        color: '#06b6d4',
        weight: 2,
        dashArray: '5 4',
        fillColor: '#06b6d4',
        fillOpacity: 0.22,
      },
      onEachFeature: (feature, layer) => {
        layer.bindTooltip(feature.properties?.name || 'Drainage Buffer Zone', { sticky: true });
      },
    }).addTo(map);
  }, [drainageBuffer]);

  // Render Roads (REQ-002: Blue LineStrings)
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
          weight: status === 'accepted' ? 5 : 4,
          opacity: status === 'rejected' ? 0.45 : 0.92,
          dashArray: feature.properties?.surface === 'unpaved' ? '6 5' : undefined,
        };
      },
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        layer.bindTooltip(`${p.name || p.id} (${p.surface}, AI ${(p.confidence * 100).toFixed(0)}%)`);
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (manualModeRef.current) {
            callbacksRef.current.onFeatureReviewRequest({
              feature_id: p.id,
              feature_type: 'road',
              ward_id: p.ward_id,
              label: `${p.name || p.id} (${p.surface} road)`,
              confidence: p.confidence,
            });
          } else {
            callbacksRef.current.onMapClick(e.latlng);
          }
        });
      },
    }).addTo(map);
  }, [roads, showRoads]);

  // Render Buildings (REQ-003: Red Polygons)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (layersRef.current.buildings) map.removeLayer(layersRef.current.buildings);
    if (!buildings || !showBuildings) return;

    layersRef.current.buildings = L.geoJSON(buildings, {
      style: (feature) => {
        const p = feature.properties || {};
        const isEncroaching = encroachingIds.has(p.id);
        let color = '#dc2626';
        let fillColor = '#ef4444';
        let fillOpacity = 0.35;

        if (p.review_status === 'accepted') {
          color = '#16a34a';
          fillColor = '#22c55e';
        } else if (p.review_status === 'rejected') {
          color = '#64748b';
          fillColor = '#94a3b8';
          fillOpacity = 0.15;
        }
        if (isEncroaching && p.review_status !== 'rejected') {
          color = '#991b1b';
          fillColor = '#dc2626';
          fillOpacity = 0.6;
        }
        return {
          color,
          weight: isEncroaching ? 3 : 2,
          fillColor,
          fillOpacity,
        };
      },
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        const warn = encroachingIds.has(p.id) ? ' — DRAINAGE ENCROACHMENT' : '';
        layer.bindTooltip(`${p.id} (${p.structure_type}, ${p.review_status || 'pending'}${warn})`);
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (manualModeRef.current) {
            callbacksRef.current.onFeatureReviewRequest({
              feature_id: p.id,
              feature_type: 'building',
              ward_id: p.ward_id,
              label: `Building ${p.id} (${p.structure_type})`,
              confidence: p.confidence,
            });
          } else {
            callbacksRef.current.onMapClick(e.latlng);
          }
        });
      },
    }).addTo(map);
  }, [buildings, showBuildings, encroachingIds]);

  // Render Citizen Complaints (REQ-004: Yellow Circle Markers)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (layersRef.current.complaints) map.removeLayer(layersRef.current.complaints);
    if (!complaints || !showComplaints) return;

    layersRef.current.complaints = L.geoJSON(complaints, {
      pointToLayer: (_feature, latlng) =>
        L.circleMarker(latlng, {
          radius: 8,
          color: '#854d0e',
          weight: 2,
          fillColor: '#facc15',
          fillOpacity: 0.95,
        }),
      onEachFeature: (feature, layer) => {
        const p = feature.properties || {};
        layer.bindPopup(
          `<strong>${p.id}: ${p.category}</strong><br/>` +
            `Severity: <b>${p.severity}</b><br/>` +
            `${p.description}<br/>` +
            `<small>Reported: ${p.reported_date}</small>`
        );
      },
    }).addTo(map);
  }, [complaints, showComplaints]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
