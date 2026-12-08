import React, { useEffect, useRef, useState } from 'react';
import { Camera, Pause, Play } from 'lucide-react';

function formatTime(sec) {
  if (!Number.isFinite(sec)) return '00:00.0';
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${s}`;
}

export default function LiveVideoPlayer({
  videoUrl,
  mediaRef,
  seekRequest,
  clipQuery = '',
  timeline,
  showRoads,
  showBuildings,
  token,
  onLiveUpdate,
  onFrameCaptured,
}) {
  const localVideoRef = useRef(null);
  const videoRef = mediaRef || localVideoRef;
  const canvasRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [captureMsg, setCaptureMsg] = useState('');

  const samples = timeline?.samples || [];
  const srcW = timeline?.width || 1280;
  const srcH = timeline?.height || 720;

  useEffect(() => {
    const video = videoRef.current;
    if (seekRequest && video?.readyState) video.currentTime = Math.min(seekRequest.time, video.duration);
  }, [seekRequest]);

  // Find nearest timeline sample for a given timestamp
  const findNearestSample = (t) => {
    if (!samples.length) return null;
    let best = samples[0];
    let bestDiff = Math.abs(samples[0].time_sec - t);
    for (let i = 1; i < samples.length; i++) {
      const d = Math.abs(samples[i].time_sec - t);
      if (d < bestDiff) {
        best = samples[i];
        bestDiff = d;
      }
    }
    return best;
  };

  // Draw synchronized detections on the overlay canvas
  useEffect(() => {
    let raf;
    const drawOverlay = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas) {
        const rect = video.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          if (canvas.width !== Math.round(rect.width) || canvas.height !== Math.round(rect.height)) {
            canvas.width = Math.round(rect.width);
            canvas.height = Math.round(rect.height);
          }
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, canvas.width, canvas.height);

          // Fit-contain scaling calculation
          const vw = video.videoWidth || srcW;
          const vh = video.videoHeight || srcH;
          const scale = Math.min(canvas.width / vw, canvas.height / vh);
          const drawW = vw * scale;
          const drawH = vh * scale;
          const offX = (canvas.width - drawW) / 2;
          const offY = (canvas.height - drawH) / 2;

          const sample = findNearestSample(video.currentTime);
          if (sample) {
            // Draw Overhead Electrical Wires (Amber dashed)
            if (sample.wires && sample.wires.length > 0) {
              ctx.save();
              ctx.strokeStyle = '#facc15';
              ctx.lineWidth = 2;
              ctx.setLineDash([6, 4]);
              for (const w of sample.wires) {
                ctx.beginPath();
                ctx.moveTo(offX + w.x1 * scale, offY + w.y1 * scale);
                ctx.lineTo(offX + w.x2 * scale, offY + w.y2 * scale);
                ctx.stroke();
              }
              ctx.restore();
            }

            // Draw Roads / Paths (Blue)
            if (showRoads && sample.roads) {
              ctx.strokeStyle = '#3b82f6';
              ctx.lineWidth = 4;
              for (const r of sample.roads) {
                ctx.beginPath();
                ctx.moveTo(offX + r.x1 * scale, offY + r.y1 * scale);
                ctx.lineTo(offX + r.x2 * scale, offY + r.y2 * scale);
                ctx.stroke();
                ctx.fillStyle = '#1d4ed8';
                ctx.fillRect(offX + r.x1 * scale, offY + r.y1 * scale - 18, 150, 18);
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 11px sans-serif';
                ctx.fillText(r.road_type || 'Road', offX + r.x1 * scale + 5, offY + r.y1 * scale - 5);
              }
            }

            const structures = sample.building_source ? sample.buildings || [] : [];
            const frontage = sample.building_source === 'reviewed_frontage' ||
              sample.building_source === 'interpolated_frontage';
            if (showBuildings) {
              for (const b of structures) {
                const bx = offX + b.x * scale;
                const by = offY + b.y * scale;
                const bw = b.w * scale;
                const bh = b.h * scale;

                ctx.fillStyle = frontage ? 'rgba(13, 148, 136, 0.12)' : 'rgba(239, 68, 68, 0.16)';
                ctx.fillRect(bx, by, bw, bh);
                ctx.strokeStyle = frontage ? '#0f766e' : '#ef4444';
                ctx.lineWidth = 2.5;
                ctx.strokeRect(bx, by, bw, bh);

                const label = b.id;
                ctx.font = 'bold 11px sans-serif';
                const tw = ctx.measureText(label).width + 10;
                ctx.fillStyle = frontage ? '#0f766e' : '#dc2626';
                ctx.fillRect(bx, Math.max(0, by - 18), tw, 18);
                ctx.fillStyle = '#ffffff';
                ctx.fillText(label, bx + 5, Math.max(13, by - 5));
              }
            }

            // Live HUD watermark
            ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
            ctx.fillRect(offX + 10, offY + 10, 260, 26);
            ctx.fillStyle = '#38bdf8';
            ctx.font = 'bold 12px sans-serif';
            ctx.fillText(
              `${formatTime(video.currentTime)} | ${structures.length} ${frontage ? 'frontage groups' : 'structure candidates'}`,
              offX + 18,
              offY + 27
            );
          }
        }
      }
      raf = requestAnimationFrame(drawOverlay);
    };

    raf = requestAnimationFrame(drawOverlay);
    return () => cancelAnimationFrame(raf);
  });

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    const sample = findNearestSample(v.currentTime);
    onLiveUpdate?.(sample, v.currentTime, v.duration || duration);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const handleSeek = (e) => {
    const t = Number(e.target.value);
    if (videoRef.current) {
      videoRef.current.currentTime = t;
      setCurrentTime(t);
    }
  };

  const handleSpeedChange = (s) => {
    setSpeed(s);
    if (videoRef.current) videoRef.current.playbackRate = s;
  };

  const handleCaptureCurrentFrame = async () => {
    const v = videoRef.current;
    if (!v) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth || 1280;
    c.height = v.videoHeight || 720;
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', 0.92);
    const res = await fetch(`/api/drone/capture-frame${clipQuery}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ imageDataUrl: dataUrl }),
    });
    if (res.ok) {
      setCaptureMsg('Frame saved!');
      setTimeout(() => setCaptureMsg(''), 2000);
      onFrameCaptured?.();
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#0f172a' }}>
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          loop
          onLoadedMetadata={(e) => {
            if (seekRequest) e.currentTarget.currentTime = Math.min(seekRequest.time, e.currentTarget.duration);
            setDuration(e.currentTarget.duration || 0);
            handleTimeUpdate();
          }}
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onClick={togglePlay}
          style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'pointer' }}
        />
        <canvas
          ref={canvasRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
          }}
        />
      </div>

      {/* Video Transport Controls */}
      <div
        style={{
          background: '#1e293b',
          borderTop: '1px solid #334155',
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          color: '#f8fafc',
          fontSize: 12,
        }}
      >
        <button
          className="btn-primary"
          onClick={togglePlay}
          style={{ width: 'auto', padding: '7px 14px' }}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
          {playing ? 'Pause' : 'Play Video'}
        </button>

        <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 96 }}>
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>

        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.1}
          value={currentTime}
          onChange={handleSeek}
          style={{ flex: 1, cursor: 'pointer' }}
        />

        <div style={{ display: 'flex', gap: 4 }}>
          {[0.5, 1, 1.5].map((s) => (
            <button
              key={s}
              onClick={() => handleSpeedChange(s)}
              style={{
                padding: '4px 8px',
                borderRadius: 5,
                border: '1px solid #475569',
                background: speed === s ? '#2563eb' : '#0f172a',
                color: '#fff',
                fontSize: 11,
                fontWeight: 600,
              }}
            >
              {s}x
            </button>
          ))}
        </div>

        <button
          className="btn-top"
          onClick={handleCaptureCurrentFrame}
          title="Save current video frame to dataset"
        >
          <Camera size={14} /> {captureMsg || 'Capture Frame'}
        </button>
      </div>
    </div>
  );
}
