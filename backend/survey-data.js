const { db } = require('./db');

const CHECKLIST = {
  airspace: 'Airspace and permissions reviewed',
  site: 'Weather and site checked',
  equipment: 'Controller, batteries, propellers and storage checked',
  positioning: 'Positioning and return-to-home checked',
  capture: 'Capture plan and survey boundary reviewed',
};

const CATEGORIES = ['Roads', 'Buildings', 'Drainage', 'Vegetation', 'Water', 'Other'];

db.exec(`
  CREATE TABLE IF NOT EXISTS survey_projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    instructions TEXT NOT NULL,
    priority TEXT NOT NULL CHECK (priority IN ('Routine', 'High', 'Urgent')),
    boundary_json TEXT,
    operator_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS survey_visits (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES survey_projects(id),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'changes_requested', 'approved')),
    plan_json TEXT,
    road_json TEXT,
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS survey_open_visit ON survey_visits(project_id) WHERE status <> 'approved';
  CREATE TABLE IF NOT EXISTS survey_media (
    id INTEGER PRIMARY KEY,
    visit_id INTEGER NOT NULL REFERENCES survey_visits(id),
    kind TEXT NOT NULL CHECK (kind IN ('photo', 'video', 'orthomosaic')),
    name TEXT NOT NULL,
    filename TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL,
    checksum TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    uploaded_at TEXT NOT NULL,
    UNIQUE (visit_id, kind, checksum)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS survey_one_orthomosaic ON survey_media(visit_id) WHERE kind = 'orthomosaic';
  CREATE TABLE IF NOT EXISTS survey_jobs (
    id INTEGER PRIMARY KEY,
    visit_id INTEGER NOT NULL REFERENCES survey_visits(id),
    media_id INTEGER NOT NULL REFERENCES survey_media(id),
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
    result_json TEXT,
    message TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS survey_one_running_job ON survey_jobs(status) WHERE status = 'running';
  CREATE TABLE IF NOT EXISTS survey_findings (
    id INTEGER PRIMARY KEY,
    visit_id INTEGER NOT NULL REFERENCES survey_visits(id),
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    notes TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'Survey observation',
    media_id INTEGER REFERENCES survey_media(id),
    latitude REAL,
    longitude REAL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
    review_note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS survey_requests (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES survey_projects(id),
    reason TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scheduled', 'dismissed')),
    visit_id INTEGER REFERENCES survey_visits(id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS survey_activity (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES survey_projects(id),
    actor TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS survey_visits_by_project ON survey_visits(project_id);
  CREATE INDEX IF NOT EXISTS survey_findings_by_visit ON survey_findings(visit_id);
  CREATE INDEX IF NOT EXISTS survey_requests_by_project ON survey_requests(project_id);
  CREATE INDEX IF NOT EXISTS survey_activity_by_project ON survey_activity(project_id, id);
`);

class SurveyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireCondition(condition, message, status = 400) {
  if (!condition) throw new SurveyError(status, message);
}

function readText(value, label, maxLength, required = false) {
  requireCondition(value == null || typeof value === 'string', `${label} must be text.`);
  const result = value?.trim() || '';
  requireCondition(!required || result, `${label} is required.`);
  requireCondition(result.length <= maxLength, `${label} is limited to ${maxLength} characters.`);
  return result;
}

function readNumber(value, label, min, max) {
  if (value == null || value === '') return null;
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  requireCondition(Number.isFinite(number) && number >= min && number <= max, `${label} must be between ${min} and ${max}.`);
  return number;
}

function readDate(value, label) {
  if (!value) return null;
  requireCondition(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), `${label} must be a calendar date.`);
  const time = new Date(value);
  requireCondition(Number.isFinite(time.valueOf()) && time.toISOString().slice(0, 10) === value, `${label} must be a calendar date.`);
  return value;
}

function readBoundary(input) {
  if (input == null || input === '') return null;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      throw new SurveyError(400, 'Boundary must be valid GeoJSON.');
    }
  }
  if (input?.type === 'FeatureCollection' && input.features?.length === 1) input = input.features[0];
  if (input?.type === 'Feature') input = input.geometry;
  const validRing = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4 || ring.length > 10000) return false;
    if (!ring.every((p) => Array.isArray(p) && p.length >= 2 &&
      Number.isFinite(p[0]) && Math.abs(p[0]) <= 180 &&
      Number.isFinite(p[1]) && Math.abs(p[1]) <= 85.05112878)) return false;
    const origin = ring[0];
    const end = ring[ring.length - 1];
    if (origin[0] !== end[0] || origin[1] !== end[1]) return false;
    const area = ring.slice(1).reduce((sum, point, i) => {
      const prev = ring[i];
      return sum + (prev[0] - origin[0]) * (point[1] - origin[1]) - (point[0] - origin[0]) * (prev[1] - origin[1]);
    }, 0);
    return area !== 0;
  };
  const polygons = input?.type === 'Polygon' ? [input.coordinates] : input?.coordinates;
  requireCondition(['Polygon', 'MultiPolygon'].includes(input?.type) &&
    Array.isArray(polygons) && polygons.length > 0 && polygons.length <= 50 &&
    polygons.every((polygon) => Array.isArray(polygon) && polygon.length > 0 &&
      polygon.length <= 50 && polygon.every(validRing)), 'Use a closed WGS84 GeoJSON Polygon or MultiPolygon boundary.');
  const xy = polygons.map((polygon) => polygon.map((ring) => ring.map(([lng, lat]) => [lng, lat])));
  return { type: input.type, coordinates: input.type === 'Polygon' ? xy[0] : xy };
}

