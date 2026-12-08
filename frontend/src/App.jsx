import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import MaintenanceWorkspace, { CitizenReports } from './components/MaintenanceWorkspace.jsx';
import {
  buildMunicipalInsights,
  downloadInsightsCSV,
  downloadPrintableBrief,
} from './utils/municipalInsights.js';

export default function App() {
  const [session, setSession] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [analyzer, setAnalyzer] = useState(false);
  const [maintenance, setMaintenance] = useState(false);
  const [citizen, setCitizen] = useState(() => window.location.hash === '#report');

  useEffect(() => {
    const route = () => setCitizen(window.location.hash === '#report');
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, []);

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
    setMaintenance(false);
    setSession(null);
  }

  if (citizen) return <CitizenReports />;
  if (!authChecked) return <main className="login-page"><p className="survey-loading">Opening GeoInfraVision…</p></main>;
  if (!session) return <LoginScreen onLogin={handleLogin} />;
  if (analyzer && session.access === 'admin') {
    return <VideoAnalyzer token={session.token} onSignOut={handleLogout} onOpenSurveys={() => setAnalyzer(false)} />;
  }
  if (maintenance) return <MaintenanceWorkspace session={session} onBack={() => setMaintenance(false)} onSignOut={handleLogout} />;
  return <SurveyWorkspace session={session} onSignOut={handleLogout} onOpenAnalyzer={() => setAnalyzer(true)}
    onOpenMaintenance={() => setMaintenance(true)} />;
}

