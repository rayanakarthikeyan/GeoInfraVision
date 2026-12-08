const { db } = require('./db');
const { pointInBoundary, readBoundary, readNumber, readText, requireCondition } = require('./survey-data');

const CATEGORIES = {
  pothole: 'Pothole', garbage: 'Garbage pile', waterlogging: 'Waterlogging',
  drainage: 'Blocked drain', streetlight: 'Damaged streetlight',
};
const EVIDENCE_PHASES = new Set(['before', 'after']);

db.exec(`
  CREATE TABLE IF NOT EXISTS maintenance_wards (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, zone TEXT NOT NULL, officer TEXT NOT NULL,
    population INTEGER, equity REAL, source TEXT NOT NULL, geometry TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS maintenance_rates (
    category TEXT PRIMARY KEY, unit TEXT NOT NULL, paise INTEGER NOT NULL, source TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS maintenance_tickets (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL, description TEXT NOT NULL,
    latitude REAL, longitude REAL, location_source TEXT NOT NULL, severity INTEGER NOT NULL,
    facility TEXT NOT NULL DEFAULT '', facility_distance REAL,
    quantity REAL, quantity_unit TEXT, measurement_source TEXT,
    origin TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'candidate', assignee TEXT NOT NULL DEFAULT '',
    approved_cost INTEGER, approved_rate TEXT, approved_ward TEXT,
    review_note TEXT, reviewer TEXT, created_at TEXT NOT NULL, verified_at TEXT
  );
  CREATE INDEX IF NOT EXISTS maintenance_ticket_location
    ON maintenance_tickets(category, latitude, longitude);
  CREATE TABLE IF NOT EXISTS maintenance_observations (
    id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES maintenance_tickets(id),
    description TEXT NOT NULL, source TEXT NOT NULL, observed_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS maintenance_evidence (
    id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES maintenance_tickets(id),
    phase TEXT NOT NULL, filename TEXT NOT NULL, recorded_at TEXT NOT NULL, source TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS maintenance_complaints (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL, description TEXT NOT NULL,
    latitude REAL NOT NULL, longitude REAL NOT NULL, created_at TEXT NOT NULL, reference TEXT UNIQUE NOT NULL
  );
  CREATE TABLE IF NOT EXISTS maintenance_budget_approvals (
    id INTEGER PRIMARY KEY, cap_paise INTEGER NOT NULL, approved_paise INTEGER NOT NULL,
    actor TEXT NOT NULL, work_items TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS maintenance_packets (
    id TEXT PRIMARY KEY, label TEXT NOT NULL, manifest TEXT NOT NULL, created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
`);

const now = () => new Date().toISOString();
const categoryOf = (category) => {
  requireCondition(typeof category === 'string' && Object.hasOwn(CATEGORIES, category), 'Select a defect category.');
  return category;
};

function readPoint(data) {
  const latitude = readNumber(data.latitude, 'Latitude', -85, 85);
  const longitude = readNumber(data.longitude, 'Longitude', -180, 180);
  requireCondition((latitude === null) === (longitude === null), 'Enter latitude and longitude together.');
  return { latitude, longitude };
}

function distanceMetres(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const arc = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742_008.8 * Math.asin(Math.sqrt(Math.min(1, arc)));
}

function replaceWards(input) {
  requireCondition(input?.type === 'FeatureCollection' && Array.isArray(input.features) &&
    input.features.length > 0 && input.features.length <= 350, 'Upload a GeoJSON FeatureCollection with up to 350 wards.');
  const wards = input.features.map((feature) => {
    const props = feature.properties || {};
    const id = readText(String(props.ward_id ?? feature.id ?? ''), 'Ward ID', 80, true);
    const source = readText(props.source, 'Ward data source', 300, true);
    return {
      id, source, name: readText(props.name, 'Ward name', 150, true),
      zone: readText(props.zone, 'Zone', 100), officer: readText(props.officer, 'Officer', 140),
      population: readNumber(props.population, 'Population', 0, 20_000_000),
      equity: readNumber(props.equity, 'Equity index', 0, 100),
      geometry: JSON.stringify(readBoundary(feature.geometry)),
    };
  });
  requireCondition(wards.every((ward) => ward.geometry !== 'null') && new Set(wards.map(({ id }) => id)).size === wards.length,
    'Each ward needs a valid polygon and a unique ID.');
  db.transaction(() => {
    db.prepare('DELETE FROM maintenance_wards').run();
    const insert = db.prepare('INSERT INTO maintenance_wards VALUES (@id,@name,@zone,@officer,@population,@equity,@source,@geometry)');
    wards.forEach((ward) => insert.run(ward));
  })();
  return wards.length;
}

