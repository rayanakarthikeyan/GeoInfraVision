const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { createHash, randomUUID } = require('crypto');
const { spawn } = require('child_process');
const { db, DATA_DIR, findUser, verifyPassword, createSession, getSession, deleteSession } = require('./db');
const { surveyRoutes } = require('./survey-routes');
const { getClip, listClips, saveClip, scenePaths } = require('./analyzer-clips');
const { maintenanceRoutes } = require('./maintenance-routes');

const app = express();
const PORT = process.env.PORT || 4000;

const ROOT_DIR = path.join(__dirname, '..');
const ORTHO_DIR = path.join(DATA_DIR, 'orthomosaics');
const DRONE_DIR = path.join(DATA_DIR, 'drone_images');
const VIDEO_DIR = path.join(DATA_DIR, 'drone_videos');
const PIPELINE_DIR = path.join(ROOT_DIR, 'pipeline');
const FRONTEND_DIST = path.join(ROOT_DIR, 'frontend', 'dist');
const VENV_PYTHON = process.platform === 'win32'
  ? path.join(ROOT_DIR, '.venv', 'Scripts', 'python.exe')
  : path.join(ROOT_DIR, '.venv', 'bin', 'python');
const PYTHON_BIN = process.env.GEOHEX_PYTHON || (fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : 'python');

fs.mkdirSync(DRONE_DIR, { recursive: true });
fs.mkdirSync(VIDEO_DIR, { recursive: true });

const videoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, VIDEO_DIR),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${randomUUID()}_${safeName.slice(-160)}`);
  },
});

const uploadVideo = multer({
  storage: videoStorage,
  limits: { fileSize: 1024 * 1024 * 1024 }, // 1 GB local video limit
});

// In-memory local drone connection state
let droneLinkState = {
  connected: false,
  mode: null, // 'usb_capture' | 'rtsp_url' | 'local_sim'
  streamUrl: '',
  connectedAt: null,
};

const ALLOWED_LAYERS = new Set(['wards', 'roads', 'buildings', 'drainage_buffer', 'complaints']);

app.use(cors());
app.use(express.json({ limit: '10mb' }));

const SESSION_COOKIE = 'geohex_session';
const COOKIE_OPTIONS = { httpOnly: true, sameSite: 'strict', path: '/' };

function sessionToken(req) {
  const auth = req.headers.authorization || '';
  return auth.startsWith('Bearer ') ? auth.slice(7) : null;
}

function requireAuth(req, res, next) {
  if (req.session) return next();
  const cookie = ['GET', 'HEAD'].includes(req.method) &&
    req.headers.cookie?.match(/(?:^|;\s*)geohex_session=([a-f0-9]{48})(?:;|$)/)?.[1];
  const token = sessionToken(req) || cookie;
  const session = getSession(token);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  req.session = session;
  next();
}

function requireAdmin(req, res, next) {
  if (req.session.access !== 'admin') return res.status(403).json({ error: 'Super Admin access is required.' });
  next();
}

function sessionProfile(session) {
  return {
    role: session.role, access: session.access, username: session.username, name: session.display_name,
    localAdministrator: session.user_id === null,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: 'GeoHex', mode: '100% Local Offline' });
});

app.post('/api/auth/login', (req, res) => {
  const { password, username } = req.body || {};
  if (typeof password !== 'string' || !password || password.length > 128) {
    return res.status(400).json({ error: 'Password is required.' });
  }
  if (username != null && (typeof username !== 'string' || username.length > 40)) {
    return res.status(400).json({ error: 'Enter a valid username.' });
  }
  const name = username?.trim();
  const user = name ? findUser(name) : null;
  if (name ? !user || !verifyPassword(password, user) : !verifyPassword(password)) {
    return res.status(401).json({ error: 'The sign-in details are incorrect.' });
  }
  const token = createSession(user);
  res.cookie(SESSION_COOKIE, token, COOKIE_OPTIONS).json({ token, ...sessionProfile(getSession(token)) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = sessionToken(req);
  if (token) deleteSession(token);
  res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS).json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.cookie(SESSION_COOKIE, req.session.token, COOKIE_OPTIONS).json({ authenticated: true, ...sessionProfile(req.session) });
});

app.use('/api/surveys', surveyRoutes({ requireAuth, pythonBin: PYTHON_BIN, pipelineDir: PIPELINE_DIR }));
app.use('/api/maintenance', maintenanceRoutes({ requireAuth, pythonBin: PYTHON_BIN, pipelineDir: PIPELINE_DIR }));

// The older analyzer operates on shared local files accessible to the administrator.
app.use('/orthomosaics', requireAuth, requireAdmin, express.static(ORTHO_DIR, { fallthrough: false }));
app.use('/videos', requireAuth, requireAdmin, express.static(VIDEO_DIR, { fallthrough: false }));
app.use('/api', requireAuth, requireAdmin);

const liveScene = scenePaths(DATA_DIR);

app.use('/api', (req, res, next) => {
  req.analyzerScene = req.query.clip === undefined ? liveScene : getClip(req.query.clip);
  if (!req.analyzerScene) return res.status(404).json({ error: 'Drone clip not found.' });
  next();
});

app.get('/api/analyzer/clips', (_req, res) => res.json({ clips: listClips() }));

function readEnhancement(scene, source) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(scene.dir, 'enhancement.json'), 'utf8'));
    if (info.source !== source ||
      !/^enhanced-[a-f0-9]{32}\.(?:mp4|webm)$/.test(info.video) ||
      !/^enhanced-[a-f0-9]{32}\.json$/.test(info.timeline) ||
      !fs.existsSync(path.join(scene.dir, info.video)) ||
      !fs.existsSync(path.join(scene.dir, info.timeline))) return null;
    return info;
  } catch { return null; }
}

function sceneVideoName(scene) {
  try { return JSON.parse(fs.readFileSync(path.join(scene.orthoDir, 'metadata.json'), 'utf8')).video_file; } catch { return null; }
}

app.get('/api/analyzer/enhanced/:filename', (req, res, next) => {
  const scene = req.analyzerScene;
  const info = readEnhancement(scene, sceneVideoName(scene));
  if (!info || info.video !== req.params.filename) return res.status(404).json({ error: 'Enhanced video not found.' });
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(info.video, { root: scene.dir }, (error) => { if (error) next(error); });
});

app.get('/api/analyzer/clips/:id/:asset/:filename', (req, res, next) => {
  const clip = getClip(req.params.id);
  const { asset, filename } = req.params;
  const dir = asset === 'video' ? clip?.videoDir : asset === 'image' ? clip?.orthoDir : null;
  const allowed = asset === 'video' ? /\.(mp4|mov|avi|mkv|webm)$/i : /\.(png|jpe?g)$/i;
  if (!dir || path.basename(filename) !== filename || !allowed.test(filename)) {
    return res.status(404).json({ error: 'Clip asset not found.' });
  }
  res.sendFile(filename, { root: dir, dotfiles: 'deny' }, (error) => {
    if (error) next(error);
  });
});

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

let imageFingerprint;
function activeYoloDetections(scene, metadataBytes, metadata) {
  try {
    const result = JSON.parse(fs.readFileSync(path.join(scene.layerDir, 'yolov8_detections.json'), 'utf-8'));
    if (!metadataBytes) {
      metadataBytes = fs.readFileSync(path.join(scene.orthoDir, 'metadata.json'));
      metadata = JSON.parse(metadataBytes);
    }
    const imageName = metadata?.image_file;
    if (result.engine !== 'ultralytics-yolov8' || result.metadata_sha256 !== sha256(metadataBytes) ||
        typeof imageName !== 'string' || path.basename(imageName) !== imageName ||
        !['roads', 'buildings'].every((layer) => result.layers?.[layer]?.type === 'FeatureCollection' &&
          Array.isArray(result.layers[layer].features))) {
      return null;
    }

    const imagePath = path.join(scene.orthoDir, imageName);
    const { ino, size, mtimeNs, ctimeNs } = fs.statSync(imagePath, { bigint: true });
    const key = `${imagePath}:${ino}:${size}:${mtimeNs}:${ctimeNs}`;
    if (imageFingerprint?.key !== key) {
      imageFingerprint = { key, hash: sha256(fs.readFileSync(imagePath)) };
    }
    return result.image_sha256 === imageFingerprint.hash ? result : null;
  } catch {
    return null;
  }
}

app.get('/api/orthomosaic', requireAuth, (req, res) => {
  const scene = req.analyzerScene;
  const metaPath = path.join(scene.orthoDir, 'metadata.json');
  let metadata = null;
  let metadataBytes;
  if (fs.existsSync(metaPath)) {
    try {
      metadataBytes = fs.readFileSync(metaPath);
      metadata = JSON.parse(metadataBytes);
    } catch {
      return res.status(422).json({ error: 'Corrupted orthomosaic metadata.json file.' });
    }
  }
  let droneImages = [];
  if (fs.existsSync(scene.imageDir)) {
    droneImages = fs.readdirSync(scene.imageDir).filter((f) => /\.(jpe?g|png|tif?f)$/i.test(f));
  }
  const videoFile = metadata?.video_file;
  const videoAvailable = typeof videoFile === 'string' && path.basename(videoFile) === videoFile &&
    fs.statSync(path.join(scene.videoDir, videoFile), { throwIfNoEntry: false })?.isFile();
  const detections = metadata && activeYoloDetections(scene, metadataBytes, metadata);
  const enhancement = videoAvailable && readEnhancement(scene, videoFile);
  const assetPath = scene.id && `/api/analyzer/clips/${scene.id}`;
  let analysisNotes = null;
  try { analysisNotes = JSON.parse(fs.readFileSync(path.join(scene.dir, 'analysis_notes.json'), 'utf8')); } catch {}
  res.json({
    metadata,
    analysisNotes,
    enhancement: enhancement ? {
      ...enhancement, url: `/api/analyzer/enhanced/${enhancement.video}${scene.id ? '?clip=' + scene.id : ''}`,
    } : null,
    detectionEngine: detections?.engine ?? null,
    imageUrl: metadata ? `${assetPath ? assetPath + '/image' : '/orthomosaics'}/${encodeURIComponent(metadata.image_file)}` : null,
    videoUrl: videoAvailable ? `${assetPath ? assetPath + '/video' : '/videos'}/${encodeURIComponent(videoFile)}` : null,
    droneImageCount: droneImages.length,
    droneImages: droneImages.slice(0, 20),
  });
});

app.get('/api/video/timeline', requireAuth, (req, res) => {
  const scene = req.analyzerScene;
  const enhanced = req.query.variant === 'enhanced' && readEnhancement(scene, sceneVideoName(scene));
  const tlPath = enhanced ? path.join(scene.dir, enhanced.timeline) : path.join(scene.layerDir, 'video_timeline.json');
  if (!fs.existsSync(tlPath)) {
    return res.json({ duration_sec: 0, width: 0, height: 0, samples: [] });
  }
  try {
    res.json(JSON.parse(fs.readFileSync(tlPath, 'utf-8')));
  } catch {
    res.status(422).json({ error: 'Corrupted video_timeline.json' });
  }
});

function readGeoJsonSafe(layer, scene) {
  if (!ALLOWED_LAYERS.has(layer)) {
    return { error: `Unknown layer '${layer}'.`, status: 400 };
  }
  if (layer === 'roads' || layer === 'buildings') {
    const detections = activeYoloDetections(scene);
    if (detections) return { data: detections.layers[layer], status: 200 };
  }
  const filePath = path.join(scene.layerDir, `${layer}.geojson`);
  if (!fs.existsSync(filePath)) {
    return {
      error: `Missing GeoJSON file: data/geojson/${layer}.geojson. Run AI detection or generate demo data.`,
      status: 404,
    };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
      return {
        error: `Invalid GeoJSON structure in ${layer}.geojson (expected FeatureCollection).`,
        status: 422,
      };
    }
    return { data: parsed, status: 200 };
  } catch (err) {
    return {
      error: `Corrupted GeoJSON file (${layer}.geojson): ${err.message}`,
      status: 422,
    };
  }
}

function applyReviewsToLayer(layer, fc, clipId) {
  if (layer !== 'buildings' && layer !== 'roads') return fc;
  const rows = db
    .prepare('SELECT feature_id, feature_type, decision, ward_id, geometry_json, notes, created_at FROM review_logs WHERE clip_id IS ? ORDER BY id ASC')
    .all(clipId);

  const latestByFeature = new Map();
  const manualBuildings = [];

  for (const row of rows) {
    latestByFeature.set(row.feature_id, row);
    if (layer === 'buildings' && row.feature_type === 'manual_building' && row.decision === 'Accept' && row.geometry_json) {
      try {
        const geom = JSON.parse(row.geometry_json);
        manualBuildings.push({
          type: 'Feature',
          properties: {
            id: row.feature_id,
            ward_id: row.ward_id || 'MANUAL',
            structure_type: 'manual_annotation',
            confidence: 1.0,
            source: 'manual_hitl',
            review_status: 'accepted',
            notes: row.notes || 'Manually annotated by officer',
            reviewed_at: row.created_at,
          },
          geometry: geom,
        });
      } catch {
        // Skip malformed stored geometry
      }
    }
  }

  const updatedFeatures = fc.features.map((feat) => {
    const fid = feat.properties?.id;
    const rev = fid ? latestByFeature.get(fid) : null;
    if (!rev) return feat;
    return {
      ...feat,
      properties: {
        ...feat.properties,
        review_status: rev.decision === 'Accept' ? 'accepted' : 'rejected',
        reviewed_at: rev.created_at,
        review_notes: rev.notes || '',
      },
    };
  });

  // Deduplicate manual buildings by feature_id (latest wins)
  const manualMap = new Map();
  for (const mb of manualBuildings) {
    manualMap.set(mb.properties.id, mb);
  }

  return {
    ...fc,
    features: [...updatedFeatures, ...manualMap.values()],
  };
}

app.get('/api/geojson/:layer', requireAuth, (req, res) => {
  const { layer } = req.params;
  const result = readGeoJsonSafe(layer, req.analyzerScene);
  if (result.error) {
    return res.status(result.status).json({ error: result.error, layer });
  }
  const merged = applyReviewsToLayer(layer, result.data, req.analyzerScene.id);
  res.json(merged);
});

app.get('/api/reviews', requireAuth, (req, res) => {
  const logs = db
    .prepare('SELECT id, feature_id, feature_type, decision, ward_id, notes, reviewer, created_at FROM review_logs WHERE clip_id IS ? ORDER BY id DESC LIMIT 200')
    .all(req.analyzerScene.id);
  res.json({ logs });
});

app.post('/api/reviews', requireAuth, (req, res) => {
  const { feature_id, feature_type, decision, ward_id, geometry, notes } = req.body || {};
  if (!feature_id || !feature_type || !['Accept', 'Reject'].includes(decision)) {
    return res.status(400).json({ error: 'feature_id, feature_type, and decision (Accept|Reject) are required.' });
  }
  const createdAt = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO review_logs (feature_id, feature_type, decision, ward_id, geometry_json, notes, reviewer, created_at, clip_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const info = stmt.run(
    String(feature_id),
    String(feature_type),
    decision,
    ward_id ? String(ward_id) : null,
    geometry ? JSON.stringify(geometry) : null,
    notes ? String(notes) : '',
    req.session.role,
    createdAt,
    req.analyzerScene.id
  );
  res.status(201).json({
    id: info.lastInsertRowid,
    feature_id,
    feature_type,
    decision,
    ward_id,
    created_at: createdAt,
  });
});

app.get('/api/export/geojson', requireAuth, (req, res) => {
  const scene = req.analyzerScene;
  const roadsRes = readGeoJsonSafe('roads', scene);
  const bldgsRes = readGeoJsonSafe('buildings', scene);
  const features = [];
  if (!roadsRes.error) {
    const mergedRoads = applyReviewsToLayer('roads', roadsRes.data, scene.id);
    for (const f of mergedRoads.features) {
      if (f.properties?.review_status !== 'rejected') {
        features.push({ ...f, properties: { ...f.properties, layer: 'road' } });
      }
    }
  }
  if (!bldgsRes.error) {
    const mergedBldgs = applyReviewsToLayer('buildings', bldgsRes.data, scene.id);
    for (const f of mergedBldgs.features) {
      if (f.properties?.review_status !== 'rejected') {
        features.push({ ...f, properties: { ...f.properties, layer: 'building' } });
      }
    }
  }
  const payload = {
    type: 'FeatureCollection',
    name: 'geohex_reviewed_infrastructure',
    exported_at: new Date().toISOString(),
    features,
  };
  res.setHeader('Content-Type', 'application/geo+json');
  res.setHeader('Content-Disposition', 'attachment; filename="geohex_reviewed_layers.geojson"');
  res.send(JSON.stringify(payload, null, 2));
});

const enhancing = new Set();
app.post('/api/pipeline/run', requireAuth, (req, res) => {
  const { step } = req.body || {};
  const scene = req.analyzerScene;
  if (scene.id && !['detect', 'timeline', 'enhance'].includes(step)) {
    return res.status(400).json({ error: 'Saved clips already have a panorama. Select the live workspace for live-frame stitching or ODM.' });
  }
  const scriptMap = {
    odm: path.join(PIPELINE_DIR, 'odm_stitch.py'),
    detect: path.join(PIPELINE_DIR, 'ai_detect.py'),
    analyze: path.join(PIPELINE_DIR, 'video_analyze.py'),
    timeline: path.join(PIPELINE_DIR, 'video_analyze.py'),
    enhance: path.join(PIPELINE_DIR, 'video_enhance.py'),
  };
  const scriptPath = Object.hasOwn(scriptMap, step) && scriptMap[step];
  if (!scriptPath || !fs.existsSync(scriptPath)) {
    return res.status(400).json({ error: 'Invalid pipeline step.' });
  }

  const args = step === 'analyze' ? [scriptPath, '--source', 'Live Drone Capture'] : [scriptPath, '--json-status'];
  if (step === 'detect' || step === 'analyze') args.push('--data-dir', scene.dir);
  if (step === 'timeline' || step === 'enhance') {
    const filename = sceneVideoName(scene);
    if (typeof filename !== 'string' || path.basename(filename) !== filename ||
        !fs.statSync(path.join(scene.videoDir, filename), { throwIfNoEntry: false })?.isFile()) {
      return res.status(404).json({ error: 'The original clip is unavailable.' });
    }
    args.splice(1, 1, '--video', path.join(scene.videoDir, filename), '--data-dir', scene.dir);
    if (step === 'timeline') args.push('--timeline-only');
    if (step === 'enhance') {
      if (enhancing.has(scene.dir)) return res.status(409).json({ error: 'Enhancement is already running for this clip.' });
      enhancing.add(scene.dir);
    }
  }
  const child = spawn(PYTHON_BIN, args, { cwd: ROOT_DIR });
  let stdout = '';
  let stderr = '';
  let spawnError;
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.stderr.on('data', (d) => { stderr += d.toString(); });
  child.on('error', (error) => { spawnError = error.message; });

  child.on('close', (code) => {
    if (step === 'enhance') enhancing.delete(scene.dir);
    const status = code === 0 ? 'completed' : 'warning';
    let message = (spawnError || stdout || stderr || `Exited with code ${code}`).trim();
    if (['detect', 'timeline', 'enhance'].includes(step)) {
      try {
        const result = JSON.parse(stdout.trim().split('\n').at(-1));
        if (!result.ok) message = result.error;
        else if (step === 'timeline') message = `Rebuilt analysis for ${result.timeline_samples} frames.`;
        else if (step === 'enhance') message = `Enhanced ${result.frames} frames using ${result.method}.`;
        else message = `YOLOv8 found ${result.roads_detected} road surface candidates and ${result.buildings_detected} building candidates.`;
      } catch {
        message = (spawnError || stderr || stdout || message).trim();
      }
    }
    db.prepare('INSERT INTO pipeline_runs (step, status, message, created_at) VALUES (?, ?, ?, ?)').run(
      step,
      status,
      message.slice(0, 1000),
      new Date().toISOString()
    );
    res.json({ ok: code === 0, step, code, output: message });
  });
});

// List uploaded local drone videos
app.get('/api/drone/videos', requireAuth, (_req, res) => {
  const files = fs.existsSync(VIDEO_DIR)
    ? fs
        .readdirSync(VIDEO_DIR)
        .filter((f) => /\.(mp4|mov|avi|mkv|webm)$/i.test(f))
        .map((f) => {
          const stat = fs.statSync(path.join(VIDEO_DIR, f));
          return { name: f, sizeBytes: stat.size, uploadedAt: stat.mtime.toISOString() };
        })
    : [];
  res.json({ videos: [...listClips(), ...files] });
});

app.post('/api/drone/upload-video', requireAuth, uploadVideo.single('video'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No video file uploaded.' });
  const fps = Number(req.body?.fps ?? 1.5);
  if (!Number.isFinite(fps) || fps < 0.5 || fps > 5 || !/\.(mp4|mov|avi|mkv|webm)$/i.test(req.file.filename)) {
    await fs.promises.rm(req.file.path, { force: true }).catch(() => {});
    return res.status(400).json({ error: 'Choose a supported video and a keyframe rate between 0.5 and 5 FPS.' });
  }
  let result;
  try {
    result = await saveClip(req.file, fps, PYTHON_BIN, PIPELINE_DIR);
  } catch (error) {
    console.error('Drone clip analysis failed:', String(error.stderr || error.message).slice(-1500));
    return res.status(422).json({ ok: false, error: 'The clip could not be analyzed. Check Python and OpenCV or try an H.264 MP4.' });
  }
  db.prepare('INSERT INTO pipeline_runs (step, status, message, created_at) VALUES (?, ?, ?, ?)').run(
    'video_ingest_and_analyze', 'completed', JSON.stringify(result).slice(0, 1000), new Date().toISOString()
  );
  res.status(201).json(result);
});

// Live drone connection endpoints
app.get('/api/drone/status', requireAuth, (_req, res) => {
  res.json(droneLinkState);
});

app.post('/api/drone/connect', requireAuth, (req, res) => {
  const { mode, streamUrl } = req.body || {};
  if (!['usb_capture', 'rtsp_url', 'local_sim'].includes(mode)) {
    return res.status(400).json({ error: 'Invalid drone connection mode.' });
  }
  droneLinkState = {
    connected: true,
    mode,
    streamUrl: streamUrl || '',
    connectedAt: new Date().toISOString(),
  };
  res.json(droneLinkState);
});

app.post('/api/drone/disconnect', requireAuth, (_req, res) => {
  droneLinkState = { connected: false, mode: null, streamUrl: '', connectedAt: null };
  res.json(droneLinkState);
});

// Capture a live drone frame (base64 JPEG) directly into data/drone_images/
app.post('/api/drone/capture-frame', requireAuth, (req, res) => {
  const { imageDataUrl } = req.body || {};
  if (!imageDataUrl || typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
    return res.status(400).json({ error: 'Valid base64 imageDataUrl is required.' });
  }
  const base64Data = imageDataUrl.split(',')[1];
  const filename = `live_drone_${Date.now()}.jpg`;
  const imageDir = req.analyzerScene.imageDir;
  const outPath = path.join(imageDir, filename);
  fs.writeFileSync(outPath, Buffer.from(base64Data, 'base64'));
  const totalImages = fs
    .readdirSync(imageDir)
    .filter((f) => /\.(jpe?g|png|tif?f)$/i.test(f)).length;
  res.status(201).json({ filename, totalImages });
});

// Analyze a single live drone frame in real time for municipal detailings
app.post('/api/drone/analyze-frame', requireAuth, (req, res) => {
  const { imageDataUrl } = req.body || {};
  if (!imageDataUrl || typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
    return res.status(400).json({ error: 'Valid base64 imageDataUrl is required.' });
  }
  const base64Data = imageDataUrl.split(',')[1];
  const tempPath = path.join(DATA_DIR, `live_temp_${Date.now()}.jpg`);
  fs.writeFileSync(tempPath, Buffer.from(base64Data, 'base64'));

  const analyzeScript = path.join(PIPELINE_DIR, 'video_analyze.py');
  const child = spawn(PYTHON_BIN, [analyzeScript, '--frame', tempPath], { cwd: ROOT_DIR });

  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.on('close', () => {
    try { fs.unlinkSync(tempPath); } catch {}
    try {
      const lines = stdout.trim().split('\n');
      res.json(JSON.parse(lines[lines.length - 1]));
    } catch {
      res.status(500).json({ ok: false, error: 'Failed to parse live frame analysis.' });
    }
  });
});

// Scan connected USB / B-to-C Drone Storage (e.g., IZI Drone DCIM folder on D:-Z:)
app.get('/api/drone/scan-usb', requireAuth, (_req, res) => {
  const drives = [];
  const files = [];
  const letters = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  for (const letter of letters) {
    const root = `${letter}:\\`;
    if (!fs.existsSync(root)) continue;
    drives.push(root);
    const candidates = [
      path.join(root, 'DCIM'),
      path.join(root, 'DCIM', '100MEDIA'),
      path.join(root, 'DCIM', '100IZI'),
      root,
    ];
    for (const dir of candidates) {
      if (!fs.existsSync(dir)) continue;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          if (ent.isFile() && /\.(mp4|mov|avi|jpg|jpeg)$/i.test(ent.name)) {
            const full = path.join(dir, ent.name);
            const stat = fs.statSync(full);
            files.push({
              name: ent.name,
              path: full,
              drive: root,
              type: /\.(mp4|mov|avi)$/i.test(ent.name) ? 'video' : 'image',
              sizeMB: +(stat.size / (1024 * 1024)).toFixed(1),
            });
          }
          if (files.length >= 40) break;
        }
      } catch {
        // Ignore protected system folders
      }
      if (files.length >= 40) break;
    }
  }
  res.json({ drives, files });
});

// Import and analyze a video directly from a connected USB / B-to-C IZI Drone drive
app.post('/api/drone/import-usb', requireAuth, (req, res) => {
  const { filePath } = req.body || {};
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(400).json({ error: 'Selected drone file not found on USB drive.' });
  }
  const safeName = path.basename(filePath).replace(/[^a-zA-Z0-9._-]/g, '_');
  const destPath = path.join(VIDEO_DIR, `${Date.now()}_${safeName}`);
  fs.copyFileSync(filePath, destPath);

  const ingestScript = path.join(PIPELINE_DIR, 'video_ingest.py');
  const analyzeScript = path.join(PIPELINE_DIR, 'video_analyze.py');
  const child = spawn(PYTHON_BIN, [ingestScript, '--video', destPath, '--fps', '1.5'], { cwd: ROOT_DIR });
  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.on('close', () => {
    const analyzer = spawn(PYTHON_BIN, [analyzeScript, '--source', path.basename(filePath), '--video', destPath], { cwd: ROOT_DIR });
    let aOut = '';
    analyzer.stdout.on('data', (d) => { aOut += d.toString(); });
    analyzer.on('close', () => {
      try {
        const lines = aOut.trim().split('\n');
        res.json(JSON.parse(lines[lines.length - 1]));
      } catch {
        res.json({ ok: true, name: path.basename(filePath) });
      }
    });
  });
});

// Serve built React frontend in production/offline mode (no-cache on index.html)
if (fs.existsSync(FRONTEND_DIST)) {
  app.use(
    express.static(FRONTEND_DIST, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store');
        }
      },
    })
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
  });
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`GeoHex Local Server running at http://localhost:${PORT}`);
});