function pointInBoundary(lng, lat, boundary) {
  function inRing(ring) {
    let inside = false;
    for (let i = 1; i < ring.length; i += 1) {
      const [ax, ay] = ring[i - 1];
      const [bx, by] = ring[i];
      const cross = (lng - ax) * (by - ay) - (lat - ay) * (bx - ax);
      if (Math.abs(cross) < 1e-12 && lng >= Math.min(ax, bx) && lng <= Math.max(ax, bx) &&
          lat >= Math.min(ay, by) && lat <= Math.max(ay, by)) return 0;
      if ((ay > lat) !== (by > lat) && lng < ax + (lat - ay) * (bx - ax) / (by - ay)) inside = !inside;
    }
    return inside ? 1 : -1;
  }
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  return polygons.some(([outline, ...holes]) => inRing(outline) >= 0 && holes.every((hole) => inRing(hole) !== 1));
}

function readBounds(data) {
  const south = readNumber(data.south, 'South latitude', -85.05112878, 85.05112878);
  const north = readNumber(data.north, 'North latitude', -85.05112878, 85.05112878);
  const west = readNumber(data.west, 'West longitude', -180, 180);
  const east = readNumber(data.east, 'East longitude', -180, 180);
  requireCondition([south, west, north, east].every(Number.isFinite) && south < north && west < east,
    'Enter all four bounds with south below north and west below east.');
  return [[south, west], [north, east]];
}

function readPlan(data) {
  const checklist = data.checklist ?? [];
  requireCondition(Array.isArray(checklist) && checklist.every((item) => Object.hasOwn(CHECKLIST, item)),
    'Select valid checklist items.');
  const planned_on = readDate(data.planned_on, 'Planned date');
  const captured_on = readDate(data.captured_on, 'Capture date');
  return {
    planned_on, captured_on,
    aircraft: readText(data.aircraft, 'Aircraft', 100) || 'IZI Mini',
    flight_reference: readText(data.flight_reference, 'Flight reference', 200),
    altitude_m: readNumber(data.altitude_m, 'Recorded altitude (m)', 0, 10000),
    front_overlap_pct: readNumber(data.front_overlap_pct, 'Front overlap (%)', 0, 100),
    side_overlap_pct: readNumber(data.side_overlap_pct, 'Side overlap (%)', 0, 100),
    checklist: [...new Set(checklist)],
    notes: readText(data.notes, 'Flight notes', 2000),
  };
}

function readRoad(data) {
  const assessed_m = readNumber(data.assessed_m, 'Assessed road length (m)', 1, 10000000);
  const deficient_m = readNumber(data.deficient_m, 'Deficient road length (m)', 0, 10000000);
  const network_m = readNumber(data.network_m, 'Known road network length (m)', 1, 10000000);
  const source = readText(data.source, 'Measurement source', 500);
  if (assessed_m == null && deficient_m == null && network_m == null && !source) return null;
  requireCondition(assessed_m !== null && deficient_m !== null && source, 'Enter assessed length, deficient length and the measurement source.');
  requireCondition(deficient_m <= assessed_m, 'Deficient length cannot exceed assessed length.');
  requireCondition(network_m === null || network_m >= assessed_m, 'Network length cannot be less than assessed length.');
  return {
    assessed_m, deficient_m, network_m, source,
    deficiency_pct: deficient_m / assessed_m * 100,
    unassessed_m: network_m === null ? null : network_m - assessed_m,
  };
}

const now = () => new Date().toISOString();
const insertActivity = db.prepare('INSERT INTO survey_activity (project_id, actor, message, created_at) VALUES (?, ?, ?, ?)');
const logActivity = (projectId, actor, message) => insertActivity.run(projectId, actor, message, now());

const projectQuery = db.prepare(`
  SELECT survey_projects.*, users.display_name AS operator_name
  FROM survey_projects LEFT JOIN users ON users.id = survey_projects.operator_id
  WHERE survey_projects.id = ?
`);
const approvedVisits = db.prepare("SELECT id FROM survey_visits WHERE project_id = ? AND status = 'approved' ORDER BY id DESC");

function getProject(id, session) {
  const project = projectQuery.get(id);
  const assigned = session.access === 'operator' && project?.operator_id === session.user_id;
  const published = session.access === 'viewer' && project && approvedVisits.get(project.id);
  requireCondition(project && (session.access === 'admin' || assigned || published), 'Project not found.', 404);
  const { boundary_json, ...fields } = project;
  return { ...fields, boundary: JSON.parse(boundary_json) };
}

const visitQuery = db.prepare('SELECT * FROM survey_visits WHERE id = ?');