function getWards() {
  return db.prepare('SELECT * FROM maintenance_wards ORDER BY id').all().map((row) => ({
    ...row, geometry: JSON.parse(row.geometry),
  }));
}

function wardFor(ticket, wards) {
  if (ticket.latitude == null || !ticket.location_source) return null;
  const matches = wards.filter(({ geometry }) => pointInBoundary(ticket.longitude, ticket.latitude, geometry));
  return matches.length === 1 ? matches[0] : null;
}

function saveRate(data) {
  const category = categoryOf(data.category);
  const rupees = readNumber(data.rate, 'Rate in rupees', 0.01, 50_000_000);
  const source = readText(data.source, 'Schedule reference', 300, true);
  requireCondition(rupees != null && ['m²', 'm³', 'each'].includes(data.unit), 'Enter a rate and unit.');
  db.prepare(`INSERT INTO maintenance_rates VALUES (?, ?, ?, ?)
    ON CONFLICT(category) DO UPDATE SET unit=excluded.unit, paise=excluded.paise, source=excluded.source`)
    .run(category, data.unit, Math.round(rupees * 100), source);
}

function ticketInput(data) {
  const point = readPoint(data);
  const input = {
    ...point, category: categoryOf(data.category),
    description: readText(data.description, 'Description', 1200, true),
    location_source: readText(data.location_source, 'Ground location source', 300, point.latitude != null),
    severity: readNumber(data.severity, 'Severity', 1, 5) ?? 2,
    facility: readText(data.facility, 'School or hospital name', 180),
    facility_distance: readNumber(data.facility_distance, 'Facility distance in metres', 0, 100000),
    quantity: readNumber(data.quantity, 'Measured quantity', 0.001, 1_000_000),
    quantity_unit: readText(data.quantity_unit, 'Measurement unit', 10),
    measurement_source: readText(data.measurement_source, 'Measurement source', 300),
  };
  requireCondition(Number.isInteger(input.severity), 'Choose a severity from 1 to 5.');
  if (data.pixels_width || data.pixels_height || data.metres_per_pixel) {
    const width = readNumber(data.pixels_width, 'Marked image width in pixels', 1, 30000);
    const height = readNumber(data.pixels_height, 'Marked image height in pixels', 1, 30000);
    const scale = readNumber(data.metres_per_pixel, 'Verified ground scale in metres per pixel', 0.00001, 10);
    requireCondition(width && height && scale && input.measurement_source, 'Supply both pixel dimensions, a verified scale and its source.');
    input.quantity = width * height * scale * scale;
    input.quantity_unit = 'm²';
  }
  if (input.quantity != null) {
    requireCondition(input.quantity <= 1_000_000 && input.measurement_source &&
      ['m²', 'm³', 'each'].includes(input.quantity_unit), 'Provide a measured quantity, unit and source.');
  }
  if (input.facility_distance != null) requireCondition(input.facility, 'Name the nearby school or hospital.');
  return input;
}

function nearbyTicket(input, except = null) {
  if (input.latitude == null || !input.location_source) return null;
  return db.prepare(`SELECT id, latitude, longitude FROM maintenance_tickets
    WHERE category = ? AND status <> 'verified_fixed' AND location_source <> ''
    AND latitude BETWEEN ? AND ? AND id IS NOT ?`)
    .all(input.category, input.latitude - 0.000025, input.latitude + 0.000025, except)
    .map((ticket) => ({ id: ticket.id, distance: distanceMetres(input, ticket) }))
    .filter(({ distance }) => distance <= 2)
    .sort((a, b) => a.distance - b.distance || a.id - b.id)[0] || null;
}

