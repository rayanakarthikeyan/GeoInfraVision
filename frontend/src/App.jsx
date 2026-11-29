import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  FileDown,
  LogOut,
  PenTool,
  Radio,
  Route,
  Upload,
} from 'lucide-react';
import LoginScreen from './components/LoginScreen.jsx';
import GeoHexMap from './components/GeoHexMap.jsx';
import PipelineModal from './components/PipelineModal.jsx';

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('geohex_token') || '');
  const [authChecked, setAuthChecked] = useState(false);

  const [orthomosaic, setOrthomosaic] = useState(null);
  const [imageVersion, setImageVersion] = useState(1);
  const [roads, setRoads] = useState(null);
  const [buildings, setBuildings] = useState(null);
  const [reviewLogs, setReviewLogs] = useState([]);
  const [layerErrors, setLayerErrors] = useState([]);

  // Layer toggles
  const [showRoads, setShowRoads] = useState(true);
  const [showBuildings, setShowBuildings] = useState(true);
  const [manualReviewMode, setManualReviewMode] = useState(false);

  // HITL review popup state
  const [pendingReview, setPendingReview] = useState(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [modalTab, setModalTab] = useState(null); // null | 'video' | 'live' | 'pipeline'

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
        setImageVersion((v) => v + 1);
      }
    } catch {
      errors.push('Failed to load scene metadata.');
    }

    await Promise.all([
      fetchLayer('roads', setRoads),
      fetchLayer('buildings', setBuildings),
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

  const detectionStats = useMemo(() => {
    const activeBuildings = (buildings?.features || []).filter(
      (f) => f.properties?.review_status !== 'rejected'
    ).length;
    const activeRoads = (roads?.features || []).filter(
      (f) => f.properties?.review_status !== 'rejected'
    ).length;
    const accepted = reviewLogs.filter((l) => l.decision === 'Accept').length;
    const rejected = reviewLogs.filter((l) => l.decision === 'Reject').length;
    return { activeBuildings, activeRoads, accepted, rejected };
  }, [buildings, roads, reviewLogs]);

  const handleManualBoxDrawn = (polygonGeoJson) => {
    const newId = `MAN-${Date.now().toString().slice(-5)}`;
    setReviewNotes('');
    setPendingReview({
      feature_id: newId,
      feature_type: 'manual_building',
      label: `Manual Structure Annotation (${newId})`,
      geometry: polygonGeoJson,
      confidence: 1.0,
    });
  };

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
      // Keep modal open on network error
    }
  };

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

  if (!authChecked) return null;
  if (!token) return <LoginScreen onLogin={handleLogin} />;

  const meta = orthomosaic?.metadata;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand-title">GeoHex</span>
          <span className="offline-pill">Local Offline Video &amp; Drone Analyzer</span>
        </div>
        <div className="topbar-actions">
          <button className="btn-top" onClick={() => setModalTab('video')}>
            <Upload size={14} /> Upload Video
          </button>
          <button className="btn-top" onClick={() => setModalTab('live')}>
            <Radio size={14} /> Live Drone Feed
          </button>
          <button className="btn-top" onClick={handleLogout}>
            <LogOut size={14} /> Sign Out
          </button>
        </div>
      </header>

      <div className="split-main">
        {/* Left: Interactive Scene Panorama / Orthomosaic Canvas */}
        <div className="map-pane">
          <GeoHexMap
            orthomosaic={orthomosaic}
            imageVersion={imageVersion}
            roads={roads}
            buildings={buildings}
            showRoads={showRoads}
            showBuildings={showBuildings}
            manualReviewMode={manualReviewMode}
            onFeatureReviewRequest={(feat) => {
              setReviewNotes('');
              setPendingReview(feat);
            }}
            onManualBoxDrawn={handleManualBoxDrawn}
          />

          {manualReviewMode && (
            <div className="map-banner">
              <span>
                <strong>Manual Review Active:</strong> Drag a box to annotate a building/structure,
                or click any blue path / red polygon to Accept or Reject.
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
              <span className="swatch" style={{ background: '#2563eb' }} /> Detected Roads / Paths
            </span>
            <span className="legend-item">
              <span className="swatch" style={{ background: '#dc2626' }} /> Detected Buildings / Structures
            </span>
            <span className="legend-item">
              <span className="swatch" style={{ background: '#16a34a' }} /> Accepted
            </span>
          </div>
        </div>

        {/* Right: Video & Detection Inspector */}
        <aside className="side-panel">
          <div className="panel-section">
            <div className="section-title">Video &amp; Live Drone Input</div>
            <div className="action-row">
              <button className="btn-primary" onClick={() => setModalTab('video')}>
                <Upload size={14} /> Upload Video
              </button>
              <button
                className="btn-primary"
                style={{ background: '#0f766e' }}
                onClick={() => setModalTab('live')}
              >
                <Radio size={14} /> Live Drone
              </button>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-title">Scene &amp; Detection Summary</div>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
              {meta?.name || 'No Video Analyzed Yet'}
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginBottom: 10 }}>
              {meta?.stitch_method || 'Ready'} • {meta ? `${meta.width}×${meta.height} px` : '—'} •{' '}
              {orthomosaic?.droneImageCount ?? 0} keyframes
            </div>

            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-label">Detected Buildings</div>
                <div className="metric-value">{detectionStats.activeBuildings}</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Detected Roads / Paths</div>
                <div className="metric-value">{detectionStats.activeRoads}</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Accepted</div>
                <div className="metric-value" style={{ color: '#15803d' }}>
                  {detectionStats.accepted}
                </div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Rejected</div>
                <div className="metric-value" style={{ color: '#dc2626' }}>
                  {detectionStats.rejected}
                </div>
              </div>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-title">Detection Layers &amp; Review</div>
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
                className={`toggle-btn ${manualReviewMode ? 'review-active' : ''}`}
                style={{ gridColumn: '1 / -1' }}
                onClick={() => setManualReviewMode((v) => !v)}
              >
                <PenTool size={14} /> Start Manual Review (Annotate / Verify)
              </button>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-title">Export Detections</div>
            <button className="btn-secondary" style={{ width: '100%' }} onClick={handleExportGeoJSON}>
              <FileDown size={14} /> Export Reviewed GeoJSON
            </button>
          </div>

          <div className="panel-section">
            <div className="section-title">
              <span>Manual Review Log (SQLite)</span>
              <span>{reviewLogs.length}</span>
            </div>
            <div className="review-log-list">
              {reviewLogs.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  No decisions logged yet. Use &ldquo;Start Manual Review&rdquo; to verify or
                  annotate structures.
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

      {pendingReview && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Review Detection</h3>
            <p>
              <strong>{pendingReview.label}</strong>
              {pendingReview.confidence !== undefined && (
                <> — Confidence: {(pendingReview.confidence * 100).toFixed(0)}%</>
              )}
            </p>
            <div className="form-group">
              <label htmlFor="review-notes">Notes (optional)</label>
              <input
                id="review-notes"
                type="text"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="e.g., Confirmed multi-story building"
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

      {modalTab && (
        <PipelineModal
          token={token}
          orthomosaic={orthomosaic}
          initialTab={modalTab}
          onClose={() => setModalTab(null)}
          onRefreshData={loadAllData}
        />
      )}
    </div>
  );
}
