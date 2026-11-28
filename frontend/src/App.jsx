import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as turf from '@turf/turf';
import {
  AlertTriangle,
  Calculator,
  Cpu,
  Download,
  FileDown,
  LogOut,
  MapPin,
  PenTool,
  Route,
  Building2,
} from 'lucide-react';
import LoginScreen from './components/LoginScreen.jsx';
import GeoHexMap from './components/GeoHexMap.jsx';
import PipelineModal from './components/PipelineModal.jsx';

const COST_PER_KM_CR = 1.5; // ₹1.5 Cr/km
const DEFAULT_THRESHOLD = 2.5; // km per 1,000 people

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('geohex_token') || '');
  const [authChecked, setAuthChecked] = useState(false);

  const [orthomosaic, setOrthomosaic] = useState(null);
  const [wards, setWards] = useState(null);
  const [roads, setRoads] = useState(null);
  const [buildings, setBuildings] = useState(null);
  const [complaints, setComplaints] = useState(null);
  const [drainageBuffer, setDrainageBuffer] = useState(null);
  const [reviewLogs, setReviewLogs] = useState([]);
  const [layerErrors, setLayerErrors] = useState([]);

  // Layer toggles (3.1.1)
  const [showRoads, setShowRoads] = useState(true);
  const [showBuildings, setShowBuildings] = useState(true);
  const [showComplaints, setShowComplaints] = useState(true);
  const [manualReviewMode, setManualReviewMode] = useState(false);

  // Selected ward & budget state
  const [selectedWardId, setSelectedWardId] = useState('WARD-14');
  const [budgetInfo, setBudgetInfo] = useState(null);

  // HITL review popup state (REQ-012, REQ-013)
  const [pendingReview, setPendingReview] = useState(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [showPipelineModal, setShowPipelineModal] = useState(false);

  const handleLogin = (newToken) => {
    localStorage.setItem('geohex_token', newToken);
    setToken(newToken);
    setAuthChecked(true);
  };

  const handleLogout = async () => {
    if (token) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    localStorage.removeItem('geohex_token');
    setToken('');
  };

  const loadAllData = useCallback(async () => {
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };
    const errors = [];

    const fetchLayer = async (name, setter) => {
      try {
        const res = await fetch(`/api/geojson/${name}`, { headers });
        if (res.status === 401) {
          localStorage.removeItem('geohex_token');
          setToken('');
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          errors.push(data.error || `Failed to load ${name}.geojson`);
          setter(null);
        } else {
          setter(data);
        }
      } catch (err) {
        errors.push(`Network error loading ${name}.geojson: ${err.message}`);
      }
    };

    try {
      const orthoRes = await fetch('/api/orthomosaic', { headers });
      if (orthoRes.status === 401) {
        localStorage.removeItem('geohex_token');
        setToken('');
        setAuthChecked(true);
        return;
      }
      if (orthoRes.ok) {
        setOrthomosaic(await orthoRes.json());
      }
    } catch {
      errors.push('Failed to load orthomosaic metadata.');
    }

    await Promise.all([
      fetchLayer('wards', setWards),
      fetchLayer('roads', setRoads),
      fetchLayer('buildings', setBuildings),
      fetchLayer('complaints', setComplaints),
      fetchLayer('drainage_buffer', setDrainageBuffer),
      fetch('/api/reviews', { headers })
        .then((r) => (r.ok ? r.json() : { logs: [] }))
        .then((d) => setReviewLogs(d.logs || []))
        .catch(() => {}),
    ]);

    setLayerErrors(errors);
    setAuthChecked(true);
  }, [token]);

  useEffect(() => {
    if (!token) {
      setAuthChecked(true);
      return;
    }
    loadAllData();
  }, [token, loadAllData]);

  // Compute encroaching building IDs (REQ-011)
  const encroachingIds = useMemo(() => {
    const ids = new Set();
    if (!buildings?.features || !drainageBuffer?.features?.length) return ids;
    for (const b of buildings.features) {
      if (b.properties?.review_status === 'rejected') continue;
      for (const buf of drainageBuffer.features) {
        try {
          if (turf.booleanIntersects(b, buf)) {
            ids.add(b.properties?.id);
          }
        } catch {
          // Ignore malformed geometry
        }
      }
    }
    return ids;
  }, [buildings, drainageBuffer]);

  // Dynamic Ward Metrics & Gap Analysis (REQ-008, REQ-009)
  const wardMetrics = useMemo(() => {
    const wardFeat = wards?.features?.find((f) => f.properties?.ward_id === selectedWardId);
    if (!wardFeat) return null;

    const props = wardFeat.properties;
    const population = Number(props.population || 1);
    const threshold = Number(props.threshold_km_per_1000 || DEFAULT_THRESHOLD);

    let totalRoadKm = 0;
    if (roads?.features) {
      for (const r of roads.features) {
        if (r.properties?.review_status === 'rejected') continue;
        try {
          const center = turf.centerOfMass(r);
          if (r.properties?.ward_id === selectedWardId || turf.booleanPointInPolygon(center, wardFeat)) {
            totalRoadKm += turf.length(r, { units: 'kilometers' });
          }
        } catch {
          // Skip invalid geometry
        }
      }
    }

    let buildingCount = 0;
    const wardEncroachments = [];
    if (buildings?.features) {
      for (const b of buildings.features) {
        if (b.properties?.review_status === 'rejected') continue;
        try {
          const center = turf.centerOfMass(b);
          const inWard =
            b.properties?.ward_id === selectedWardId || turf.booleanPointInPolygon(center, wardFeat);
          if (inWard) {
            buildingCount += 1;
            if (encroachingIds.has(b.properties?.id)) {
              wardEncroachments.push(b.properties?.id);
            }
          }
        } catch {
          // Skip invalid geometry
        }
      }
    }

    // REQ-008: (Total Road Length / Population) * 1000
    const roadsPer1000 = (totalRoadKm / population) * 1000;
    const isUnderserved = roadsPer1000 < threshold;
    const targetKm = (threshold * population) / 1000;
    const gapKm = Math.max(0, targetKm - totalRoadKm);

    return {
      wardId: props.ward_id,
      wardName: props.ward_name,
      population,
      threshold,
      totalRoadKm,
      buildingCount,
      roadsPer1000,
      isUnderserved,
      gapKm,
      wardEncroachments,
    };
  }, [wards, roads, buildings, selectedWardId, encroachingIds]);

  const handleMapClick = useCallback(
    (latlng) => {
      if (!wards?.features) return;
      const pt = turf.point([latlng.lng, latlng.lat]);
      for (const w of wards.features) {
        if (turf.booleanPointInPolygon(pt, w)) {
          setSelectedWardId(w.properties.ward_id);
          setBudgetInfo(null);
          return;
        }
      }
    },
    [wards]
  );

  // REQ-010: Calculate Budget
  const handleCalculateBudget = () => {
    if (!wardMetrics) return;
    const estimatedCr = wardMetrics.gapKm * COST_PER_KM_CR;
    setBudgetInfo({
      gapKm: wardMetrics.gapKm,
      estimatedCr,
    });
  };

  // REQ-012: Manual rectangle drawn
  const handleManualBoxDrawn = (polygonGeoJson) => {
    const newId = `MAN-${Date.now().toString().slice(-5)}`;
    setReviewNotes('');
    setPendingReview({
      feature_id: newId,
      feature_type: 'manual_building',
      ward_id: selectedWardId,
      label: `Manual Building Annotation (${newId})`,
      geometry: polygonGeoJson,
      confidence: 1.0,
    });
  };

  // REQ-013 & REQ-014: Submit Accept/Reject to SQLite
  const submitReviewDecision = async (decision) => {
    if (!pendingReview) return;
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          feature_id: pendingReview.feature_id,
          feature_type: pendingReview.feature_type,
          decision,
          ward_id: pendingReview.ward_id,
          geometry: pendingReview.geometry || null,
          notes: reviewNotes,
        }),
      });
      if (res.ok) {
        setPendingReview(null);
        setReviewNotes('');
        await loadAllData();
      }
    } catch {
      // Keep modal open if network fails
    }
  };

  // REQ-015: Download DPR (CSV)
  const handleDownloadDPR = () => {
    if (!wardMetrics) return;
    const estCost = (wardMetrics.gapKm * COST_PER_KM_CR).toFixed(2);
    const headers = [
      'Ward ID',
      'Ward Name',
      'Population',
      'Total Road Length (km)',
      'Building Count',
      'Roads per 1000 People (km)',
      'Threshold (km/1000)',
      'Status',
      'Road Gap (km)',
      'Estimated Budget (INR Cr)',
      'Drainage Buffer Encroachments',
      'Generated At',
    ];
    const row = [
      wardMetrics.wardId,
      `"${wardMetrics.wardName}"`,
      wardMetrics.population,
      wardMetrics.totalRoadKm.toFixed(2),
      wardMetrics.buildingCount,
      wardMetrics.roadsPer1000.toFixed(2),
      wardMetrics.threshold.toFixed(2),
      wardMetrics.isUnderserved ? 'UNDERSERVED' : 'ADEQUATE',
      wardMetrics.gapKm.toFixed(2),
      estCost,
      wardMetrics.wardEncroachments.length,
      new Date().toISOString(),
    ];
    const csv = `${headers.join(',')}\n${row.join(',')}\n`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wardMetrics.wardId}_DPR_Gap_Report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // REQ-016: Export Reviewed GeoJSON
  const handleExportGeoJSON = async () => {
    const res = await fetch('/api/export/geojson', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'geohex_reviewed_layers.geojson';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!authChecked) {
    return null;
  }

  if (!token) {
    return <LoginScreen onLogin={handleLogin} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand-title">GeoHex</span>
          <span className="offline-pill">Local Offline Mode</span>
        </div>
        <div className="topbar-actions">
          <button className="btn-top" onClick={() => setShowPipelineModal(true)}>
            <Cpu size={14} />
            Drone &amp; AI Pipeline
          </button>
          <button className="btn-top" onClick={handleLogout}>
            <LogOut size={14} />
            Sign Out
          </button>
        </div>
      </header>

      <div className="split-main">
        {/* Left: Interactive Leaflet Drone Orthomosaic Map */}
        <div className="map-pane">
          <GeoHexMap
            orthomosaic={orthomosaic}
            wards={wards}
            roads={roads}
            buildings={buildings}
            complaints={complaints}
            drainageBuffer={drainageBuffer}
            showRoads={showRoads}
            showBuildings={showBuildings}
            showComplaints={showComplaints}
            manualReviewMode={manualReviewMode}
            selectedWardId={selectedWardId}
            encroachingIds={encroachingIds}
            onMapClick={handleMapClick}
            onFeatureReviewRequest={(feat) => {
              setReviewNotes('');
              setPendingReview(feat);
            }}
            onManualBoxDrawn={handleManualBoxDrawn}
          />

          {manualReviewMode && (
            <div className="map-banner">
              <span>
                <strong>Manual Review Active:</strong> Drag a rectangle to annotate a missing
                building, or click any blue road / red building to Accept or Reject.
              </span>
              <button
                className="btn-secondary"
                style={{ padding: '4px 10px' }}
                onClick={() => setManualReviewMode(false)}
              >
                Exit Review
              </button>
            </div>
          )}

          {layerErrors.length > 0 && (
            <div className="map-error-banner">
              <strong>Data Warning:</strong> {layerErrors.join(' | ')}
            </div>
          )}

          <div className="map-legend">
            <span className="legend-item">
              <span className="swatch" style={{ background: '#2563eb' }} /> Roads
            </span>
            <span className="legend-item">
              <span className="swatch" style={{ background: '#dc2626' }} /> Buildings
            </span>
            <span className="legend-item">
              <span className="swatch" style={{ background: '#facc15', borderRadius: '50%' }} />{' '}
              Complaints
            </span>
            <span className="legend-item">
              <span className="swatch" style={{ background: '#06b6d4' }} /> 30m Drainage Buffer
            </span>
          </div>
        </div>

        {/* Right: Decision-Support Side Panel */}
        <aside className="side-panel">
          {/* Layer Controls */}
          <div className="panel-section">
            <div className="section-title">Map Layers &amp; Review</div>
            <div className="toggle-grid">
              <button
                className={`toggle-btn ${showRoads ? 'active' : ''}`}
                onClick={() => setShowRoads((v) => !v)}
              >
                <Route size={14} /> Show Roads
              </button>
              <button
                className={`toggle-btn ${showBuildings ? 'active' : ''}`}
                onClick={() => setShowBuildings((v) => !v)}
              >
                <Building2 size={14} /> Show Buildings
              </button>
              <button
                className={`toggle-btn ${showComplaints ? 'active' : ''}`}
                onClick={() => setShowComplaints((v) => !v)}
              >
                <MapPin size={14} /> Show Citizen Complaints
              </button>
              <button
                className={`toggle-btn ${manualReviewMode ? 'review-active' : ''}`}
                onClick={() => setManualReviewMode((v) => !v)}
              >
                <PenTool size={14} /> Start Manual Review
              </button>
            </div>
          </div>

          {/* Ward Metrics & Gap Analysis */}
          {wardMetrics && (
            <div className="panel-section">
              <div className="section-title">
                <span>Ward Infrastructure Summary</span>
                <span style={{ fontWeight: 500, textTransform: 'none' }}>Click map to switch</span>
              </div>

              <div className="ward-header">
                <div className="ward-name">{wardMetrics.wardName}</div>
                <span
                  className={`status-badge ${
                    wardMetrics.isUnderserved ? 'status-underserved' : 'status-adequate'
                  }`}
                >
                  {wardMetrics.isUnderserved ? 'UNDERSERVED' : 'ADEQUATE'}
                </span>
              </div>

              <div className="metrics-grid">
                <div className="metric-card">
                  <div className="metric-label">Population</div>
                  <div className="metric-value">{wardMetrics.population.toLocaleString()}</div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Building Count</div>
                  <div className="metric-value">{wardMetrics.buildingCount}</div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Total Road Length</div>
                  <div className="metric-value">{wardMetrics.totalRoadKm.toFixed(2)} km</div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Roads per 1,000 people</div>
                  <div
                    className="metric-value"
                    style={{ color: wardMetrics.isUnderserved ? '#dc2626' : '#15803d' }}
                  >
                    {wardMetrics.roadsPer1000.toFixed(2)} km
                  </div>
                </div>
              </div>

              <button
                className="btn-primary"
                style={{ marginTop: 12 }}
                onClick={handleCalculateBudget}
              >
                <Calculator size={15} />
                Calculate Budget
              </button>

              {budgetInfo && (
                <div className="budget-result">
                  <div>
                    Road Gap to {wardMetrics.threshold} km/1,000 target:{' '}
                    <strong>{budgetInfo.gapKm.toFixed(2)} km</strong>
                  </div>
                  <div className="budget-amount">₹{budgetInfo.estimatedCr.toFixed(2)} Cr</div>
                  <div style={{ fontSize: 11, color: '#475569' }}>
                    Estimated at ₹{COST_PER_KM_CR} Cr per km of paved municipal road
                  </div>
                </div>
              )}
            </div>
          )}

          {/* REQ-011: Drainage Buffer Encroachment Warning Box */}
          {wardMetrics && wardMetrics.wardEncroachments.length > 0 && (
            <div className="encroachment-box">
              <div className="encroachment-title">
                <AlertTriangle size={16} />
                Drainage Buffer Encroachment
              </div>
              <div style={{ fontSize: 12 }}>
                {wardMetrics.wardEncroachments.length} building(s) intersect the 30m stormwater
                drainage buffer zone in this ward:
              </div>
              <div className="encroachment-list">
                {wardMetrics.wardEncroachments.map((id) => (
                  <span key={id} className="encroach-chip">
                    {id}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Export & Reporting (REQ-015, REQ-016) */}
          <div className="panel-section">
            <div className="section-title">Export &amp; Reporting</div>
            <div className="action-row">
              <button className="btn-secondary" onClick={handleDownloadDPR}>
                <Download size={14} /> Download DPR
              </button>
              <button className="btn-secondary" onClick={handleExportGeoJSON}>
                <FileDown size={14} /> Export GeoJSON
              </button>
            </div>
          </div>

          {/* SQLite Manual Review Log (REQ-014) */}
          <div className="panel-section">
            <div className="section-title">
              <span>Manual Review Log (SQLite)</span>
              <span>{reviewLogs.length}</span>
            </div>
            <div className="review-log-list">
              {reviewLogs.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  No decisions logged yet. Use &ldquo;Start Manual Review&rdquo; to verify AI
                  detections.
                </div>
              ) : (
                reviewLogs.map((log) => (
                  <div key={log.id} className="review-log-item">
                    <div>
                      <strong>{log.feature_id}</strong> ({log.feature_type})
                      <div style={{ fontSize: 10, color: '#64748b' }}>
                        {new Date(log.created_at).toLocaleString()}
                      </div>
                    </div>
                    <span
                      className={`decision-pill ${
                        log.decision === 'Accept' ? 'decision-accept' : 'decision-reject'
                      }`}
                    >
                      {log.decision}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* REQ-013: Accept / Reject Popup Modal */}
      {pendingReview && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Review Detection</h3>
            <p>
              <strong>{pendingReview.label}</strong>
              {pendingReview.confidence !== undefined && (
                <> — AI Confidence: {(pendingReview.confidence * 100).toFixed(0)}%</>
              )}
            </p>
            <div className="form-group">
              <label htmlFor="review-notes">Officer Notes (optional)</label>
              <input
                id="review-notes"
                type="text"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="e.g., Confirmed rooftop from drone orthomosaic"
              />
            </div>
            <div className="modal-actions">
              <button className="btn-accept" onClick={() => submitReviewDecision('Accept')}>
                Accept
              </button>
              <button className="btn-reject" onClick={() => submitReviewDecision('Reject')}>
                Reject
              </button>
              <button
                className="btn-secondary"
                onClick={() => setPendingReview(null)}
                style={{ padding: '10px 14px' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showPipelineModal && (
        <PipelineModal
          token={token}
          orthomosaic={orthomosaic}
          onClose={() => setShowPipelineModal(false)}
          onRefreshData={loadAllData}
        />
      )}
    </div>
  );
}
