import React, { useEffect, useRef, useState } from 'react';
import { Camera, Cpu, Layers, Radio, Upload, Video, X } from 'lucide-react';

export default function PipelineModal({ token, orthomosaic, clipQuery, initialTab = 'video', onClose, onRefreshData, onClipSaved }) {
  const [tab, setTab] = useState(initialTab); // 'video' | 'live' | 'pipeline'

  // Tab 1: Video Upload
  const [selectedFile, setSelectedFile] = useState(null);
  const [fps, setFps] = useState(1.5);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [uploadedVideos, setUploadedVideos] = useState([]);

  // Tab 2: Live Drone & IZI USB B-to-C
  const [droneMode, setDroneMode] = useState('usb_capture'); // 'usb_capture' | 'rtsp_url' | 'local_sim'
  const [videoDevices, setVideoDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [usbScan, setUsbScan] = useState(null);
  const [importingUsb, setImportingUsb] = useState(false);
  const [streamUrl, setStreamUrl] = useState('http://192.168.1.10:8080/video');
  const [connected, setConnected] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [capturedCount, setCapturedCount] = useState(0);
  const [autoCapture, setAutoCapture] = useState(false);
  const [telemetry, setTelemetry] = useState({
    lat: 17.3862,
    lng: 78.4745,
    alt: 85.4,
    battery: 88,
  });

  const videoElRef = useRef(null);
  const simCanvasRef = useRef(null);
  const liveOverlayRef = useRef(null);
  const mediaStreamRef = useRef(null);

  // Tab 3: Stitch & AI
  const [running, setRunning] = useState(null);
  const [output, setOutput] = useState('');

  useEffect(() => {
    fetch('/api/drone/videos', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : { videos: [] }))
      .then((d) => setUploadedVideos(d.videos || []))
      .catch(() => {});

    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devs) => {
          const cams = devs.filter((d) => d.kind === 'videoinput');
          setVideoDevices(cams);
          if (cams.length && !selectedDeviceId) {
            const iziOrUsb = cams.find((c) => /izi|usb|capture|drone/i.test(c.label));
            setSelectedDeviceId((iziOrUsb || cams[0]).deviceId);
          }
        })
        .catch(() => {});
    }

    return () => {
      stopMediaStream();
    };
  }, [token]);

  const stopMediaStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setAutoCapture(false);
  };

  useEffect(() => {
    if (!connected || droneMode !== 'local_sim') return;
    let raf;
    let tick = 0;

    const renderSim = () => {
      tick += 1;
      const canvas = simCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const w = canvas.width;
        const h = canvas.height;
        ctx.fillStyle = '#334155';
        ctx.fillRect(0, 0, w, h);

        const offset = (tick * 1.5) % 40;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 40) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = offset; y < h; y += 40) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }

        ctx.fillStyle = '#475569';
        ctx.fillRect(w * 0.42, 0, 56, h);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(60, ((tick * 1.5) % (h + 60)) - 60, 72, 48);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(w - 150, ((tick * 1.5 + 120) % (h + 60)) - 60, 84, 54);

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 22, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (tick % 30 === 0) {
        setTelemetry((t) => ({
          ...t,
          lat: +(t.lat + 0.00003).toFixed(5),
          alt: +(85 + Math.sin(tick * 0.05) * 0.8).toFixed(1),
        }));
      }
      raf = requestAnimationFrame(renderSim);
    };
    raf = requestAnimationFrame(renderSim);
    return () => cancelAnimationFrame(raf);
  }, [connected, droneMode]);

  useEffect(() => {
    if (!connected || !autoCapture) return;
    const id = setInterval(() => {
      handleCaptureFrame();
    }, 1000);
    return () => clearInterval(id);
  });

  // Real-time live drone CV analysis every 1.5s while connected
  const [liveAnalysis, setLiveAnalysis] = useState(null);
  useEffect(() => {
    if (!connected || droneMode === 'rtsp_url') return;
    const id = setInterval(async () => {
      let dataUrl = null;
      if (droneMode === 'local_sim' && simCanvasRef.current) {
        dataUrl = simCanvasRef.current.toDataURL('image/jpeg', 0.8);
      } else if (droneMode === 'usb_capture' && videoElRef.current && videoElRef.current.videoWidth > 0) {
        const v = videoElRef.current;
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        dataUrl = c.toDataURL('image/jpeg', 0.8);
      }
      if (!dataUrl) return;
      try {
        const res = await fetch('/api/drone/analyze-frame', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ imageDataUrl: dataUrl }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.ok) {
            setLiveAnalysis(data);
            const ov = liveOverlayRef.current;
            if (ov) {
              const ctx = ov.getContext('2d');
              ctx.clearRect(0, 0, ov.width, ov.height);
              const sx = ov.width / (data.width || ov.width);
              const sy = ov.height / (data.height || ov.height);
              if (data.wires) {
                ctx.save();
                ctx.strokeStyle = '#facc15';
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 4]);
                for (const w of data.wires) {
                  ctx.beginPath();
                  ctx.moveTo(w.x1 * sx, w.y1 * sy);
                  ctx.lineTo(w.x2 * sx, w.y2 * sy);
                  ctx.stroke();
                }
                ctx.restore();
              }
              if (data.roads) {
                ctx.strokeStyle = '#3b82f6';
                ctx.lineWidth = 3;
                for (const r of data.roads) {
                  ctx.beginPath();
                  ctx.moveTo(r.x1 * sx, r.y1 * sy);
                  ctx.lineTo(r.x2 * sx, r.y2 * sy);
                  ctx.stroke();
                }
              }
              if (data.buildings) {
                for (const b of data.buildings) {
                  ctx.strokeStyle = '#ef4444';
                  ctx.lineWidth = 2;
                  ctx.strokeRect(b.x * sx, b.y * sy, b.w * sx, b.h * sy);
                  ctx.fillStyle = '#dc2626';
                  ctx.fillRect(b.x * sx, Math.max(0, b.y * sy - 16), 72, 16);
                  ctx.fillStyle = '#fff';
                  ctx.font = 'bold 10px sans-serif';
                  ctx.fillText(b.id, b.x * sx + 4, Math.max(12, b.y * sy - 4));
                }
              }
            }
          }
        }
      } catch {}
    }, 1500);
    return () => clearInterval(id);
  }, [connected, droneMode, token]);

  async function handleVideoUpload(e) {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    setUploadResult(null);

    try {
      const formData = new FormData();
      formData.append('video', selectedFile);
      formData.append('fps', String(fps));

      const res = await fetch('/api/drone/upload-video', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json();
      setUploadResult(data);
      if (res.ok && data.clipId) onClipSaved(data.clipId);
      const vids = await fetch('/api/drone/videos', {
        headers: { Authorization: `Bearer ${token}` },
      }).then((r) => r.json());
      setUploadedVideos(vids.videos || []);
    } catch (err) {
      setUploadResult({ ok: false, error: err.message });
    } finally {
      setUploading(false);
    }
  }

  async function handleConnectDrone() {
    setLiveError('');
    stopMediaStream();

    if (droneMode === 'usb_capture') {
      try {
        const videoConstraints = selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId } }
          : true;
        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
        mediaStreamRef.current = stream;
        if (videoElRef.current) {
          videoElRef.current.srcObject = stream;
        }
        // Refresh device labels now that permission is granted
        const devs = await navigator.mediaDevices.enumerateDevices();
        setVideoDevices(devs.filter((d) => d.kind === 'videoinput'));
      } catch (err) {
        setLiveError(
          `IZI / USB Camera access unavailable (${err.message}). If your IZI drone mounted as a USB drive, click "Scan IZI USB Storage" below.`
        );
        return;
      }
    }

    await fetch('/api/drone/connect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ mode: droneMode, streamUrl }),
    });
    setConnected(true);
  }

  async function handleScanUsbDrive() {
    setLiveError('');
    try {
      const res = await fetch('/api/drone/scan-usb', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setUsbScan(await res.json());
    } catch (err) {
      setLiveError(`USB scan failed: ${err.message}`);
    }
  }

  async function handleImportUsbVideo(filePath) {
    setImportingUsb(true);
    try {
      const res = await fetch('/api/drone/import-usb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ filePath }),
      });
      if (res.ok) {
        await onRefreshData();
        onClose();
      }
    } finally {
      setImportingUsb(false);
    }
  }

  async function handleDisconnectDrone() {
    stopMediaStream();
    await fetch('/api/drone/disconnect', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
    setConnected(false);
  }

  async function handleCaptureFrame() {
    let dataUrl = null;
    if (droneMode === 'local_sim' && simCanvasRef.current) {
      dataUrl = simCanvasRef.current.toDataURL('image/jpeg', 0.9);
    } else if (droneMode === 'usb_capture' && videoElRef.current) {
      const v = videoElRef.current;
      const c = document.createElement('canvas');
      c.width = v.videoWidth || 640;
      c.height = v.videoHeight || 360;
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      dataUrl = c.toDataURL('image/jpeg', 0.9);
    }
    if (!dataUrl) return;

    const res = await fetch('/api/drone/capture-frame', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ imageDataUrl: dataUrl }),
    });
    if (res.ok) {
      setCapturedCount((c) => c + 1);
      onRefreshData();
    }
  }

  async function runStep(step) {
    setRunning(step);
    setOutput('');
    try {
      const res = await fetch(`/api/pipeline/run${clipQuery}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ step }),
      });
      const data = await res.json();
      setOutput(data.output || data.error || 'Done');
      onRefreshData();
    } catch (err) {
      setOutput(`Failed to run local pipeline: ${err.message}`);
    } finally {
      setRunning(null);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 640 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3>Video Ingestion, Live Drone Feed &amp; Detection</h3>
          <button
            className="btn-secondary"
            onClick={() => {
              stopMediaStream();
              onClose();
            }}
            style={{ padding: '4px 8px' }}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <button
            className={`toggle-btn ${tab === 'video' ? 'active' : ''}`}
            onClick={() => setTab('video')}
          >
            <Upload size={14} /> Upload Video
          </button>
          <button
            className={`toggle-btn ${tab === 'live' ? 'active' : ''}`}
            onClick={() => setTab('live')}
          >
            <Radio size={14} /> Live Drone Feed
          </button>
          <button
            className={`toggle-btn ${tab === 'pipeline' ? 'active' : ''}`}
            onClick={() => setTab('pipeline')}
          >
            <Cpu size={14} /> Stitch &amp; Detect ({orthomosaic?.droneImageCount ?? 0} imgs)
          </button>
        </div>

        {tab === 'video' && (
          <div>
            <p>
              Upload any drone or handheld survey video (<code>.mp4</code>, <code>.mov</code>,{' '}
              <code>.avi</code>, <code>.webm</code>). GeoHex automatically extracts keyframes,
              stitches a scene panorama, and detects buildings &amp; paths locally.
            </p>
            <form onSubmit={handleVideoUpload}>
              <div className="form-group">
                <label htmlFor="drone-video-input">Select Video File</label>
                <input
                  id="drone-video-input"
                  type="file"
                  accept="video/*,.mp4,.mov,.avi,.mkv,.webm"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="fps-select">Keyframe Extraction Rate</label>
                <select
                  id="fps-select"
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1' }}
                >
                  <option value={1}>1.0 fps (Fast)</option>
                  <option value={1.5}>1.5 fps (Recommended)</option>
                  <option value={2}>2.0 fps (Dense overlap)</option>
                </select>
              </div>
              <button type="submit" className="btn-primary" disabled={uploading || !selectedFile}>
                <Video size={15} />
                {uploading ? 'Extracting, Stitching & Detecting...' : 'Upload, Stitch & Detect'}
              </button>
            </form>

            {uploadResult && (
              <div
                className="panel-section"
                style={{
                  marginTop: 12,
                  borderColor: uploadResult.ok ? '#86efac' : '#fca5a5',
                  background: uploadResult.ok ? '#f0fdf4' : '#fef2f2',
                  fontSize: 12,
                }}
              >
                {uploadResult.ok ? (
                  <>
                    <strong>Processed {uploadResult.frames_extracted} keyframes</strong> →{' '}
                    <strong>{uploadResult.stitch_method}</strong> ({uploadResult.width}×
                    {uploadResult.height}) — Detected{' '}
                    <strong>{uploadResult.buildings_detected ?? 0}</strong> buildings &amp;{' '}
                    <strong>{uploadResult.roads_detected ?? 0}</strong> paths.
                  </>
                ) : (
                  <span>{uploadResult.error || uploadResult.output}</span>
                )}
              </div>
            )}

            {uploadedVideos.length > 0 && (
              <div style={{ marginTop: 12, fontSize: 12 }}>
                <strong>Saved Local Videos:</strong> {uploadedVideos.length} file(s)
              </div>
            )}
          </div>
        )}

        {tab === 'live' && (
          <div>
            <div className="form-group">
              <label>Connection Source</label>
              <select
                value={droneMode}
                onChange={(e) => {
                  handleDisconnectDrone();
                  setDroneMode(e.target.value);
                }}
                style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid #cbd5e1' }}
              >
                <option value="usb_capture">USB video capture (UVC)</option>
                <option value="rtsp_url">Local Drone Stream URL (HTTP / MJPEG)</option>
                <option value="local_sim">Local Drone Telemetry &amp; Feed (Offline Demo)</option>
              </select>
            </div>

            {droneMode === 'usb_capture' && (
              <div className="form-group">
                <label>USB video device or capture card</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => setSelectedDeviceId(e.target.value)}
                    style={{ flex: 1 }}
                  >
                    {videoDevices.length === 0 ? (
                      <option value="">Default USB Video Device</option>
                    ) : (
                      videoDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `USB Camera / Drone Device ${idx + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                  <button type="button" className="btn-secondary" onClick={handleScanUsbDrive}>
                    Scan IZI USB Storage
                  </button>
                </div>
              </div>
            )}

            {usbScan && (
              <div className="panel-section" style={{ marginBottom: 10, fontSize: 12 }}>
                <strong>Connected USB Drives:</strong> {usbScan.drives.join(', ') || 'None'}
                {usbScan.files.filter((f) => f.type === 'video').length > 0 ? (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {usbScan.files
                      .filter((f) => f.type === 'video')
                      .slice(0, 5)
                      .map((f) => (
                        <div key={f.path} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span>
                            {f.name} ({f.sizeMB} MB on {f.drive})
                          </span>
                          <button
                            className="btn-primary"
                            style={{ width: 'auto', padding: '4px 10px', fontSize: 11 }}
                            disabled={importingUsb}
                            onClick={() => handleImportUsbVideo(f.path)}
                          >
                            {importingUsb ? 'Importing...' : 'Import & Analyze'}
                          </button>
                        </div>
                      ))}
                  </div>
                ) : (
                  <div style={{ marginTop: 4, color: '#64748b' }}>
                    No drone .MP4/.MOV files found in DCIM folders on external drives.
                  </div>
                )}
              </div>
            )}

            {droneMode === 'rtsp_url' && (
              <div className="form-group">
                <label htmlFor="stream-url">Local Stream URL</label>
                <input
                  id="stream-url"
                  type="text"
                  value={streamUrl}
                  onChange={(e) => setStreamUrl(e.target.value)}
                />
              </div>
            )}

            {liveError && <div className="error-msg">{liveError}</div>}

            <div className="action-row" style={{ marginBottom: 12 }}>
              {!connected ? (
                <button className="btn-primary" onClick={handleConnectDrone}>
                  <Radio size={15} /> Connect Live Drone
                </button>
              ) : (
                <button className="btn-reject" onClick={handleDisconnectDrone}>
                  Disconnect Drone
                </button>
              )}
              <button
                className="btn-secondary"
                disabled={!connected || droneMode === 'rtsp_url'}
                onClick={handleCaptureFrame}
              >
                <Camera size={15} /> Capture Frame ({capturedCount})
              </button>
            </div>

            {connected && droneMode !== 'rtsp_url' && (
              <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={autoCapture}
                    onChange={(e) => setAutoCapture(e.target.checked)}
                  />
                  Auto-capture keyframes (1 fps)
                </label>
                <button
                  className="btn-secondary"
                  onClick={() => runStep('analyze')}
                  disabled={running !== null}
                  style={{ padding: '5px 10px' }}
                >
                  {running === 'analyze' ? 'Analyzing...' : 'Stitch & Detect Captured'}
                </button>
              </div>
            )}

            <div
              style={{
                background: '#0f172a',
                borderRadius: 8,
                overflow: 'hidden',
                position: 'relative',
                height: 210,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#94a3b8',
                fontSize: 13,
              }}
            >
              {!connected && 'Click "Connect Live Drone" to start local video link'}
              {connected && droneMode === 'usb_capture' && (
                <video
                  ref={videoElRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              )}
              {connected && droneMode === 'rtsp_url' && (
                <img
                  src={streamUrl}
                  alt="Live Drone Stream"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              )}
              {connected && droneMode === 'local_sim' && (
                <>
                  <canvas ref={simCanvasRef} width={580} height={210} style={{ width: '100%', height: '100%' }} />
                  <div
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 10,
                      background: 'rgba(15,23,42,0.78)',
                      color: '#e2e8f0',
                      padding: '4px 8px',
                      borderRadius: 6,
                      fontSize: 11,
                    }}
                  >
                    LIVE LINK | GPS: {telemetry.lat}, {telemetry.lng} | ALT: {telemetry.alt}m | BAT:{' '}
                    {telemetry.battery}%
                  </div>
                </>
              )}
              {connected && (
                <canvas
                  ref={liveOverlayRef}
                  width={580}
                  height={210}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>

            {connected && liveAnalysis?.municipal_summary && (
              <div className="panel-section" style={{ marginTop: 10, fontSize: 12 }}>
                <strong>Live Drone Detections:</strong>{' '}
                {liveAnalysis.municipal_summary.building_count} structure candidates | Road:{' '}
                {liveAnalysis.municipal_summary.road_type} | Wires:{' '}
                {liveAnalysis.municipal_summary.electrical_wires_available ? 'Yes' : 'No'} | Veg:{' '}
                {liveAnalysis.municipal_summary.vegetation_pct}% | Water:{' '}
                {liveAnalysis.municipal_summary.water_body_available ? 'Yes' : 'No'}
              </div>
            )}
          </div>
        )}

        {tab === 'pipeline' && (
          <div>
            <p>
              Stitch the extracted keyframes into a panorama, then run YOLOv8 on the active image
              to map road surfaces and buildings.
            </p>
            <div className="panel-section" style={{ marginBottom: 12, fontSize: 13 }}>
              <strong>Keyframes Ready:</strong> {orthomosaic?.droneImageCount ?? 0} files
              <br />
              <strong>Active Scene:</strong> {orthomosaic?.metadata?.name || 'None'}
              {orthomosaic?.detectionEngine === 'ultralytics-yolov8' && (
                <><br /><strong>Map detections:</strong> YOLOv8</>
              )}
            </div>

            <div className="action-row">
              {orthomosaic?.videoUrl && (
                <button className="btn-secondary" onClick={() => runStep('timeline')} disabled={running !== null}>
                  {running === 'timeline' ? 'Rebuilding clip analysis…' : 'Rebuild clip analysis'}
                </button>
              )}
              <button
                className="btn-primary"
                onClick={() => runStep('analyze')}
                disabled={running !== null || Boolean(clipQuery)}
              >
                <Cpu size={15} />
                {running === 'analyze' ? 'Stitching & Detecting...' : 'Stitch & Detect (OpenCV)'}
              </button>
              <button
                className="btn-primary"
                onClick={() => runStep('detect')}
                disabled={running !== null || !orthomosaic?.imageUrl}
              >
                <Cpu size={15} />
                {running === 'detect' ? 'Running YOLOv8...' : 'Detect Roads & Buildings (YOLOv8)'}
              </button>
              <button
                className="btn-secondary"
                onClick={() => runStep('odm')}
                disabled={running !== null || Boolean(clipQuery)}
              >
                <Layers size={15} />
                {running === 'odm' ? 'Running WebODM...' : 'Run WebODM (Docker)'}
              </button>
            </div>

            {output && (
              <pre
                style={{
                  marginTop: 12,
                  background: '#0f172a',
                  color: '#e2e8f0',
                  padding: 10,
                  borderRadius: 8,
                  fontSize: 12,
                  whiteSpace: 'pre-wrap',
                  maxHeight: 160,
                  overflowY: 'auto',
                }}
              >
                {output}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
