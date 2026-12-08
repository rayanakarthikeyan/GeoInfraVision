const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { DATA_DIR } = require('./db');
const clipReviews = require('./demo/clip-reviews.json');

const root = path.join(DATA_DIR, 'analyzer_clips');
const clipIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const execute = promisify(execFile);

function scenePaths(dir, id = null) {
  return {
    dir, id,
    orthoDir: path.join(dir, 'orthomosaics'),
    layerDir: path.join(dir, 'geojson'),
    imageDir: path.join(dir, 'drone_images'),
    videoDir: path.join(dir, 'drone_videos'),
  };
}

function getClip(id) {
  if (typeof id !== 'string' || !clipIdPattern.test(id)) return null;
  const scene = scenePaths(path.join(root, id), id);
  try {
    const clip = JSON.parse(fs.readFileSync(path.join(scene.dir, 'clip.json'), 'utf8'));
    return { ...scene, clip };
  } catch {
    return null;
  }
}

function listClips() {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => getClip(name))
    .filter(Boolean)
    .sort((a, b) => b.clip.addedAt.localeCompare(a.clip.addedAt))
    .map(({ id, clip }) => ({ id, name: clip.name, sizeBytes: clip.sizeBytes, uploadedAt: clip.addedAt }));
}

async function runAnalysis(python, pipelineDir, name, args) {
  const { stdout } = await execute(python, [path.join(pipelineDir, name), ...args], {
    timeout: 300_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1' },
  });
  const result = JSON.parse(stdout.trim().split('\n').at(-1));
  if (!result.ok) throw new Error(result.error || 'Processing failed.');
  return result;
}

async function applyClipReview(scene, videoPath, sizeBytes) {
  if (!Object.values(clipReviews).some((record) => record.sizeBytes === sizeBytes)) return;
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(videoPath)) hash.update(chunk);
  const match = clipReviews[hash.digest('hex')];
  if (!match) return;
  await Promise.all([
    fs.promises.writeFile(path.join(scene.dir, 'reviewed_buildings.json'),
      JSON.stringify({ ...match.review, video_file: path.basename(videoPath) })),
    fs.promises.writeFile(path.join(scene.dir, 'analysis_notes.json'), JSON.stringify(match.notes)),
  ]);
}

async function saveClip(file, fps, python, pipelineDir) {
  const id = randomUUID();
  const scene = scenePaths(path.join(root, id), id);
  const videoPath = path.join(scene.videoDir, file.filename);
  try {
    await fs.promises.mkdir(scene.videoDir, { recursive: true });
    await fs.promises.rename(file.path, videoPath);
    await applyClipReview(scene, videoPath, file.size);
    const frames = await runAnalysis(python, pipelineDir, 'video_ingest.py',
      ['--video', videoPath, '--fps', String(fps), '--data-dir', scene.dir]);
    const analysis = await runAnalysis(python, pipelineDir, 'video_analyze.py',
      ['--video', videoPath, '--source', file.originalname, '--data-dir', scene.dir]);
    if (!analysis.timeline_samples) throw new Error('The clip could not be decoded for frame analysis.');
    const clip = { name: file.originalname, sizeBytes: file.size, addedAt: new Date().toISOString() };
    const record = path.join(scene.dir, 'clip.json');
    await fs.promises.writeFile(record + '.tmp', JSON.stringify(clip));
    await fs.promises.rename(record + '.tmp', record);
    return { ...analysis, frames_extracted: frames.frames_extracted, clipId: id, file: file.filename, sizeBytes: file.size };
  } catch (error) {
    // Both locations belong to this upload. Published clips have a different directory and ID.
    await Promise.allSettled([
      fs.promises.rm(scene.dir, { recursive: true, force: true }),
      fs.promises.rm(file.path, { force: true }),
    ]);
    throw error;
  }
}

module.exports = { getClip, listClips, saveClip, scenePaths };
