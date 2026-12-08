const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { DATA_DIR, db } = require('./db');
const { addTicket, getDashboard, now, replaceWards, saveRate } = require('./maintenance-data');

function seedMaintenanceDemo() {
  if (!process.env.GEOHEX_DATA_DIR || path.basename(DATA_DIR) !== 'demo-runtime') {
    throw new Error('Set GEOHEX_DATA_DIR to the separate demo-runtime directory.');
  }
  db.transaction(() => {
    if (['maintenance_tickets', 'maintenance_wards', 'maintenance_rates', 'maintenance_complaints']
      .some((table) => db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get())) {
      console.log('Maintenance data is already present. Use a fresh demo-runtime directory for the prepared maintenance example.');
      return;
    }

    const demoSource = 'Simulated demo data, not a municipal register or Schedule of Rates';
    const venvPython = path.resolve(__dirname, '..', '.venv', ...(process.platform === 'win32'
      ? ['Scripts', 'python.exe'] : ['bin', 'python']));
    const python = process.env.GEOHEX_PYTHON || (fs.existsSync(venvPython) ? venvPython : 'python');
    const pipeline = path.join(__dirname, '..', 'pipeline', 'maintenance_media.py');
    const ward = (id, name, south, west, north, east, population, equity) => ({
      type: 'Feature',
      properties: { ward_id: id, name, source: demoSource, zone: 'Demo zone', officer: 'Demo Municipal Engineer', population, equity },
      geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] },
    });
    const fixtures = [
      { category: 'streetlight', description: 'Replace the lamp at the community crossing', latitude: 17.34634, longitude: 78.30493,
        severity: 5, quantity: 1, unit: 'each', status: 'verified' },
      { category: 'garbage', description: 'Clear a small waste pile in the west lane', latitude: 17.34674, longitude: 78.30562,
        severity: 3, quantity: 3, unit: 'm³', status: 'verified' },
      { category: 'streetlight', description: 'Lamp restored at a separate west-ward crossing', latitude: 17.34572, longitude: 78.3038,
        severity: 4, quantity: 1, unit: 'each', status: 'verified_fixed' },
      { category: 'streetlight', description: 'Demo damaged pole awaiting officer review', latitude: 17.34724, longitude: 78.30813,
        severity: 2, quantity: 1, unit: 'each', status: 'candidate' },
    ];
    const photoDir = path.join(DATA_DIR, 'maintenance', 'originals');
    const maskedDir = path.join(DATA_DIR, 'maintenance', 'masked');
    for (const dir of [photoDir, maskedDir]) fs.mkdirSync(dir, { recursive: true });
    const photos = Object.fromEntries([
      ['before', 'streetlight-before.png'], ['after', 'streetlight-after.png'],
    ].map(([phase, name]) => {
      const filename = 'simulated-' + name;
      fs.copyFileSync(path.join(__dirname, 'demo', name), path.join(photoDir, filename));
      execFileSync(python, [pipeline, 'redact', path.join(photoDir, filename), '--output', path.join(maskedDir, filename + '.jpg')],
        { windowsHide: true });
      return [phase, filename];
    }));

    replaceWards({ type: 'FeatureCollection', features: [
      ward('D-01', 'Demo West Ward', 17.3446, 78.3018, 17.3481, 78.3062, 32000, 73),
      ward('D-02', 'Demo East Ward', 17.3446, 78.3062, 17.3481, 78.3105, 23000, 41),
    ] });
    saveRate({ category: 'garbage', unit: 'm³', rate: 350, source: demoSource });
    saveRate({ category: 'streetlight', unit: 'each', rate: 1300, source: demoSource });
    const evidence = db.prepare('INSERT INTO maintenance_evidence (ticket_id,phase,filename,recorded_at,source) VALUES (?,?,?,?,?)');
    for (const item of fixtures) {
      const { id } = addTicket({ ...item, location_source: 'Illustrative demonstration point', quantity_unit: item.unit,
        measurement_source: demoSource }, 'Simulated field observation');
      const status = item.status;
      db.prepare('UPDATE maintenance_tickets SET status=?, assignee=?, review_note=?, reviewer=? WHERE id=?')
        .run(status, 'Demo ward maintenance team', 'Illustrative review for the prototype', 'Demo Municipal Engineer', id);
      if (status === 'verified_fixed') {
        const summary = getDashboard().tickets.find((ticket) => ticket.id === id);
        db.prepare('UPDATE maintenance_tickets SET approved_cost=?, approved_rate=?, approved_ward=?, verified_at=? WHERE id=?')
          .run(summary.estimated_paise, demoSource, JSON.stringify(summary.ward), now(), id);
        evidence.run(id, 'before', photos.before, now(), 'Training illustration of the simulated crossing before repair');
        evidence.run(id, 'after', photos.after, now(), 'Training illustration of the same simulated crossing after repair');
      }
    }
    db.prepare('INSERT INTO maintenance_complaints (category,description,latitude,longitude,created_at,reference) VALUES (?,?,?,?,?,?)')
      .run('streetlight', 'The lamp at the community crossing is dark after dusk.', 17.34635, 78.30497, now(), randomUUID());
    console.log('Seeded simulated maintenance wards, rates, issues, and repair evidence.');
  }).immediate();
}

if (require.main === module) {
  try { seedMaintenanceDemo(); } finally { db.close(); }
}

module.exports = { seedMaintenanceDemo };
