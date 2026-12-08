const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { DATA_DIR, db } = require('./db');
const { addTicket, getDashboard, now, replaceWards, saveRate } = require('./maintenance-data');

function seed() {
  if (!process.env.GEOHEX_DATA_DIR || path.basename(DATA_DIR) !== 'demo-runtime') {
    throw new Error('Set GEOHEX_DATA_DIR to the separate demo-runtime directory.');
  }
  if (db.prepare('SELECT 1 FROM maintenance_tickets LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM maintenance_wards LIMIT 1').get()) return;

  const demoSource = 'Simulated demo data, not a municipal register or Schedule of Rates';
  const python = process.env.GEOHEX_PYTHON || path.resolve(__dirname, '..', '.venv', 'Scripts', 'python.exe');
  const pipeline = path.join(__dirname, '..', 'pipeline', 'maintenance_media.py');
  const ward = (id, name, south, west, north, east, population, equity) => ({
    type: 'Feature',
    properties: { ward_id: id, name, source: demoSource, zone: 'Demo zone', officer: 'Demo Municipal Engineer', population, equity },
    geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] },
  });
  const fixtures = [
    { category: 'pothole', description: 'Demo pothole on the school access route', latitude: 17.34634, longitude: 78.30493,
      severity: 5, quantity: 4, unit: 'm²', facility: 'Demo school', facilityDistance: 46, status: 'verified' },
    { category: 'garbage', description: 'Demo waste pile beside the east lane', latitude: 17.34674, longitude: 78.30762,
      severity: 3, quantity: 2, unit: 'm³', status: 'verified' },
    { category: 'drainage', description: 'Demo drain blockage cleared on the west lane', latitude: 17.34572, longitude: 78.3038,
      severity: 4, quantity: 1, unit: 'each', status: 'verified_fixed' },
    { category: 'streetlight', description: 'Demo damaged pole awaiting officer review', latitude: 17.34724, longitude: 78.30813,
      severity: 2, quantity: 1, unit: 'each', status: 'candidate' },
  ];
  const photoDir = path.join(DATA_DIR, 'maintenance', 'originals');
  const maskedDir = path.join(DATA_DIR, 'maintenance', 'masked');
  for (const dir of [photoDir, maskedDir]) fs.mkdirSync(dir, { recursive: true });
  const photos = Object.fromEntries([
    ['before', 'road-baseline.png'], ['after', 'road-follow-up.png'],
  ].map(([phase, name]) => {
    const filename = 'simulated-' + name;
    fs.copyFileSync(path.join(__dirname, 'demo', name), path.join(photoDir, filename));
    execFileSync(python, [pipeline, 'redact', path.join(photoDir, filename), '--output', path.join(maskedDir, filename + '.jpg')],
      { windowsHide: true });
    return [phase, filename];
  }));

  db.transaction(() => {
    replaceWards({ type: 'FeatureCollection', features: [
      ward('D-01', 'Demo West Ward', 17.3446, 78.3018, 17.3481, 78.3062, 32000, 73),
      ward('D-02', 'Demo East Ward', 17.3446, 78.3062, 17.3481, 78.3105, 23000, 41),
    ] });
    saveRate({ category: 'pothole', unit: 'm²', rate: 620, source: demoSource });
    saveRate({ category: 'garbage', unit: 'm³', rate: 350, source: demoSource });
    saveRate({ category: 'drainage', unit: 'each', rate: 850, source: demoSource });
    saveRate({ category: 'streetlight', unit: 'each', rate: 1300, source: demoSource });
    const evidence = db.prepare('INSERT INTO maintenance_evidence (ticket_id,phase,filename,recorded_at,source) VALUES (?,?,?,?,?)');
    for (const item of fixtures) {
      const { id } = addTicket({ ...item, location_source: 'Illustrative demonstration point', quantity_unit: item.unit,
        measurement_source: demoSource, facility_distance: item.facilityDistance }, 'Simulated drone observation');
      const status = item.status;
      db.prepare('UPDATE maintenance_tickets SET status=?, assignee=?, review_note=?, reviewer=? WHERE id=?')
        .run(status, 'Demo ward maintenance team', 'Illustrative review for the prototype', 'Demo Municipal Engineer', id);
      evidence.run(id, 'before', photos.before, now(), 'Simulated baseline road plan');
      if (status === 'verified_fixed') {
        const summary = getDashboard().tickets.find((ticket) => ticket.id === id);
        db.prepare('UPDATE maintenance_tickets SET approved_cost=?, approved_rate=?, approved_ward=?, verified_at=? WHERE id=?')
          .run(summary.estimated_paise, demoSource, JSON.stringify(summary.ward), now(), id);
        evidence.run(id, 'after', photos.after, now(), 'Simulated follow-up road plan');
      }
    }
    db.prepare('INSERT INTO maintenance_complaints (category,description,latitude,longitude,created_at,reference) VALUES (?,?,?,?,?,?)')
      .run('pothole', 'Simulated citizen report near the school entrance', 17.34635, 78.30497, now(), randomUUID());
  }).immediate();
  console.log('Seeded simulated maintenance wards, rates, issues, and repair evidence.');
}

try { seed(); } finally { db.close(); }
