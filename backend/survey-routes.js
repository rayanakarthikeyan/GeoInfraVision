const express = require('express');
const multer = require('multer');
const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { db, DATA_DIR, changeLocalPassword, createUser, findUser, verifyPassword } = require('./db');
const {
  CATEGORIES, CHECKLIST, SurveyError, getProject, getProjectDetail, getProjects, getVisit, logActivity,
  mediaView, now, readBoundary, readBounds, readNumber, readPlan, readRoad, readText,
  requireCondition, requireEditable, visitDetail,
} = require('./survey-data');

const userList = db.prepare('SELECT id, username, display_name, role FROM users ORDER BY display_name, username');
const newVisit = db.prepare('INSERT INTO survey_visits (project_id, reason, created_at) VALUES (?, ?, ?)');
const requestById = db.prepare('SELECT * FROM survey_requests WHERE id = ? AND project_id = ?');
const findMedia = db.prepare('SELECT * FROM survey_media WHERE id = ? AND visit_id = ?');
const findFinding = db.prepare('SELECT * FROM survey_findings WHERE id = ? AND visit_id = ?');
const findJob = db.prepare('SELECT * FROM survey_jobs WHERE id = ? AND visit_id = ?');
const findRunning = db.prepare("SELECT id FROM survey_jobs WHERE status = 'running'");
const addFinding = db.prepare(`
  INSERT INTO survey_findings (visit_id, title, category, notes, source, media_id, latitude, longitude, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const ALLOWED_MEDIA = {
  photo: new Set(['.jpg', '.jpeg', '.png']),
  video: new Set(['.mp4', '.mov']),
  orthomosaic: new Set(['.jpg', '.jpeg', '.png']),
};

const megabyte = 1024 * 1024;
const exec = promisify(execFile);

function adminOnly(req, _res, next) {
  if (req.session.access !== 'admin') return next(new SurveyError(403, 'Super Admin access is required.'));
  next();
}

function editableVisit(req, _res, next) {
  const context = getVisit(req.params.visitId, req.session);
  requireEditable(context.visit, req.session);
  req.survey = context;
  next();
}

function readOperator(value) {
  if (value === '' || value == null) return null;
  const id = Number(value);
  const exists = Number.isSafeInteger(id) && db.prepare("SELECT id FROM users WHERE id = ? AND role = 'operator'").get(id);
  requireCondition(exists, 'Select an existing Drone Survey Operator.');
  return id;
}

function csvCell(value) {
  if (value == null) return '""';
  if (typeof value === 'number') return String(value);
  const text = String(value);
  const safe = /^[\s]*[=+\-@]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function writeReport(res, project, survey) {
  const { stats, road, plan } = survey;
  const rows = [
    ['Section', 'Field', 'Value', 'Source'],
    ['Project', 'Name', project.name],
    ['Project', 'Location', project.location],
    ['Survey', 'ID', survey.id],
    ['Survey', 'Capture date', plan.captured_on, 'Flight log'],
    ['Survey', 'Aircraft', plan.aircraft, 'Flight log'],
    ['Survey', 'Status', survey.status],
    ['Survey', 'Approved by', survey.reviewed_by],
    ['Survey', 'Approved at', survey.reviewed_at],
    ['Survey', 'Review notes', survey.review_note],
    ['Evidence', 'Photos', stats.photos, 'Upload register'],
    ['Evidence', 'Geotagged photos', stats.geotagged, 'JPEG EXIF'],
    ['Evidence', 'Capture points inside boundary', stats.inside, 'JPEG EXIF and project boundary'],
    ['Evidence', 'Videos', stats.videos, 'Upload register'],
    ['Road assessment', 'Assessed length (m)', road?.assessed_m, road?.source],
    ['Road assessment', 'Deficient length (m)', road?.deficient_m, road?.source],
    ['Road assessment', 'Unassessed length (m)', road?.unassessed_m, road?.source],
    ['Road assessment', 'Deficient share of assessed length (%)', road && Number(road.deficiency_pct.toFixed(2)), road?.source],
    ...survey.media.map((item) => ['Media', item.kind, item.name, item.checksum]),
    ...survey.findings.filter((item) => item.status === 'accepted').flatMap((item) => [
      ['Finding', item.category, item.title, item.source],
      ['Finding', 'Observation notes', item.notes, item.source],
      ['Finding', 'Verification notes', item.review_note, 'AERIS verification'],
    ]),
  ];
  res.attachment(`survey-${survey.id}.csv`).type('text/csv').send(
    '\uFEFF' + rows.map((row) => Array.from({ length: 4 }, (_, index) => csvCell(row[index])).join(',')).join('\r\n')
  );
}

function renderPdf(python, script, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(python, [script], {
      timeout: 30_000, windowsHide: true, maxBuffer: 8 * megabyte, encoding: 'buffer',
      env: { ...process.env, PYTHONUTF8: '1' },
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if (error.code === 'ENOENT' || /No module named ['"](?:reportlab|PIL)['"]/.test(String(stderr))) {
        return reject(new SurveyError(503, 'PDF export requires Python with ReportLab and Pillow installed. Use CSV to download the survey now.'));
      }
      console.error('Survey PDF generation failed:', error.message);
      reject(new SurveyError(500, 'The PDF could not be generated. You can still download the CSV report.'));
    });
    child.stdin.on('error', () => {}); // execFile reports failures if the renderer exits before reading its input.
    child.stdin.end(JSON.stringify(input), 'utf8');
  });
}

async function digestFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function surveyRoutes({ requireAuth, pythonBin, pipelineDir }) {
  const router = express.Router();
  const surveyDir = path.join(DATA_DIR, 'surveys');
  const originals = path.join(surveyDir, 'originals');
  const jobDir = path.join(surveyDir, 'jobs');
  fs.mkdirSync(originals, { recursive: true });
  db.prepare("UPDATE survey_jobs SET status = 'failed', message = ?, finished_at = ? WHERE status = 'running'")
    .run('The server restarted during processing. Run the preview again.', now());

  const upload = multer({
    storage: multer.diskStorage({
      destination: originals,
      filename: (_req, file, callback) => callback(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
    }),
    limits: { fileSize: 1024 * megabyte, files: 1, fields: 4, fieldSize: 100 },
    fileFilter: (req, file, callback) => {
      const allowed = Object.hasOwn(ALLOWED_MEDIA, req.params.kind) && ALLOWED_MEDIA[req.params.kind];
      if (!allowed || !allowed.has(path.extname(file.originalname).toLowerCase())) {
        return callback(new SurveyError(415, 'Select a JPEG or PNG image, or an MP4 or MOV video in the video importer.'));
      }
      callback(null, true);
    },
  }).single('file');

  async function runMediaScript(args, timeout) {
    try {
      const { stdout } = await exec(pythonBin, [path.join(pipelineDir, 'survey_media.py'), ...args], {
        timeout, windowsHide: true, maxBuffer: 128 * 1024, env: { ...process.env, PYTHONUTF8: '1' },
      });
      return JSON.parse(stdout);
    } catch (error) {
      if (error.code === 'ENOENT' || /ModuleNotFoundError/.test(error.stderr || '')) {
        throw new SurveyError(503, 'Survey validation requires Python with OpenCV and NumPy installed.');
      }
      if (error.killed) throw new SurveyError(422, 'Processing timed out. Try a shorter video or smaller image.');
      let result;
      try {
        result = JSON.parse(error.stdout);
      } catch {
        throw new SurveyError(422, 'OpenCV could not read the selected file.');
      }
      throw new SurveyError(422, result.error?.slice(0, 450) || 'The selected file could not be processed.');
    }
  }

  router.use(requireAuth);

  router.get('/projects', (req, res) => {
    res.json({ projects: getProjects(req.session), checklist: CHECKLIST, categories: CATEGORIES });
  });

  router.get('/users', adminOnly, (_req, res) => res.json({ users: userList.all() }));

  router.post('/local-password', adminOnly, (req, res) => {
    requireCondition(req.session.user_id === null, 'Sign in as the local administrator to change this password.', 403);
    const { currentPassword, password } = req.body || {};
    requireCondition(typeof currentPassword === 'string' && currentPassword.length <= 128 && verifyPassword(currentPassword),
      'The current password is incorrect.', 400);
    requireCondition(typeof password === 'string' && password.length >= 8 && password.length <= 128 && password !== currentPassword,
      'Enter a different password of 8–128 characters.');
    changeLocalPassword(password, req.session.token);
    res.json({ ok: true });
  });

  router.post('/users', adminOnly, (req, res) => {
    const username = readText(req.body?.username, 'Username', 40, true);
    const name = readText(req.body?.name, 'Display name', 100, true);
    const { role, password } = req.body;
    requireCondition(/^[a-z0-9][a-z0-9._-]{2,39}$/i.test(username), 'Use 3–40 letters, numbers, periods, underscores or hyphens for the username.');
    requireCondition(['admin', 'operator', 'viewer'].includes(role), 'Select a role.');
    requireCondition(typeof password === 'string' && password.length >= 8 && password.length <= 128, 'Enter a password of 8–128 characters.');
    requireCondition(!findUser(username), 'That username is already in use.', 409);
    res.status(201).json(createUser({ username, name, role, password }));
  });

  router.post('/projects', adminOnly, (req, res) => {
    const data = req.body || {};
    const name = readText(data.name, 'Project name', 140, true);
    const location = readText(data.location, 'Location', 180, true);
    const instructions = readText(data.instructions, 'Survey brief', 3000);
    const priority = data.priority || 'Routine';
    requireCondition(['Routine', 'High', 'Urgent'].includes(priority), 'Select a project priority.');
    const operator = readOperator(data.operator_id);
    const boundary = readBoundary(data.boundary);
    const id = db.transaction(() => {
      const project = db.prepare(`
        INSERT INTO survey_projects (name, location, instructions, priority, operator_id, boundary_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(name, location, instructions, priority, operator, JSON.stringify(boundary), now());
      newVisit.run(project.lastInsertRowid, 'Initial survey', now());
      logActivity(project.lastInsertRowid, req.session.display_name, 'Created project and initial survey.');
      return project.lastInsertRowid;
    })();
    res.status(201).json(getProject(id, req.session));
  });

  router.get('/projects/:projectId', (req, res) => {
    const project = getProject(req.params.projectId, req.session);
    res.json(getProjectDetail(project, req.session));
  });

  router.patch('/projects/:projectId', adminOnly, (req, res) => {
    const project = getProject(req.params.projectId, req.session);
    const operator = readOperator(req.body?.operator_id);
    if (operator !== project.operator_id) {
      db.transaction(() => {
        db.prepare('UPDATE survey_projects SET operator_id = ? WHERE id = ?').run(operator, project.id);
        const updated = getProject(project.id, req.session);
        logActivity(project.id, req.session.display_name, updated.operator_name ?
          `Assigned ${updated.operator_name} as survey operator.` : 'Cleared the operator assignment.');
      })();
    }
    res.json(getProject(project.id, req.session));
  });

  router.post('/projects/:projectId/visits', adminOnly, (req, res) => {
    const project = getProject(req.params.projectId, req.session);
    const request = req.body?.request_id == null ? null : requestById.get(req.body.request_id, project.id);
    if (req.body?.request_id != null) requireCondition(request?.status === 'open', 'This request is already resolved or unavailable.', 409);
    const reason = request?.reason || readText(req.body?.reason, 'Re-survey reason', 1000, true);
    const id = db.transaction(() => {
      requireCondition(!db.prepare("SELECT id FROM survey_visits WHERE project_id = ? AND status <> 'approved'").get(project.id),
        'Finish the open survey before scheduling another visit.', 409);
      const info = newVisit.run(project.id, reason, now());
      if (request) {
        db.prepare("UPDATE survey_requests SET status = 'scheduled', visit_id = ? WHERE id = ?").run(info.lastInsertRowid, request.id);
      }
      logActivity(project.id, req.session.display_name, 'Scheduled a re-survey.');
      return info.lastInsertRowid;
    })();
    res.status(201).json({ id });
  });

  router.post('/projects/:projectId/requests', (req, res) => {
    const project = getProject(req.params.projectId, req.session);
    const reason = readText(req.body?.reason, 'Request reason', 1000, true);
    const id = db.transaction(() => {
      const result = db.prepare('INSERT INTO survey_requests (project_id, reason, requested_by, created_at) VALUES (?, ?, ?, ?)')
        .run(project.id, reason, req.session.username || req.session.display_name, now());
      logActivity(project.id, req.session.display_name, 'Requested a re-survey.');
      return result.lastInsertRowid;
    })();
    res.status(201).json({ id });
  });

  router.post('/projects/:projectId/requests/:requestId/dismiss', adminOnly, (req, res) => {
    const project = getProject(req.params.projectId, req.session);
    const request = requestById.get(req.params.requestId, project.id);
    requireCondition(request?.status === 'open', 'This request is already resolved or unavailable.', 409);
    db.transaction(() => {
      db.prepare("UPDATE survey_requests SET status = 'dismissed' WHERE id = ?").run(request.id);
      logActivity(project.id, req.session.display_name, 'Dismissed a re-survey request.');
    })();
    res.json({ ok: true });
  });

  router.get('/visits/:visitId', (req, res) => {
    const { visit, project } = getVisit(req.params.visitId, req.session);
    res.json(visitDetail(visit, project, req.session.access === 'viewer'));
  });

  router.patch('/visits/:visitId', editableVisit, (req, res) => {
    const { visit, project } = req.survey;
    const plan = readPlan(req.body?.plan || {});
    const road = readRoad(req.body?.road || {});
    db.transaction(() => {
      db.prepare('UPDATE survey_visits SET plan_json = ?, road_json = ? WHERE id = ?')
        .run(JSON.stringify(plan), JSON.stringify(road), visit.id);
      logActivity(project.id, req.session.display_name, 'Updated flight details and assessment.');
    })();
    res.json({ ok: true });
  });

  router.post('/visits/:visitId/submit', editableVisit, (req, res) => {
    const { visit, project } = req.survey;
    requireCondition(JSON.parse(visit.plan_json)?.captured_on, 'Save the capture date in Flight planning before submitting.');
    requireCondition(db.prepare('SELECT id FROM survey_media WHERE visit_id = ? LIMIT 1').get(visit.id), 'Upload survey evidence before submitting.');
    requireCondition(!db.prepare("SELECT id FROM survey_jobs WHERE visit_id = ? AND status = 'running'").get(visit.id),
      'Wait for the video preview to finish before submitting.', 409);
    db.transaction(() => {
      db.prepare("UPDATE survey_visits SET status = 'submitted' WHERE id = ?").run(visit.id);
      logActivity(project.id, req.session.display_name, 'Submitted a survey for verification.');
    })();
    res.json({ ok: true });
  });

  router.post('/visits/:visitId/review', adminOnly, (req, res) => {
    const { visit, project } = getVisit(req.params.visitId, req.session);
    const status = req.body?.status;
    requireCondition(visit.status === 'submitted', 'The survey must be submitted before review.', 409);
    requireCondition(['approved', 'changes_requested'].includes(status), 'Select a review decision.');
    const note = readText(req.body?.notes, 'Review notes', 2000, status === 'changes_requested');
    if (status === 'approved') {
      requireCondition(!db.prepare("SELECT id FROM survey_findings WHERE visit_id = ? AND status = 'pending'").get(visit.id),
        'Review all pending findings before approving this survey.', 409);
    }
    db.transaction(() => {
      db.prepare('UPDATE survey_visits SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
        .run(status, note, req.session.display_name, now(), visit.id);
      logActivity(project.id, req.session.display_name, status === 'approved' ?
        'Approved a survey for municipal viewing.' : 'Returned a survey for changes.');
    })();
    res.json({ ok: true });
  });

  router.post('/visits/:visitId/media/:kind', editableVisit, upload, async (req, res, next) => {
    const file = req.file;
    let saved = false;
    try {
      requireCondition(file, 'Select a file to upload.');
      const { kind } = req.params;
      const { visit } = req.survey;
      requireCondition(kind === 'video' || file.size <= 60 * megabyte, 'Images may be up to 60 MB.', 413);
      const bounds = kind === 'orthomosaic' ? readBounds(req.body) : null;
      const checksum = await digestFile(file.path);
      const duplicate = db.prepare('SELECT name FROM survey_media WHERE visit_id = ? AND kind = ? AND checksum = ?');
      const prior = duplicate.get(visit.id, kind, checksum);
      requireCondition(!prior, prior ? `This file is already uploaded as ${prior.name}.` : 'Duplicate upload.', 409);
      const { ok, ...metadata } = await runMediaScript(['inspect', file.path, '--kind', kind], 90000);
      if (bounds) Object.assign(metadata, { bounds, crs: 'EPSG:3857' });
      const row = db.transaction(() => {
        const current = getVisit(visit.id, req.session);
        requireEditable(current.visit, req.session);
        const concurrent = duplicate.get(visit.id, kind, checksum);
        requireCondition(!concurrent, concurrent ? `This file is already uploaded as ${concurrent.name}.` : 'Duplicate upload.', 409);
        if (bounds) {
          requireCondition(!db.prepare("SELECT id FROM survey_media WHERE visit_id = ? AND kind = 'orthomosaic'").get(visit.id),
            'Remove the current orthomosaic before uploading a replacement.', 409);
        }
        const info = db.prepare(`
          INSERT INTO survey_media (visit_id, kind, name, filename, size_bytes, checksum, metadata_json, uploaded_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(visit.id, kind, file.originalname, file.filename, file.size, checksum, JSON.stringify(metadata), now());
        logActivity(visit.project_id, req.session.display_name, `Uploaded ${file.originalname}.`);
        return findMedia.get(info.lastInsertRowid, visit.id);
      })();
      saved = true;
      res.status(201).json(mediaView(row));
    } catch (error) {
      next(error);
    } finally {
      if (file && !saved) await fs.promises.unlink(file.path).catch(() => {});
    }
  });

  router.get('/visits/:visitId/media/:mediaId', (req, res) => {
    const { visit } = getVisit(req.params.visitId, req.session);
    const item = findMedia.get(req.params.mediaId, visit.id);
    requireCondition(item, 'Survey media not found.', 404);
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    const file = path.join(originals, item.filename);
    if (req.query.download === '1') return res.download(file, item.name);
    res.sendFile(file);
  });

  router.delete('/visits/:visitId/media/:mediaId', editableVisit, (req, res) => {
    const { visit } = req.survey;
    const item = findMedia.get(req.params.mediaId, visit.id);
    requireCondition(item, 'Survey media not found.', 404);
    requireCondition(!db.prepare('SELECT id FROM survey_findings WHERE media_id = ?').get(item.id) &&
      !db.prepare('SELECT id FROM survey_jobs WHERE media_id = ?').get(item.id),
    'This file is linked to a finding or processing job.', 409);
    db.transaction(() => {
      db.prepare('DELETE FROM survey_media WHERE id = ?').run(item.id);
      logActivity(visit.project_id, req.session.display_name, `Removed ${item.name}.`);
    })();
    fs.promises.unlink(path.join(originals, item.filename)).catch((error) => {
      if (error.code !== 'ENOENT') console.error('Could not remove survey media:', error.code);
    });
    res.json({ ok: true });
  });

  router.post('/visits/:visitId/findings', editableVisit, (req, res) => {
    const { visit } = req.survey;
    const data = req.body || {};
    const title = readText(data.title, 'Finding title', 160, true);
    requireCondition(CATEGORIES.includes(data.category), 'Select a finding category.');
    const notes = readText(data.notes, 'Observation notes', 2000, true);
    const item = data.media_id ? findMedia.get(data.media_id, visit.id) : null;
    requireCondition(!data.media_id || item, 'Select media from this survey.');
    const latitude = readNumber(data.latitude, 'Latitude', -85.05112878, 85.05112878);
    const longitude = readNumber(data.longitude, 'Longitude', -180, 180);
    requireCondition((latitude === null) === (longitude === null), 'Provide both coordinates to map the finding.');
    const id = db.transaction(() => {
      const info = addFinding.run(visit.id, title, data.category, notes, 'Survey observation', item?.id || null, latitude, longitude, now());
      logActivity(visit.project_id, req.session.display_name, `Recorded finding ${title}.`);
      return info.lastInsertRowid;
    })();
    res.status(201).json({ id });
  });

  router.delete('/visits/:visitId/findings/:findingId', editableVisit, (req, res) => {
    const { visit } = req.survey;
    const finding = findFinding.get(req.params.findingId, visit.id);
    requireCondition(finding, 'Finding not found.', 404);
    db.transaction(() => {
      db.prepare('DELETE FROM survey_findings WHERE id = ?').run(finding.id);
      logActivity(visit.project_id, req.session.display_name, `Removed finding ${finding.title}.`);
    })();
    res.json({ ok: true });
  });

  router.post('/visits/:visitId/findings/:findingId/review', adminOnly, (req, res) => {
    const { visit } = getVisit(req.params.visitId, req.session);
    const finding = findFinding.get(req.params.findingId, visit.id);
    requireCondition(finding, 'Finding not found.', 404);
    requireCondition(visit.status === 'submitted', 'Submit the survey before reviewing its findings.', 409);
    const { status } = req.body || {};
    requireCondition(['accepted', 'rejected'].includes(status), 'Select a finding decision.');
    const notes = readText(req.body?.notes, 'Verification notes', 1000, true);
    db.transaction(() => {
      db.prepare('UPDATE survey_findings SET status = ?, review_note = ? WHERE id = ?').run(status, notes, finding.id);
      logActivity(visit.project_id, req.session.display_name, `${status === 'accepted' ? 'Accepted' : 'Rejected'} finding ${finding.title}.`);
    })();
    res.json({ ok: true });
  });

  async function analyze(visit, item, jobId) {
    try {
      const { ok, ...result } = await runMediaScript([
        'analyze', path.join(originals, item.filename), '--output-dir', path.join(jobDir, String(jobId)),
      ], 300000);
      db.transaction(() => {
        db.prepare("UPDATE survey_jobs SET status = 'completed', result_json = ?, finished_at = ? WHERE id = ?")
          .run(JSON.stringify(result), now(), jobId);
        const candidates = [
          [result.roads, 'Roads', 'Possible roads or paths'],
          [result.buildings, 'Buildings', 'Possible buildings or structures'],
        ];
        for (const [count, category, title] of candidates) {
          if (!count) continue;
          addFinding.run(visit.id, title, category, `Local CV screening flagged ${count} candidate shapes in ${item.name}.`,
            'Automated video screening', item.id, null, null, now());
        }
        logActivity(visit.project_id, 'GeoHex', 'Finished the video preview.');
      })();
    } catch (error) {
      db.transaction(() => {
        const message = error instanceof SurveyError ? error.message : 'Could not save the video preview results.';
        db.prepare("UPDATE survey_jobs SET status = 'failed', message = ?, finished_at = ? WHERE id = ?")
          .run(message, now(), jobId);
        logActivity(visit.project_id, 'GeoHex', 'Video preview failed.');
      })();
    }
  }

  router.post('/visits/:visitId/jobs', editableVisit, (req, res) => {
    const { visit } = req.survey;
    const item = req.body?.media_id == null ? null : findMedia.get(req.body.media_id, visit.id);
    requireCondition(item?.kind === 'video', 'Select a video from this survey.');
    const id = db.transaction(() => {
      requireCondition(!findRunning.get(), 'A preview is already running. Try again when it finishes.', 409);
      requireCondition(!db.prepare("SELECT id FROM survey_jobs WHERE media_id = ? AND status = 'completed'").get(item.id),
        'A preview already exists for this video.', 409);
      const info = db.prepare("INSERT INTO survey_jobs (visit_id, media_id, status, created_at) VALUES (?, ?, 'running', ?)")
        .run(visit.id, item.id, now());
      logActivity(visit.project_id, req.session.display_name, `Started video preview for ${item.name}.`);
      return info.lastInsertRowid;
    })();
    res.status(202).json({ id });
    analyze(visit, item, id).catch((error) => console.error('Could not record failed survey job:', error.message));
  });

  router.get('/visits/:visitId/jobs/:jobId/preview', (req, res) => {
    const { visit } = getVisit(req.params.visitId, req.session);
    requireCondition(req.session.access !== 'viewer', 'Preview not found.', 404);
    const job = findJob.get(req.params.jobId, visit.id);
    requireCondition(job?.status === 'completed', 'Preview not found.', 404);
    res.set('Cache-Control', 'private, no-store');
    res.sendFile(path.join(jobDir, String(job.id), 'preview.png'));
  });

  router.get('/visits/:visitId/report.csv', (req, res) => {
    const { visit, project } = getVisit(req.params.visitId, req.session);
    requireCondition(visit.status === 'approved', 'Approve this survey to download its report.', 409);
    writeReport(res, project, visitDetail(visit, project, true));
  });

  router.get('/visits/:visitId/report.pdf', async (req, res, next) => {
    try {
      const { visit, project } = getVisit(req.params.visitId, req.session);
      requireCondition(visit.status === 'approved', 'Approve this survey to download its report.', 409);
      const survey = visitDetail(visit, project, true);
      const linkedPhotos = new Set(survey.findings.map(({ media_id }) => media_id));
      const preview = survey.media.find(({ kind }) => kind === 'orthomosaic') ||
        survey.media.find(({ id, kind }) => kind === 'photo' && linkedPhotos.has(id));
      const file = preview && findMedia.get(preview.id, visit.id);
      const pdf = await renderPdf(process.env.GEOHEX_REPORT_PYTHON || pythonBin, path.join(pipelineDir, 'survey_report.py'), {
        project,
        survey,
        preview: file ? { name: file.name, path: path.join(originals, file.filename) } : null,
      });
      res.set('Cache-Control', 'private, no-store');
      res.attachment(`survey-${survey.id}.pdf`).type('application/pdf').send(pdf);
    } catch (error) {
      next(error);
    }
  });

  router.use((_req, res) => res.status(404).json({ error: 'Survey endpoint not found.' }));
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SurveyError) return res.status(error.status).json({ error: error.message });
    if (error instanceof multer.MulterError) {
      const tooBig = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'Video uploads may be up to 1 GB.' : 'Upload one file at a time.' });
    }
    if (error.status === 404) return res.status(404).json({ error: 'The stored file is unavailable.' });
    console.error('Survey request failed:', error.message);
    return res.status(500).json({ error: 'The survey request could not be completed.' });
  });
  return router;
}

module.exports = { surveyRoutes };
