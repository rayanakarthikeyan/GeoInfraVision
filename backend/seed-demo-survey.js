const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { DATA_DIR, db, findUser } = require('./db');
const { logActivity, readBoundary, readPlan, readRoad } = require('./survey-data');

const NAME = 'Demo · Sample locality road survey';
const LOCATION = 'Sample locality, Hyderabad area';
const BRIEF = 'Simulated before-and-after assessment of the same road segments. The maps, findings, and measurements are illustrative.';
const SOURCE = 'Simulated field measurements, segments R1 and R2';
const REVIEWER = 'Demo Super Admin';
const BOUNDS = [[17.3451, 78.3022], [17.3479, 78.3078]];
const [[south, west], [north, east]] = BOUNDS;
const BOUNDARY = readBoundary({
  type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

const VISITS = [
  {
    date: '2026-11-24', stage: 'Baseline', deficient: 400, file: 'road-baseline.png',
    title: 'Surface defects on R1 and R2',
    notes: 'The illustrative baseline marks distressed pavement on both road segments. The simulated field sheet records 400 m requiring repair.',
    latitude: 17.34664, longitude: 78.3043,
  },
  {
    date: '2026-12-07', stage: 'Follow-up', deficient: 120, file: 'road-follow-up.png',
    title: 'Residual surface defects on R2',
    notes: 'The illustrative follow-up shows repaired stretches on R1 and R2. The simulated field sheet records 120 m still requiring repair.',
    latitude: 17.3459, longitude: 78.3064,
  },
];

function seedDemoSurvey() {
  const originals = path.join(DATA_DIR, 'surveys', 'originals');
  fs.mkdirSync(originals, { recursive: true });
  const written = [];
  try {
    return db.transaction(() => {
      const existing = db.prepare('SELECT id FROM survey_projects WHERE name = ? AND location = ? AND instructions = ?')
        .get(NAME, LOCATION, BRIEF);
      if (existing) return existing.id;

      const projectId = db.prepare(`
        INSERT INTO survey_projects (name, location, instructions, priority, boundary_json, operator_id, created_at)
        VALUES (?, ?, ?, 'Routine', ?, ?, ?)
      `).run(NAME, LOCATION, BRIEF, JSON.stringify(BOUNDARY), findUser('demo-operator').id, VISITS[0].date + 'T03:00:00Z').lastInsertRowid;

      const insertVisit = db.prepare(`
        INSERT INTO survey_visits (project_id, reason, status, plan_json, road_json, review_note, reviewed_by, reviewed_at, created_at)
        VALUES (?, ?, 'approved', ?, ?, ?, ?, ?, ?)
      `);
      const insertMedia = db.prepare(`
        INSERT INTO survey_media (visit_id, kind, name, filename, size_bytes, checksum, metadata_json, uploaded_at)
        VALUES (?, 'orthomosaic', ?, ?, ?, ?, ?, ?)
      `);
      const insertFinding = db.prepare(`
        INSERT INTO survey_findings (visit_id, title, category, notes, source, media_id, latitude, longitude,
          status, review_note, created_at)
        VALUES (?, ?, 'Roads', ?, 'Simulated field observation', ?, ?, ?, 'accepted', ?, ?)
      `);
      for (const visit of VISITS) {
        const created = visit.date + 'T03:00:00Z';
        const reviewed = visit.date + 'T10:30:00Z';
        const plan = readPlan({ captured_on: visit.date, aircraft: 'IZI Mini (simulated visit)' });
        const road = readRoad({ assessed_m: 1000, deficient_m: visit.deficient, network_m: 1200, source: SOURCE });
        const visitId = insertVisit.run(projectId, `${visit.stage} road assessment`, JSON.stringify(plan),
          JSON.stringify(road), 'Demonstration approval. Both visits use the same illustrative segments and measurement criteria.',
          REVIEWER, reviewed, created).lastInsertRowid;
        const image = fs.readFileSync(path.join(__dirname, 'demo', visit.file));
        const filename = `${randomUUID()}.png`;
        const target = path.join(originals, filename);
        fs.writeFileSync(target, image, { flag: 'wx' });
        written.push(target);
        const metadata = { bounds: BOUNDS, crs: 'EPSG:3857', width: 1200, height: 600, warnings: ['Simulated map overlay'] };
        const mediaId = insertMedia.run(visitId, `Demo ${visit.stage.toLowerCase()} road plan.png`, filename,
          image.length, createHash('sha256').update(image).digest('hex'), JSON.stringify(metadata), created).lastInsertRowid;
        insertFinding.run(visitId, visit.title, visit.notes, mediaId, visit.latitude, visit.longitude,
          'Accepted for the demonstration using the linked illustrative road plan.', reviewed);
      }
      logActivity(projectId, REVIEWER, 'Prepared two approved simulated surveys for the prototype.');
      return projectId;
    }).immediate();
  } catch (error) {
    for (const target of written) fs.rmSync(target, { force: true });
    throw error;
  }
}

function seedAnalyzerScene() {
  const sourceRoot = path.join(__dirname, '..', 'data');
  if (DATA_DIR === sourceRoot) return;

  const directory = path.join(DATA_DIR, 'orthomosaics');
  const metadata = path.join(directory, 'metadata.json');
  const panoramaName = 'Sample panorama for AI screening';
  const existing = fs.existsSync(metadata) ? JSON.parse(fs.readFileSync(metadata, 'utf8')) : null;
  if (existing && existing.name !== panoramaName) return;

  const sourceScene = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'orthomosaics', 'metadata.json'), 'utf8'));
  const sourceVideoDir = path.join(sourceRoot, 'drone_videos');
  const sourceVideo = sourceScene.video_file;
  const hasVideo = sourceScene.image_file === 'ward_orthomosaic.png' &&
    typeof sourceVideo === 'string' && path.basename(sourceVideo) === sourceVideo &&
    fs.statSync(path.join(sourceVideoDir, sourceVideo), { throwIfNoEntry: false })?.isFile();
  if (existing && !hasVideo && existing.municipal_summary) return;

  fs.mkdirSync(directory, { recursive: true });
  const imageFile = 'demo-panorama.png';
  fs.copyFileSync(path.join(sourceRoot, 'orthomosaics', 'ward_orthomosaic.png'), path.join(directory, imageFile));
  const panorama = {
    name: panoramaName, image_file: imageFile, crs: 'pixel',
    width: 1824, height: 707, bounds: [[0, 0], [707, 1824]], stitch_method: 'Sample OpenCV panorama',
    ...(sourceScene.image_file === 'ward_orthomosaic.png' && sourceScene.municipal_summary
      ? { municipal_summary: sourceScene.municipal_summary, sample_panorama: true } : {}),
  };

  let scene = panorama;
  if (hasVideo) {
    const videoDir = path.join(DATA_DIR, 'drone_videos');
    const imageDir = path.join(DATA_DIR, 'drone_images');
    const layerDir = path.join(DATA_DIR, 'geojson');
    for (const dir of [videoDir, imageDir, layerDir]) fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(sourceVideoDir, sourceVideo), path.join(videoDir, sourceVideo));

    const timelineFile = 'video_timeline.json';
    const timelinePath = path.join(sourceRoot, 'geojson', timelineFile);
    const timeline = fs.existsSync(timelinePath) ? JSON.parse(fs.readFileSync(timelinePath, 'utf8')) : null;
    const hasTimeline = Array.isArray(timeline?.samples) && timeline.samples.length === sourceScene.timeline_samples;
    if (hasTimeline) fs.copyFileSync(timelinePath, path.join(layerDir, timelineFile));
    for (const name of ['roads.geojson', 'buildings.geojson']) {
      const input = path.join(sourceRoot, 'geojson', name);
      if (fs.existsSync(input)) fs.copyFileSync(input, path.join(layerDir, name));
    }

    const sourceImageDir = path.join(sourceRoot, 'drone_images');
    const prefix = `${path.parse(sourceVideo).name}_frame_`;
    const keyframes = fs.readdirSync(sourceImageDir).filter((name) => name.startsWith(prefix) && /\.jpe?g$/i.test(name));
    for (const name of keyframes) fs.copyFileSync(path.join(sourceImageDir, name), path.join(imageDir, name));
    scene = { ...sourceScene, image_file: imageFile, image_count: keyframes.length,
      timeline_samples: hasTimeline ? timeline.samples.length : 0 };
  }

  const pending = `${metadata}.${randomUUID()}.tmp`;
  fs.writeFileSync(pending, JSON.stringify(scene, null, 2), { flag: 'wx' });
  fs.renameSync(pending, metadata);
}

module.exports = { seedAnalyzerScene, seedDemoSurvey };
