const express = require('express');
const multer = require('multer');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { DATA_DIR, db } = require('./db');
const { readNumber, readText, requireCondition, SurveyError } = require('./survey-data');
const {
  CATEGORIES, EVIDENCE_PHASES, addTicket, approveBudget, budgetPlan, categoryOf, getDashboard,
  getWards, mergeTickets, now, readPoint, replaceWards, saveRate, updateTicket,
} = require('./maintenance-data');

const execute = promisify(execFile);
const storage = path.join(DATA_DIR, 'maintenance');
const originals = path.join(storage, 'originals');
const masked = path.join(storage, 'masked');
const temp = path.join(storage, 'incoming');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const maxPhoto = 15 * 1024 * 1024;

const safeAsync = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const remove = (file) => file && fs.promises.rm(file, { force: true }).catch(() => {});

function canManage(req) {
  return req.session.access === 'admin' && req.session.user_id != null;
}

function officerOnly(req, res, next) {
  if (!canManage(req)) return res.status(403).json({ error: 'Sign in with a named municipal officer or admin account.' });
  next();
}

function staffOnly(req, res, next) {
  if (!['operator', 'admin'].includes(req.session.access) || req.session.user_id == null) {
    return res.status(403).json({ error: 'Sign in with a named staff account.' });
  }
  next();
}

function budgetInput(value) {
  const amount = readNumber(value, 'Budget in rupees', 0.01, 1_000_000_000);
  requireCondition(amount != null, 'Enter the total budget.');
  return Math.round(amount * 100);
}

function budgetWard(id) {
  requireCondition(id == null || id === '' || getWards().some((ward) => ward.id === id),
    'Select an available ward.');
  return id || undefined;
}

function ownPacket(id, req) {
  const packet = db.prepare('SELECT * FROM maintenance_packets WHERE id=?').get(id);
  requireCondition(packet && (canManage(req) || packet.created_by === req.session.user_id), 'Packet not found.', 404);
  return packet;
}

function readPacket(input) {
  requireCondition(uuid.test(input?.id) && Array.isArray(input.frames) && input.frames.length > 0 &&
    input.frames.length <= 16 && Array.isArray(input.candidates) && input.candidates.length <= 80, 'Invalid edge packet.');
  const label = readText(input.label, 'Packet title', 140, true);
  const frames = input.frames.map((item, index) => {
    requireCondition(item.index === index && typeof item.preview === 'string' &&
      item.preview.length > 0 && item.preview.length <= 180_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(item.preview),
    'Packet contains an invalid preview.');
    const time_sec = readNumber(item.time_sec, 'Frame timestamp', 0, 86_400);
    requireCondition(time_sec != null, 'Packet frame has no timestamp.');
    const aircraft = item.aircraft ? readPoint(item.aircraft) : null;
    requireCondition(!aircraft || aircraft.latitude != null, 'Packet contains an invalid aircraft GPS point.');
    return { index, time_sec, aircraft, preview: item.preview };
  });
  const candidates = input.candidates.map(({ frame, category }) => {
    requireCondition(Number.isInteger(frame) && frame >= 0 && frame < frames.length, 'Invalid candidate frame.');
    return { frame, category: categoryOf(category) };
  });
  return { id: input.id.toLowerCase(), label, frames, candidates, model: readText(input.model, 'Model label', 100) };
}

function packetSummary(row) {
  const payload = JSON.parse(row.manifest);
  return {
    id: row.id, label: row.label, model: payload.model, createdAt: row.created_at,
    frames: payload.frames.map(({ preview, ...frame }) => frame), candidates: payload.candidates,
  };
}

function savePacket(packet, userId) {
  db.prepare('INSERT OR IGNORE INTO maintenance_packets VALUES (?, ?, ?, ?, ?)')
    .run(packet.id, packet.label, JSON.stringify(packet), userId, now());
}

