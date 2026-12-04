import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  ClipboardList,
  Download,
  FileDown,
  FileText,
  Film,
  LogOut,
  Map as MapIcon,
  PenTool,
  Radio,
  Route,
  Upload,
} from 'lucide-react';
import LoginScreen from './components/LoginScreen.jsx';
import GeoHexMap from './components/GeoHexMap.jsx';
import LiveVideoPlayer from './components/LiveVideoPlayer.jsx';
import PipelineModal from './components/PipelineModal.jsx';
import SurveyWorkspace from './components/SurveyWorkspace.jsx';
import {
  buildMunicipalInsights,
  downloadInsightsCSV,
  downloadPrintableBrief,
} from './utils/municipalInsights.js';

export default function App() {
  const [session, setSession] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [analyzer, setAnalyzer] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('geohex_token');
    if (!token) {
      setAuthChecked(true);
      return;
    }
    const controller = new AbortController();
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) localStorage.removeItem('geohex_token');
        if (response.ok) setSession({ ...await response.json(), token });
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setAuthChecked(true); });
    return () => controller.abort();
  }, []);

  function handleLogin(data) {
    localStorage.setItem('geohex_token', data.token);
    setSession(data);
  }

  async function handleLogout() {
    if (session) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}` },
      }).catch(() => {});
    }
    localStorage.removeItem('geohex_token');
    setAnalyzer(false);
    setSession(null);
  }

  if (!authChecked) return <main className="login-page"><p className="survey-loading">Opening GeoInfraVision…</p></main>;
  if (!session) return <LoginScreen onLogin={handleLogin} />;
  if (analyzer && session.access === 'admin') {
    return <VideoAnalyzer token={session.token} onSignOut={handleLogout} onOpenSurveys={() => setAnalyzer(false)} />;
  }
  return <SurveyWorkspace session={session} onSignOut={handleLogout} onOpenAnalyzer={() => setAnalyzer(true)} />;
}

function VideoAnalyzer({ token, onSignOut, onOpenSurveys }) {
  const [orthomosaic, setOrthomosaic] = useState(null);
  const [imageVersion, setImageVersion] = useState(1);
  const [timeline, setTimeline] = useState(null);
  const [roads, setRoads] = useState(null);
  const [buildings, setBuildings] = useState(null);
  const [reviewLogs, setReviewLogs] = useState([]);
  const [layerErrors, setLayerErrors] = useState([]);

  // Viewport mode: 'video' (live playback + overlays) | 'panorama' (stitched map)
  const [viewMode, setViewMode] = useState('video');

  // Live video telemetry & frame detections
  const [liveSample, setLiveSample] = useState(null);
  const [liveTime, setLiveTime] = useState(0);
  const [liveDuration, setLiveDuration] = useState(0);

  // Layer toggles
  const [showRoads, setShowRoads] = useState(true);
  const [showBuildings, setShowBuildings] = useState(true);
  const [manualReviewMode, setManualReviewMode] = useState(false);

  // HITL review popup state
  const [pendingReview, setPendingReview] = useState(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [modalTab, setModalTab] = useState(null); // null | 'video' | 'live' | 'pipeline'

  const loadAllData = useCallback(async () => {
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };
    const errors = [];

    const fetchLayer = async (name, setter) => {
      try {
        const res = await fetch(`/api/geojson/${name}`, { headers });
        if (res.status === 401) {
          onSignOut();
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
        onSignOut();
        return;
      }
      if (orthoRes.ok) {
        const orthoData = await orthoRes.json();
        setOrthomosaic(orthoData);
        setImageVersion((v) => v + 1);
        if (!orthoData.videoUrl) setViewMode('panorama');
      }

      await Promise.all([
        fetchLayer('roads', setRoads),
        fetchLayer('buildings', setBuildings),
        fetch('/api/video/timeline', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((tl) => {
            setTimeline(tl);
            if (tl?.samples?.length) setLiveSample(tl.samples[0]);
          })
          .catch(() => {}),
        fetch('/api/reviews', { headers })
          .then((r) => (r.ok ? r.json() : { logs: [] }))
          .then((d) => setReviewLogs(d.logs || []))
          .catch(() => {}),
      ]);
    } catch {
      errors.push('Failed to load scene metadata.');
    } finally {
      setLayerErrors(errors);
    }
  }, [token, onSignOut]);

  useEffect(() => {
    if (token) loadAllData();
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

  const meta = orthomosaic?.metadata;
  const hasVideo = Boolean(orthomosaic?.videoUrl);
  const municipalInsights = useMemo(
    () => buildMunicipalInsights(meta, timeline?.samples || []),
    [meta, timeline]
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand-title">GeoHex</span>
          <span className="offline-pill">Local Offline Video &amp; Drone Analyzer</span>
          {hasVideo && (
            <div style={{ display: 'flex', gap: 6, marginLeft: 10 }}>
              <button
                className="btn-top"
                style={{
                  background: viewMode === 'video' ? '#2563eb' : '#1e293b',
                  borderColor: viewMode === 'video' ? '#3b82f6' : '#334155',
                }}
                onClick={() => setViewMode('video')}
              >
                <Film size={13} /> Live Video Player
              </button>
              <button
                className="btn-top"
                style={{
                  background: viewMode === 'panorama' ? '#2563eb' : '#1e293b',
                  borderColor: viewMode === 'panorama' ? '#3b82f6' : '#334155',
                }}
                onClick={() => setViewMode('panorama')}
              >
                <MapIcon size={13} /> Stitched Panorama
              </button>
            </div>
          )}
        </div>
        <div className="topbar-actions">
          <button className="btn-top" onClick={onOpenSurveys}>
            <ClipboardList size={14} /> Survey workspace
          </button>
          <button className="btn-top" onClick={() => setModalTab('video')}>
            <Upload size={14} /> Upload Video
          </button>
          <button className="btn-top" onClick={() => setModalTab('live')}>
            <Radio size={14} /> Live Drone Feed
          </button>
          <button className="btn-top" onClick={onSignOut}>
            <LogOut size={14} /> Sign Out
          </button>
        </div>
      </header>

      <div className="split-main">
        {/* Left: Live Video Player OR Stitched Panorama Canvas */}
        <div className="map-pane">
          {viewMode === 'video' && hasVideo ? (
            <LiveVideoPlayer
              key={orthomosaic.videoUrl}
              videoUrl={orthomosaic.videoUrl}
              timeline={timeline}
              showRoads={showRoads}
              showBuildings={showBuildings}
              token={token}
              onLiveUpdate={(sample, t, dur) => {
                setLiveSample(sample);
                setLiveTime(t);
                setLiveDuration(dur);
              }}
              onFrameCaptured={loadAllData}
            />
          ) : (
            <>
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
                    <strong>Manual Review Active:</strong> Drag a box to annotate a
                    building/structure, or click any blue path / red polygon to Accept or Reject.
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
            </>
          )}

          {layerErrors.length > 0 && (
            <div className="map-error-banner">
              <strong>Data Warning:</strong> {layerErrors.join(' | ')}
            </div>
          )}
        </div>

        {/* Right: Live Detailings & Detection Inspector */}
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

          {/* Real-Time Municipal Live Detailings */}
          {viewMode === 'video' && hasVideo && (
            <div className="panel-section" style={{ borderColor: '#3b82f6', background: '#eff6ff' }}>
              <div className="section-title" style={{ color: '#1d4ed8' }}>
                <span>Live Municipal Detailings</span>
                <span>
                  {liveTime.toFixed(1)}s / {liveDuration.toFixed(1)}s
                </span>
              </div>

              <div className="metrics-grid" style={{ marginBottom: 10 }}>
                <div className="metric-card">
                  <div className="metric-label">Buildings (Max Floors)</div>
                  <div className="metric-value" style={{ color: '#dc2626', fontSize: 15 }}>
                    {liveSample?.municipal_summary?.building_count ?? liveSample?.buildings?.length ?? 0}{' '}
                    {(liveSample?.municipal_summary?.max_floors ?? 0) > 0 &&
                      `(~${liveSample.municipal_summary.max_floors}F)`}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Road &amp; Type</div>
                  <div className="metric-value" style={{ color: '#2563eb', fontSize: 13 }}>
                    {liveSample?.municipal_summary?.road_type || 'Scanning...'}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Road Damage</div>
                  <div className="metric-value" style={{ fontSize: 12 }}>
                    {liveSample?.municipal_summary?.road_damage || 'N/A'}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Electrical Wires</div>
                  <div className="metric-value" style={{ fontSize: 13, color: '#b45309' }}>
                    {liveSample?.municipal_summary?.electrical_wires_available
                      ? `Available (${liveSample.municipal_summary.electrical_wire_count})`
                      : 'None Detected'}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Vegetation</div>
                  <div className="metric-value" style={{ fontSize: 13, color: '#15803d' }}>
                    {liveSample?.municipal_summary?.vegetation_available
                      ? `Available (${liveSample.municipal_summary.vegetation_pct}%)`
                      : `Minimal (${liveSample?.municipal_summary?.vegetation_pct ?? 0}%)`}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Lake / River / Water</div>
                  <div className="metric-value" style={{ fontSize: 13, color: '#0284c7' }}>
                    {liveSample?.municipal_summary?.water_body_available
                      ? `Available (${liveSample.municipal_summary.water_body_pct}%)`
                      : 'None Detected'}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Frame #{liveSample?.frame_idx ?? 0} Detected Structures
              </div>
              <div className="review-log-list" style={{ maxHeight: 120 }}>
                {(liveSample?.buildings || []).map((b) => (
                  <div key={b.id} className="review-log-item">
                    <div>
                      <strong style={{ color: '#dc2626' }}>{b.id}</strong> — {b.type}
                      <div style={{ fontSize: 10, color: '#475569' }}>
                        {Math.round(b.w)}×{Math.round(b.h)} px
                      </div>
                    </div>
                    <span className="decision-pill decision-accept">
                      {(b.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                ))}
                {!liveSample?.buildings?.length && (
                  <div style={{ fontSize: 12, color: '#64748b' }}>No structures in this frame.</div>
                )}
              </div>
            </div>
          )}

          <div className="panel-section">
            <div className="section-title">Scene &amp; Panorama Summary</div>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
              {meta?.name || 'No Video Analyzed Yet'}
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginBottom: 10 }}>
              {meta?.stitch_method || 'Ready'} • {meta ? `${meta.width}×${meta.height} px` : '—'} •{' '}
              {orthomosaic?.droneImageCount ?? 0} keyframes
            </div>

            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-label">Panorama Buildings</div>
                <div className="metric-value">{detectionStats.activeBuildings}</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Panorama Roads / Paths</div>
                <div className="metric-value">{detectionStats.activeRoads}</div>
              </div>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-title">Overlay Toggles &amp; Review</div>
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
              {viewMode === 'panorama' && (
                <button
                  className={`toggle-btn ${manualReviewMode ? 'review-active' : ''}`}
                  style={{ gridColumn: '1 / -1' }}
                  onClick={() => setManualReviewMode((v) => !v)}
                >
                  <PenTool size={14} /> Start Manual Review (Annotate / Verify)
                </button>
              )}
            </div>
          </div>

          <div className="panel-section">
            <div className="section-title">Municipal Insights &amp; Suggestions</div>
            <div className="review-log-list" style={{ maxHeight: 220, marginBottom: 10 }}>
              {municipalInsights.map((item) => (
                <div
                  key={item.category}
                  className="review-log-item"
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                    <strong>{item.category}</strong>
                    <span
                      className={`decision-pill ${
                        item.priority === 'High'
                          ? 'decision-reject'
                          : item.priority === 'Medium'
                          ? ''
                          : 'decision-accept'
                      }`}
                      style={
                        item.priority === 'Medium'
                          ? { background: '#fef3c7', color: '#92400e' }
                          : undefined
                      }
                    >
                      {item.priority}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: '#0f172a' }}>{item.finding}</div>
                  <div style={{ fontSize: 11, color: '#1d4ed8' }}>
                    <strong>Suggestion:</strong> {item.suggestion}
                  </div>
                </div>
              ))}
            </div>
            <div className="action-row">
              <button
                className="btn-primary"
                onClick={() => downloadInsightsCSV(meta?.name || 'GeoHex_Survey', municipalInsights)}
              >
                <Download size={14} /> Report (CSV)
              </button>
              <button
                className="btn-secondary"
                onClick={() => downloadPrintableBrief(meta?.name || 'GeoHex_Survey', municipalInsights)}
              >
                <FileText size={14} /> Action Brief
              </button>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-title">Export &amp; SQLite Review Log ({reviewLogs.length})</div>
            <button
              className="btn-secondary"
              style={{ width: '100%', marginBottom: 8 }}
              onClick={handleExportGeoJSON}
            >
              <FileDown size={14} /> Export Reviewed GeoJSON
            </button>
            <div className="review-log-list" style={{ maxHeight: 110 }}>
              {reviewLogs.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  Switch to &ldquo;Stitched Panorama&rdquo; to manually annotate or Accept/Reject.
                </div>
              ) : (
                reviewLogs.map((log) => (
                  <div key={log.id} className="review-log-item">
                    <div>
                      <strong>{log.feature_id}</strong> ({log.feature_type})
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