function addTicket(data, origin) {
  const input = ticketInput(data);
  return db.transaction(() => {
    const match = nearbyTicket(input);
    const id = match?.id ?? db.prepare(`
      INSERT INTO maintenance_tickets
      (category,description,latitude,longitude,location_source,severity,facility,facility_distance,
       quantity,quantity_unit,measurement_source,origin,created_at)
      VALUES (@category,@description,@latitude,@longitude,@location_source,@severity,@facility,@facility_distance,
       @quantity,@quantity_unit,@measurement_source,@origin,@created_at)
    `).run({ ...input, origin, created_at: now() }).lastInsertRowid;
    db.prepare('INSERT INTO maintenance_observations (ticket_id, description, source, observed_at) VALUES (?, ?, ?, ?)')
      .run(id, input.description, origin, now());
    return { id, merged: Boolean(match) };
  }).immediate();
}

function updateTicket(id, data, actor) {
  const existing = db.prepare('SELECT * FROM maintenance_tickets WHERE id=?').get(id);
  requireCondition(existing, 'Ticket not found.', 404);
  requireCondition(!['approved', 'verified_fixed'].includes(existing.status), 'Approved ticket details are locked.', 409);
  const input = ticketInput({ ...existing, ...data });
  const status = data.status ?? existing.status;
  requireCondition(['candidate', 'verified'].includes(status), 'Invalid review status.');
  if (status === 'verified') {
    requireCondition(input.latitude != null, 'Record a ground location before verifying the ticket.');
    const duplicate = nearbyTicket(input, id);
    requireCondition(!duplicate, duplicate ? `Ground location matches ticket #${duplicate.id}. Merge the tickets before verifying.` : '', 409);
  }
  const note = readText(data.review_note ?? existing.review_note, 'Review notes', 1200, status === 'verified');
  db.prepare(`UPDATE maintenance_tickets SET category=@category, description=@description, latitude=@latitude,
    longitude=@longitude, location_source=@location_source, severity=@severity, facility=@facility,
    facility_distance=@facility_distance, quantity=@quantity, quantity_unit=@quantity_unit,
    measurement_source=@measurement_source, status=@status, review_note=@note, reviewer=@actor, assignee=@assignee WHERE id=@id`)
    .run({ ...input, id, status, note, actor, assignee: readText(data.assignee ?? existing.assignee, 'Assignee', 180) });
}

function mergeTickets(id, intoId) {
  requireCondition(id !== intoId, 'Select two different tickets.');
  return db.transaction(() => {
    const lookup = db.prepare('SELECT * FROM maintenance_tickets WHERE id=?');
    const from = lookup.get(id);
    const into = lookup.get(intoId);
    requireCondition(from && into && from.status === 'candidate' && ['candidate', 'verified'].includes(into.status) &&
      from.category === into.category, 'Merge a candidate into an open ticket of the same category.');
    db.prepare('UPDATE maintenance_observations SET ticket_id=? WHERE ticket_id=?').run(intoId, id);
    db.prepare('UPDATE maintenance_evidence SET ticket_id=? WHERE ticket_id=?').run(intoId, id);
    db.prepare('DELETE FROM maintenance_tickets WHERE id=?').run(id);
    return { id: intoId };
  }).immediate();
}

