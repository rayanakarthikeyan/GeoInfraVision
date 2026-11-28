import React, { useEffect, useRef, useState } from 'react';
import { Camera, Cpu, Layers, Radio, Upload, Video, X } from 'lucide-react';

export default function PipelineModal({ token, orthomosaic, onClose, onRefreshData }) {
  const [tab, setTab] = useState('video'); // 'video' | 'live' | 'pipeline'

  // Tab 1: Video Upload
  const [selectedFile, setSelectedFile] = useState(null);
  const [fps, setFps] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [uploadedVideos, setUploadedVideos] = useState([]);

  // Tab 2: Live Drone
  const [droneMode, setDroneMode] = useState('usb_capture'); // 'usb_capture' | 'rtsp_url' | 'local_sim'
  const [streamUrl, setStreamUrl] = useState('http://192.168.1.10:8080/video');
  const [connected, setConnected] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [capturedCount, setCapturedCount] = useState(0);
  const [autoCapture, setAutoCapture] = useState(false);
  const [telemetry, setTelemetry] = useState({
    lat: 17.3862,
    lng: 78.4745,
    alt: 85.4,
    speed: 6.2,
    battery: 88,
  });

  const videoElRef = useRef(null);
  const simCanvasRef = useRef(null);
  const mediaStreamRef = useRef(null);

  // Tab 3: Stitch & AI
  const [running, setRunning] = useState(null);
  const [output, setOutput] = useState('');

  useEffect(() => {
    fetch('/api/drone/videos', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : { videos: [] }))
      .then((d) => setUploadedVideos(d.videos || []))
      .catch(() => {});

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

  // Animated local drone simulator canvas when droneMode === 'local_sim' and connected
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

        // Moving terrain grid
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

        // Simulated road & rooftops scrolling beneath drone
        ctx.fillStyle = '#475569';
        ctx.fillRect(w * 0.42, 0, 56, h);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(60, (tick * 1.5) % (h + 60) - 60, 72, 48);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(w - 150, ((tick * 1.5 + 120) % (h + 60)) - 60, 84, 54);

        // HUD crosshair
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

  // Auto-capture 1 fps while connected
  useEffect(() => {
    if (!connected || !autoCapture) return;
    const id = setInterval(() => {
      handleCaptureFrame();
    }, 1000);
    return () => clearInterval(id);
  });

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
      onRefreshData();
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
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        mediaStreamRef.current = stream;
        if (videoElRef.current) {
          videoElRef.current.srcObject = stream;
        }
      } catch (err) {
        setLiveError(
          `USB/Camera access unavailable (${err.message}). Try "Local Drone Telemetry & Feed (Demo)" or a local stream URL.`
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
      const res = await fetch('/api/pipeline/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ step }),
      });
      const data = await res.json();
      setOutput(data.output || data.error || 'Done');
      if (data.ok) onRefreshData();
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
          <h3>Drone Ingestion, Live Feed &amp; AI Pipeline</h3>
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

        {/* Navigation Tabs */}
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
            <Cpu size={14} /> Stitch &amp; AI Detect ({orthomosaic?.droneImageCount ?? 0} imgs)
          </button>
        </div>

        {/* TAB 1: UPLOAD DRONE VIDEO */}
        {tab === 'video' && (
          <div>
            <p>
              Upload a local drone survey video (<code>.mp4</code>, <code>.mov</code>,{' '}
              <code>.avi</code>, <code>.webm</code>). GeoHex saves it locally and extracts
              overlapping <code>.JPG</code> frames into <code>data/drone_images/</code>.
            </p>
            <form onSubmit={handleVideoUpload}>
              <div className="form-group">
                <label htmlFor="drone-video-input">Select Drone Video File</label>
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
                  <option value={0.5}>0.5 fps (1 frame every 2 sec)</option>
                  <option value={1}>1.0 fps (Standard survey overlap)</option>
                  <option value={2}>2.0 fps (High overlap)</option>
                </select>
              </div>
              <button type="submit" className="btn-primary" disabled={uploading || !selectedFile}>
                <Video size={15} />
                {uploading ? 'Uploading & Extracting Frames...' : 'Upload & Extract Keyframes'}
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
                    <strong>Extracted {uploadResult.frames_extracted} frames</strong> via{' '}
                    {uploadResult.engine} into <code>{uploadResult.output_dir}</code>.
                  </>
                ) : (
                  <span>{uploadResult.error || uploadResult.output}</span>
                )}
              </div>
            )}

            {uploadedVideos.length > 0 && (
              <div style={{ marginTop: 12, fontSize: 12 }}>
                <strong>Local Videos in data/drone_videos/:</strong> {uploadedVideos.length} file(s)
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LIVE DRONE CONNECTION */}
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
                <option value="usb_capture">USB / HDMI Drone Controller Capture</option>
                <option value="rtsp_url">Local Drone Stream URL (HTTP / MJPEG)</option>
                <option value="local_sim">Local Drone Telemetry &amp; Feed (Offline Demo)</option>
              </select>
            </div>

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
              <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={autoCapture}
                    onChange={(e) => setAutoCapture(e.target.checked)}
                  />
                  Auto-capture keyframes (1 fps) to <code>data/drone_images/</code>
                </label>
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
            </div>
          </div>
        )}

        {/* TAB 3: STITCH & AI DETECT */}
        {tab === 'pipeline' && (
          <div>
            <p>
              All photogrammetry and AI object detection run 100% locally. Captured live frames and
              extracted video keyframes are stored in <code>data/drone_images/</code>.
            </p>
            <div className="panel-section" style={{ marginBottom: 12, fontSize: 13 }}>
              <strong>Local Drone Images Ready:</strong> {orthomosaic?.droneImageCount ?? 0} files
              <br />
              <strong>Active Orthomosaic:</strong> {orthomosaic?.metadata?.name || 'None'}
            </div>

            <div className="action-row">
              <button
                className="btn-primary"
                onClick={() => runStep('odm')}
                disabled={running !== null}
              >
                <Layers size={15} />
                {running === 'odm' ? 'Running WebODM...' : '1. Run WebODM Stitch'}
              </button>
              <button
                className="btn-primary"
                onClick={() => runStep('detect')}
                disabled={running !== null}
                style={{ background: '#0f766e' }}
              >
                <Cpu size={15} />
                {running === 'detect' ? 'Running AI...' : '2. Run YOLO / DINO'}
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