function maintenanceRoutes({ requireAuth, pythonBin, pipelineDir }) {
  const router = express.Router();
  for (const dir of [temp, originals, masked]) fs.mkdirSync(dir, { recursive: true });
  const edgeUpload = multer({ dest: temp, limits: { fileSize: 1024 * 1024 * 1024, files: 2, fields: 1 } })
    .fields([{ name: 'video', maxCount: 1 }, { name: 'gps', maxCount: 1 }]);
  const photoUpload = multer({ dest: temp, limits: { fileSize: maxPhoto, files: 1, fields: 2 } }).single('photo');
  const pipeline = async (args, timeout = 80000) => {
    try {
      await execute(pythonBin, [path.join(pipelineDir, 'maintenance_media.py'), ...args], {
        timeout, windowsHide: true, maxBuffer: 1024 * 1024, env: { ...process.env, PYTHONUTF8: '1' },
      });
    } catch (error) {
      let message;
      try { message = JSON.parse(error.stdout.trim().split('\n').at(-1)).error; } catch {}
      throw new SurveyError(422, message || 'Unable to process the evidence. Check the local OpenCV environment or choose a shorter clip.');
    }
  };

  router.get('/public/map', (_req, res) => res.json({
    wards: getWards().map(({ id, name, geometry }) => ({ id, name, geometry })), categories: CATEGORIES,
  }));
  router.post('/public/reports', (req, res) => {
    const input = req.body || {};
    const { latitude, longitude } = readPoint(input);
    requireCondition(latitude != null, 'Drop a pin or enter coordinates.');
    const category = categoryOf(input.category);
    const description = readText(input.description, 'Description', 700, true);
    const previous = db.prepare('SELECT reference FROM maintenance_complaints WHERE latitude=? AND longitude=? AND category=? AND description=?')
      .get(latitude, longitude, category, description);
    if (previous) return res.json({ reference: previous.reference });
    const reference = randomUUID();
    db.prepare('INSERT INTO maintenance_complaints (category,description,latitude,longitude,created_at,reference) VALUES (?,?,?,?,?,?)')
      .run(category, description, latitude, longitude, now(), reference);
    res.status(201).json({ reference });
  });
  router.get('/public/reports/:reference', (req, res) => {
    const report = db.prepare('SELECT id FROM maintenance_complaints WHERE reference=?').get(req.params.reference);
    requireCondition(report, 'Report reference not found.', 404);
    const state = getDashboard();
    const link = state.complaints.find(({ id }) => id === report.id);
    const linked = state.tickets.find(({ id }) => id === link?.ticket_id);
    res.json({ status: linked?.status === 'verified_fixed' ? 'Repair verified fixed' :
      linked ? 'Linked to a verified ticket' : 'Received' });
  });

  router.use(requireAuth);
  router.get('/dashboard', officerOnly, (_req, res) => res.json(getDashboard()));
  router.post('/wards', officerOnly, (req, res) => res.json({ count: replaceWards(req.body) }));
  router.post('/rates', officerOnly, (req, res) => { saveRate(req.body); res.json({ ok: true }); });
  router.post('/tickets', staffOnly, (req, res) => res.status(201).json(addTicket(req.body, 'Field observation')));
  router.patch('/tickets/:id', officerOnly, (req, res) => {
    updateTicket(Number(req.params.id), req.body, req.session.display_name);
    res.json({ ok: true });
  });
  router.post('/tickets/:id/merge', officerOnly, (req, res) => res.json(mergeTickets(Number(req.params.id), Number(req.body.into))));
  router.post('/budget/plan', officerOnly, (req, res) =>
    res.json(budgetPlan(budgetInput(req.body.amount), getDashboard().tickets, budgetWard(req.body.ward))));
  router.post('/budget/approve', officerOnly, (req, res) =>
    res.json(approveBudget(budgetInput(req.body.amount), req.session.display_name, req.body.expected, budgetWard(req.body.ward))));

  router.post('/tickets/:id/evidence', officerOnly, photoUpload, safeAsync(async (req, res) => {
    const sourceFile = req.file?.path;
    let copied;
    let derivative;
    let committed = false;
    try {
      const ticket = db.prepare('SELECT status FROM maintenance_tickets WHERE id=?').get(req.params.id);
      requireCondition(ticket, 'Ticket not found.', 404);
      requireCondition(ticket.status !== 'verified_fixed', 'The repair audit is closed.', 409);
      const phase = req.body.phase;
      requireCondition(sourceFile && EVIDENCE_PHASES.has(phase), 'Choose a before or after photo.');
      requireCondition(phase !== 'after' || ticket.status === 'approved', 'Approve the work order before adding after evidence.', 409);
      const source = readText(req.body.source, 'Evidence source', 280, true);
      const extension = path.extname(req.file.originalname).toLowerCase();
      requireCondition(['.jpg', '.jpeg', '.png'].includes(extension), 'Choose a JPEG or PNG image.');
      const filename = randomUUID() + extension;
      copied = path.join(originals, filename);
      derivative = path.join(masked, filename + '.jpg');
      await pipeline(['redact', sourceFile, '--output', derivative]);
      await fs.promises.rename(sourceFile, copied);
      db.transaction(() => {
        const latest = db.prepare('SELECT status FROM maintenance_tickets WHERE id=?').get(req.params.id);
        requireCondition(latest && latest.status !== 'verified_fixed', 'The ticket changed during upload.', 409);
        db.prepare('INSERT INTO maintenance_evidence (ticket_id,phase,filename,recorded_at,source) VALUES (?,?,?,?,?)')
          .run(req.params.id, phase, filename, now(), source);
      })();
      committed = true;
      res.status(201).json({ ok: true });
    } finally {
      if (!committed) await Promise.all([remove(sourceFile), remove(copied), remove(derivative)]);
    }
  }));
  router.get('/evidence/:id', officerOnly, (req, res) => {
    const row = db.prepare('SELECT filename FROM maintenance_evidence WHERE id=?').get(req.params.id);
    requireCondition(row, 'Evidence not found.', 404);
    res.set('Cache-Control', 'private, no-store');
    const privateCopy = req.query.private === '1';
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(privateCopy ? row.filename : row.filename + '.jpg', { root: privateCopy ? originals : masked });
  });
  router.post('/tickets/:id/verify', officerOnly, (req, res) => {
    const ticket = db.prepare('SELECT status FROM maintenance_tickets WHERE id=?').get(req.params.id);
    requireCondition(ticket?.status === 'approved', 'Only approved work can be marked fixed.', 409);
    const phases = db.prepare('SELECT DISTINCT phase FROM maintenance_evidence WHERE ticket_id=?').all(req.params.id);
    requireCondition(phases.length === 2 && req.body.same_site === true, 'Compare before and after photos and confirm the same issue location.');
    const notes = readText(req.body.notes, 'Repair verification notes', 1200, true);
    db.prepare(`UPDATE maintenance_tickets SET status='verified_fixed',review_note=?,reviewer=?,verified_at=? WHERE id=? AND status='approved'`)
      .run(notes, req.session.display_name, now(), req.params.id);
    res.json({ ok: true });
  });
  router.get('/tickets/:id/work-order.pdf', officerOnly, safeAsync(async (req, res) => {
    const ticket = getDashboard().tickets.find(({ id }) => id === Number(req.params.id));
    requireCondition(ticket?.approved_cost != null, 'Approve the ticket budget first.', 409);
    const photo = db.prepare("SELECT filename FROM maintenance_evidence WHERE ticket_id=? AND phase='before' ORDER BY id DESC LIMIT 1")
      .get(ticket.id);
    requireCondition(photo && fs.existsSync(path.join(masked, photo.filename + '.jpg')), 'Attach a before photo to create the work order.', 409);
    const input = {
      id: ticket.id, ward: JSON.parse(ticket.approved_ward), category: CATEGORIES[ticket.category], cost: ticket.approved_cost,
      rate: ticket.approved_rate, assignee: ticket.assignee, description: ticket.description, priority: ticket.priority,
      location_source: ticket.location_source, coordinates: `${ticket.latitude.toFixed(6)}, ${ticket.longitude.toFixed(6)}`,
      photo: path.join(masked, photo.filename + '.jpg'),
    };
    const pdf = await new Promise((resolve, reject) => {
      const python = process.env.GEOHEX_REPORT_PYTHON || pythonBin;
      const child = execFile(python, [path.join(pipelineDir, 'work_order.py')], {
        timeout: 30000, encoding: 'buffer', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' },
      }, (error, stdout) => error ? reject(new SurveyError(503, 'Work order export requires ReportLab.')) : resolve(stdout));
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(input));
    });
    res.set('Cache-Control', 'private, no-store');
    res.attachment(`work-order-${ticket.id}.pdf`).type('application/pdf').send(pdf);
  }));

  router.get('/packets', staffOnly, (req, res) => {
    const user = canManage(req) ? null : req.session.user_id;
    const rows = db.prepare(`SELECT * FROM maintenance_packets WHERE (? IS NULL OR created_by=?) ORDER BY created_at DESC LIMIT 100`)
      .all(user, user);
    res.json({ packets: rows.map(packetSummary), categories: CATEGORIES });
  });
  router.post('/packets', staffOnly, edgeUpload, safeAsync(async (req, res) => {
    const video = req.files?.video?.[0];
    const gps = req.files?.gps?.[0];
    const output = path.join(temp, randomUUID() + '.json');
    try {
      requireCondition(video && /\.(mp4|mov|webm|avi|mkv)$/i.test(video.originalname), 'Choose a supported drone video.');
      requireCondition(!gps || gps.size <= 5 * 1024 * 1024, 'GPS CSV must be smaller than 5 MB.');
      const label = readText(req.body.label || video.originalname, 'Packet title', 140, true);
      const args = ['edge', video.path, '--output', output];
      // Preserve the video extension for OpenCV format probing when the temporary file has no suffix.
      const videoInput = video.path + path.extname(video.originalname).toLowerCase();
      await fs.promises.rename(video.path, videoInput);
      video.path = videoInput;
      args[1] = video.path;
      if (gps) args.push('--gps', gps.path);
      await pipeline(args, 180000);
      const packet = readPacket({ ...JSON.parse(await fs.promises.readFile(output, 'utf8')), id: randomUUID(), label });
      savePacket(packet, req.session.user_id);
      res.status(201).json({ id: packet.id, frames: packet.frames.length, candidates: packet.candidates.length });
    } finally {
      await Promise.all([remove(video?.path), remove(gps?.path), remove(output)]);
    }
  }));
  router.post('/packets/import', staffOnly, safeAsync(async (req, res) => {
    const packet = readPacket(req.body);
    const existing = db.prepare('SELECT id FROM maintenance_packets WHERE id=?').get(packet.id);
    if (existing) {
      ownPacket(packet.id, req);
      return res.json({ id: packet.id });
    }
    const input = path.join(temp, randomUUID() + '.json');
    const output = input + '.masked';
    try {
      await fs.promises.writeFile(input, JSON.stringify(packet), { flag: 'wx' });
      await pipeline(['sanitize', input, '--output', output]);
      savePacket(JSON.parse(await fs.promises.readFile(output, 'utf8')), req.session.user_id);
      ownPacket(packet.id, req);
      res.status(201).json({ id: packet.id });
    } finally {
      await Promise.all([remove(input), remove(output)]);
    }
  }));
  router.get('/packets/:id/download', staffOnly, (req, res) => {
    const packet = ownPacket(req.params.id, req);
    res.set('Cache-Control', 'private, no-store');
    res.attachment(`edge-packet-${packet.id}.json`).type('application/json').send(packet.manifest);
  });
  router.get('/packets/:id/frames/:index', staffOnly, (req, res) => {
    const packet = ownPacket(req.params.id, req);
    const preview = JSON.parse(packet.manifest).frames[Number(req.params.index)]?.preview;
    requireCondition(preview, 'Frame not found.', 404);
    res.set('Cache-Control', 'private, no-store');
    res.type('image/jpeg').send(Buffer.from(preview, 'base64'));
  });
  router.post('/packets/:id/tickets', staffOnly, (req, res) => {
    const packet = ownPacket(req.params.id, req);
    const frame = JSON.parse(packet.manifest).frames[Number(req.body.frame)];
    requireCondition(frame, 'Frame not found.', 404);
    const source = `Drone frame ${packet.label} at ${frame.time_sec}s`;
    const filename = randomUUID() + '.jpg';
    const target = path.join(masked, filename + '.jpg');
    const result = db.transaction(() => {
      const ticket = addTicket(req.body, source);
      fs.writeFileSync(target, Buffer.from(frame.preview, 'base64'), { flag: 'wx' });
      db.prepare("INSERT INTO maintenance_evidence (ticket_id,phase,filename,recorded_at,source) VALUES (?,'before',?,?,?)")
        .run(ticket.id, filename, now(), source);
      return ticket;
    })();
    res.status(201).json(result);
  });

  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SurveyError) return res.status(error.status).json({ error: error.message });
    if (error instanceof multer.MulterError) return res.status(400).json({ error: error.message });
    if (error.status === 404) return res.status(404).json({ error: 'Evidence is unavailable.' });
    console.error('Maintenance request failed:', error.message);
    res.status(500).json({ error: 'The maintenance request could not be completed.' });
  });
  return router;
}

module.exports = { maintenanceRoutes };