function getVisit(id, session) {
  const visit = visitQuery.get(id);
  requireCondition(visit && (session.access !== 'viewer' || visit.status === 'approved'), 'Survey not found.', 404);
  const project = getProject(visit.project_id, session);
  return { visit, project };
}

function requireEditable(visit, session) {
  requireCondition(session.access !== 'viewer', 'This role has read-only survey access.', 403);
  requireCondition(['draft', 'changes_requested'].includes(visit.status), 'Only draft surveys or surveys returned for changes can be edited.', 409);
}

const mediaQuery = db.prepare('SELECT * FROM survey_media WHERE visit_id = ? ORDER BY id DESC');
const findingsQuery = db.prepare('SELECT * FROM survey_findings WHERE visit_id = ? ORDER BY id DESC');
const jobsQuery = db.prepare('SELECT * FROM survey_jobs WHERE visit_id = ? ORDER BY id DESC');

function mediaView(row) {
  const { filename, metadata_json, ...fields } = row;
  return {
    ...fields, metadata: JSON.parse(metadata_json),
    url: `/api/surveys/visits/${row.visit_id}/media/${row.id}`,
  };
}

function surveyOverview(visit, project, viewer) {
  const { plan_json, road_json, ...fields } = visit;
  const plan = JSON.parse(plan_json) || { aircraft: 'IZI Mini', checklist: [] };
  const media = mediaQuery.all(visit.id).map(mediaView);
  const findings = findingsQuery.all(visit.id).filter((finding) => !viewer || finding.status === 'accepted');
  const photos = media.filter((item) => item.kind === 'photo');
  const positioned = photos.filter(({ metadata }) => Number.isFinite(metadata.latitude) && Number.isFinite(metadata.longitude));
  const inside = project.boundary ? positioned.filter(({ metadata }) =>
    pointInBoundary(metadata.longitude, metadata.latitude, project.boundary)).length : null;
  return {
    ...fields, plan, road: JSON.parse(road_json), media, findings,
    stats: {
      photos: photos.length, geotagged: positioned.length, inside,
      videos: media.filter((item) => item.kind === 'video').length,
      accepted: findings.filter((finding) => finding.status === 'accepted').length,
      pending: findings.filter((finding) => finding.status === 'pending').length,
    },
  };
}

function visitDetail(visit, project, viewer) {
  const overview = surveyOverview(visit, project, viewer);
  const jobs = viewer ? [] : jobsQuery.all(visit.id).map(({ result_json, ...job }) => ({
    ...job,
    result: JSON.parse(result_json),
    preview_url: job.status === 'completed' ? `/api/surveys/visits/${visit.id}/jobs/${job.id}/preview` : null,
  }));
  return { ...overview, jobs };
}

const projectIds = db.prepare(`
  SELECT id FROM survey_projects
  WHERE @access = 'admin'
    OR (@access = 'operator' AND operator_id = @user_id)
    OR (@access = 'viewer' AND id IN (SELECT project_id FROM survey_visits WHERE status = 'approved'))
  ORDER BY id DESC
`);
const visitList = db.prepare('SELECT * FROM survey_visits WHERE project_id = ? ORDER BY id DESC');
const requestList = db.prepare('SELECT * FROM survey_requests WHERE project_id = ? ORDER BY id DESC');
const recentActivity = db.prepare('SELECT * FROM survey_activity WHERE project_id = ? ORDER BY id DESC LIMIT 30');

function getProjects(session) {
  return projectIds.all(session).map(({ id }) => {
    const project = getProject(id, session);
    const visits = getVisitHistory(project.id, session);
    const latest = visits[0];
    const latestApproved = visits.find((visit) => visit.status === 'approved');
    return {
      id, name: project.name, location: project.location, priority: project.priority,
      operator_name: project.operator_name, latest, latestApproved,
      requests_open: session.access === 'viewer' ? null : requestList.all(id).filter(({ status }) => status === 'open').length,
    };
  });
}

function getVisitHistory(projectId, session) {
  const viewer = session.access === 'viewer';
  return visitList.all(projectId).filter((visit) => !viewer || visit.status === 'approved').map((visit) => {
    const { id, status, reason, created_at, reviewed_at, plan_json, road_json } = visit;
    const plan = JSON.parse(plan_json);
    return {
      id, status, reason, created_at, reviewed_at,
      planned_on: plan?.planned_on, captured_on: plan?.captured_on,
      road: JSON.parse(road_json),
    };
  });
}

function getProjectDetail(project, session) {
  const viewer = session.access === 'viewer';
  return {
    project, visits: getVisitHistory(project.id, session),
    requests: requestList.all(project.id).filter((request) => !viewer || request.requested_by === session.username),
    activity: viewer ? [] : recentActivity.all(project.id),
  };
}

module.exports = {
  CATEGORIES, CHECKLIST, SurveyError, getProject, getProjectDetail, getProjects, getVisit, logActivity,
  mediaView, now, pointInBoundary, readBoundary, readBounds, readNumber, readPlan, readRoad, readText,
  requireCondition, requireEditable, visitDetail,
};