function VideoAnalyzer({ token, onSignOut, onOpenSurveys }) {
  const [clips, setClips] = useState([]);
  const [clipId, setClipId] = useState('');
  const [seekRequest, setSeekRequest] = useState(null);
  const [useEnhanced, setUseEnhanced] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [enhancementMessage, setEnhancementMessage] = useState('');
  const playerRef = useRef(null);
  const loadVersion = useRef(0);
  const clipQuery = clipId ? `?clip=${encodeURIComponent(clipId)}` : '';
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
    const version = ++loadVersion.current;
    const current = () => version === loadVersion.current;
    const headers = { Authorization: `Bearer ${token}` };
    const errors = [];

    const fetchLayer = async (name, setter) => {
      try {
        const res = await fetch(`/api/geojson/${name}${clipQuery}`, { headers });
        if (res.status === 401) {
          onSignOut();
          return;
        }
        const data = await res.json();
        if (!current()) return;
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
      const orthoRes = await fetch(`/api/orthomosaic${clipQuery}`, { headers });
      if (orthoRes.status === 401) {
        onSignOut();
        return;
      }
      if (orthoRes.ok) {
        const orthoData = await orthoRes.json();
        if (!current()) return;
        setOrthomosaic(orthoData);
        setImageVersion((v) => v + 1);
        if (!orthoData.videoUrl) setViewMode('panorama');
      } else {
        const data = await orthoRes.json();
        throw new Error(data.error || 'Could not open the drone clip.');
      }

      await Promise.all([
        fetchLayer('roads', setRoads),
        fetchLayer('buildings', setBuildings),
        fetch(`/api/video/timeline${clipQuery}${useEnhanced ? (clipQuery ? '&' : '?') + 'variant=enhanced' : ''}`, { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((tl) => {
            if (!current()) return;
            setTimeline(tl);
            setLiveSample(tl?.samples?.[0] || null);
          })
          .catch(() => {}),
        fetch(`/api/reviews${clipQuery}`, { headers })
          .then((r) => (r.ok ? r.json() : { logs: [] }))
          .then((d) => { if (current()) setReviewLogs(d.logs || []); })
          .catch(() => {}),
      ]);
    } catch (error) {
      errors.push(error.message || 'Failed to load scene metadata.');
    } finally {
      if (current()) setLayerErrors(errors);
    }
  }, [token, onSignOut, clipQuery, useEnhanced]);

  useEffect(() => {
    if (token) loadAllData();
    return () => { loadVersion.current += 1; };
  }, [token, loadAllData]);

  const loadClips = useCallback(async () => {
    try {
      const res = await fetch('/api/analyzer/clips', { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setClips((await res.json()).clips || []);
    } catch {}
  }, [token]);

  useEffect(() => { loadClips(); }, [loadClips]);

  function selectClip(id) {
    if (id === clipId) return;
    loadVersion.current += 1;
    setClipId(id);
    setViewMode('video');
    setOrthomosaic(null);
    setTimeline(null);
    setRoads(null);
    setBuildings(null);
    setLiveSample(null);
    setLiveTime(0);
    setLiveDuration(0);
    setReviewLogs([]);
    setLayerErrors([]);
    setSeekRequest(null);
    setUseEnhanced(false);
    setEnhancementMessage('');
    setPendingReview(null);
    setManualReviewMode(false);
  }

  async function enhanceSelectedClip() {
    setEnhancing(true);
    setEnhancementMessage('');
    try {
      const response = await fetch(`/api/pipeline/run${clipQuery}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ step: 'enhance' }),
      });
      const result = await response.json();
      setEnhancementMessage(result.output || result.error || 'Video enhancement finished.');
      if (result.ok) await loadAllData();
    } catch { setEnhancementMessage('The local enhancement request failed.'); }
    finally { setEnhancing(false); }
  }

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
      const res = await fetch(`/api/reviews${clipQuery}`, {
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
    const res = await fetch(`/api/export/geojson${clipQuery}`, {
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
  const notes = orthomosaic?.analysisNotes;
  const enhancement = orthomosaic?.enhancement;
  const videoUrl = useEnhanced && enhancement ? enhancement.url : orthomosaic?.videoUrl;
  const hasVideo = Boolean(orthomosaic?.videoUrl);
  const frontage = liveSample?.building_source === 'reviewed_frontage' ||
    liveSample?.building_source === 'interpolated_frontage';
  const frameStructures = liveSample?.building_source ? liveSample.buildings || [] : [];
  const municipalInsights = useMemo(
    () => buildMunicipalInsights(meta, hasVideo ? timeline?.samples : undefined),
    [meta, hasVideo, timeline]
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand-title">GeoHex</span>
          {clips.length > 0 ? (
            <select className="analyzer-clip-picker" aria-label="Drone clip" value={clipId} disabled={enhancing}
              onChange={(event) => selectClip(event.target.value)}>
              <option value="">Previous clip / live workspace</option>
              {clips.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          ) : <span className="offline-pill">Local Offline Video &amp; Drone Analyzer</span>}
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
                <Film size={13} /> Clip analysis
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
              key={videoUrl}
              videoUrl={videoUrl}
              mediaRef={playerRef}
              seekRequest={seekRequest}
              clipQuery={clipQuery}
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
          {hasVideo && <section className="panel-section">
            <div className="section-title">Video enhancer</div>
            {enhancement && <p className="panel-caption">{enhancement.method}. Check visual changes against the original.</p>}
            {enhancement ? <div className="action-row">
              {[['Original', false], ['Enhanced', true]].map(([label, useCopy]) => <button
                key={label} className={useCopy === useEnhanced ? 'btn-primary' : 'btn-secondary'}
                aria-pressed={useCopy === useEnhanced}
                onClick={() => {
                  setSeekRequest({ time: playerRef.current?.currentTime ?? liveTime });
                  setViewMode('video');
                  setUseEnhanced(useCopy);
                }}>
                {label}
              </button>)}
            </div> : <button className="btn-primary" disabled={enhancing} onClick={enhanceSelectedClip}>
              {enhancing ? 'Enhancing and analyzing…' : 'Enhance and analyze'}
            </button>}
            {enhancementMessage && <p className="panel-caption" role="status">{enhancementMessage}</p>}
          </section>}
          {notes && hasVideo && (
            <section className="panel-section analyzer-notes">
              <div className="section-title">Reviewed observations</div>
              <p>{notes.summary}</p>
              <ul>
                {notes.observations.map(({ time_sec, label }) => (
                  <li key={time_sec}>
                    <button type="button" onClick={() => {
                      setViewMode('video');
                      setSeekRequest({ time: time_sec });
                    }}>{Math.floor(time_sec / 60)}:{String(Math.floor(time_sec % 60)).padStart(2, '0')}</button>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
              <p className="analyzer-note-limits">{notes.limitations}</p>
            </section>
          )}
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
                <span>Frame analysis</span>
                <span>
                  {liveTime.toFixed(1)}s / {liveDuration.toFixed(1)}s
                </span>
              </div>
              <p className="panel-caption">
                {liveSample?.building_source === 'reviewed_frontage' ? 'Frontage marked on this reviewed frame.' :
                  frontage ? 'Frontage positions interpolated between reviewed frames.' :
                    'Automatic screening for structure candidates in this frame.'}
              </p>

              <div className="metrics-grid" style={{ marginBottom: 10 }}>
                <div className="metric-card">
                  <div className="metric-label">{frontage ? 'Visible frontage groups' : 'Structure candidates'}</div>
                  <div className="metric-value" style={{ color: '#dc2626', fontSize: 15 }}>
                    {liveSample?.building_source ? frameStructures.length : '—'}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Road &amp; Type</div>
                  <div className="metric-value" style={{ color: '#2563eb', fontSize: 13 }}>
                    {liveSample?.municipal_summary?.road_type || 'Scanning...'}
                  </div>
                </div>
                <div className="metric-card">
                  <div className="metric-label">Possible road damage</div>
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
                Frame #{liveSample?.frame_idx ?? 0} · {frontage ? 'Foreground frontage' : 'Candidate structures'}
              </div>
              <div className="review-log-list" style={{ maxHeight: 120 }}>
                {frameStructures.map((b) => (
                  <div key={b.id} className="review-log-item">
                    <div>
                      <strong style={{ color: '#dc2626' }}>{b.id}</strong> — {b.type}
                      <div style={{ fontSize: 10, color: '#475569' }}>
                        {Math.round(b.w)}×{Math.round(b.h)} px
                      </div>
                    </div>
                  </div>
                ))}
                {!frameStructures.length && (
                  <div style={{ fontSize: 12, color: '#64748b' }}>
                    {liveSample && !liveSample.building_source
                      ? 'Rebuild clip analysis in Stitch & Detect to refresh the building overlay.'
                      : 'No structure candidates for this frame.'}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="panel-section">
            <div className="section-title">Municipal Insights &amp; Recommendations</div>
            <p className="panel-caption">
              {municipalInsights.length
                ? meta?.sample_panorama
                  ? 'Illustrative suggestions from the bundled panorama. Check observations with field evidence.'
                  : 'Suggested follow-up from visual screening. Confirm observations with field evidence.'
                : 'Upload a drone clip with Upload Video to generate imagery-based recommendations.'}
            </p>
            {municipalInsights.length > 0 && <>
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
            </>}
          </div>

          <div className="panel-section">
            <div className="section-title">Scene &amp; Panorama Summary</div>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
              {meta?.name || 'No Video Analyzed Yet'}
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginBottom: 10 }}>
              {meta?.stitch_method || 'Ready'} • {meta ? `${meta.width}×${meta.height} px` : '—'} •{' '}
              {orthomosaic?.droneImageCount ?? 0} keyframes
              {timeline?.samples?.length > 0 && ` • ${timeline.samples.length} analyzed frames`}
            </div>

            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-label">Panorama building candidates</div>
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
          clipQuery={clipQuery}
          initialTab={modalTab}
          onClose={() => setModalTab(null)}
          onRefreshData={loadAllData}
          onClipSaved={(id) => { selectClip(id); loadClips(); }}
        />
      )}
    </div>
  );
}