function getDashboard() {
  const wards = getWards();
  const rates = db.prepare('SELECT * FROM maintenance_rates ORDER BY category').all();
  const issues = db.prepare('SELECT * FROM maintenance_tickets').all();
  const complaints = db.prepare('SELECT * FROM maintenance_complaints ORDER BY id DESC').all();
  const evidence = db.prepare('SELECT id, ticket_id, phase, recorded_at, source FROM maintenance_evidence ORDER BY id DESC').all();
  const observations = db.prepare('SELECT ticket_id, COUNT(*) AS count FROM maintenance_observations GROUP BY ticket_id').all();
  const enriched = issues.map((ticket) => {
    const ward = wardFor(ticket, wards);
    const rate = rates.find((rate) => rate.category === ticket.category && rate.unit === ticket.quantity_unit);
    const estimated = ticket.quantity == null || !rate ? null : Math.round(ticket.quantity * rate.paise);
    return { ...ticket, ward: ward && { id: ward.id, name: ward.name, zone: ward.zone, officer: ward.officer, source: ward.source },
      complaint_count: 0, evidence: evidence.filter((item) => item.ticket_id === ticket.id),
      observations: observations.find((item) => item.ticket_id === ticket.id)?.count ?? 0,
      estimated_paise: ticket.approved_cost ?? estimated, rate_source: ticket.approved_rate ?? rate?.source ?? null,
      priority_parts: {
        severity: ticket.severity * 9,
        population: ward?.population == null ? 0 : Math.round(Math.min(ward.population / 50_000, 1) * 15),
        equity: ward?.equity == null ? 0 : Math.round(ward.equity * 0.15),
        facility: ticket.facility_distance == null ? 0 : Math.round(15 * Math.max(0, 1 - ticket.facility_distance / 200)),
        corroboration: 0,
      },
    };
  });
  const linked = complaints.map((complaint) => {
    const match = enriched.filter((ticket) => ticket.category === complaint.category && ticket.latitude != null &&
      ticket.location_source && ['verified', 'approved', 'verified_fixed'].includes(ticket.status))
      .map((ticket) => ({ ticket, distance: distanceMetres(complaint, ticket) }))
      .filter(({ distance }) => distance <= 10)
      .sort((a, b) => Number(a.ticket.status === 'verified_fixed') - Number(b.ticket.status === 'verified_fixed') ||
        a.distance - b.distance || a.ticket.id - b.ticket.id)[0];
    if (match) match.ticket.complaint_count += 1;
    return { ...complaint, ticket_id: match?.ticket.id ?? null };
  });
  for (const ticket of enriched) {
    ticket.priority_parts.corroboration = ticket.complaint_count ? 10 : 0;
    ticket.priority = Object.values(ticket.priority_parts).reduce((sum, value) => sum + value, 0);
  }
  enriched.sort((a, b) => b.priority - a.priority || a.id - b.id);
  return { tickets: enriched, wards, rates, complaints: linked, categories: CATEGORIES };
}

function budgetPlan(cap, tickets, wardId) {
  let balance = cap;
  const selected = [];
  const deferred = [];
  for (const ticket of tickets) {
    const cost = ticket.estimated_paise;
    if (ticket.status !== 'verified' || !ticket.ward || cost == null || cost <= 0 ||
      (wardId && ticket.ward.id !== wardId)) continue;
    if (cost > balance) {
      deferred.push(ticket);
      continue;
    }
    balance -= cost;
    selected.push(ticket);
  }
  return { selected, deferred, total: cap - balance, balance };
}

function approveBudget(cap, actor, expected, wardId) {
  return db.transaction(() => {
    const { selected, total } = budgetPlan(cap, getDashboard().tickets, wardId);
    requireCondition(selected.length, 'No verified and costed ward tickets fit this budget.', 409);
    const ids = selected.map(({ id }) => id);
    requireCondition(Array.isArray(expected?.items) && JSON.stringify(expected.items) === JSON.stringify(ids) &&
      expected.total === total, 'The proposed repairs or costs changed. Recalculate the budget plan.', 409);
    if (expected.costs !== undefined) {
      requireCondition(JSON.stringify(expected.costs) === JSON.stringify(selected.map(({ estimated_paise }) => estimated_paise)),
        'The proposed repairs or costs changed. Recalculate the budget plan.', 409);
    }
    const approve = db.prepare(`UPDATE maintenance_tickets SET status='approved',
      approved_cost=?, approved_rate=?, approved_ward=? WHERE id=? AND status='verified'`);
    selected.forEach((ticket) => approve.run(ticket.estimated_paise, ticket.rate_source, JSON.stringify(ticket.ward), ticket.id));
    db.prepare('INSERT INTO maintenance_budget_approvals (cap_paise,approved_paise,actor,work_items,created_at) VALUES (?,?,?,?,?)')
      .run(cap, total, actor, JSON.stringify(ids), now());
    return { ids, total };
  }).immediate();
}

module.exports = { CATEGORIES, EVIDENCE_PHASES, addTicket, approveBudget, budgetPlan, categoryOf,
  getDashboard, getWards, mergeTickets, readPoint, replaceWards, saveRate, updateTicket, now };
