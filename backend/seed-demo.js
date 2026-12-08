const { db, createUser, findUser, verifyPassword } = require('./db');

const demoAccounts = [
  { name: 'Demo Super Admin', role: 'admin', username: 'demo-admin', password: 'geohex-demo-admin' },
  { name: 'Demo Drone Survey Operator', role: 'operator', username: 'demo-operator', password: 'geohex-demo-operator' },
  { name: 'Demo Municipal Viewer', role: 'viewer', username: 'demo-viewer', password: 'geohex-demo-viewer' },
];

const seed = db.transaction(() => demoAccounts.map((account) => {
  const existing = findUser(account.username);
  if (existing && (existing.role !== account.role || !verifyPassword(account.password, existing))) {
    throw new Error(`The username ${account.username} is already assigned to a different account.`);
  }
  if (!existing) createUser(account);

  return {
    role: account.name,
    username: account.username,
    password: account.password,
    status: existing ? 'Already seeded' : 'Created',
  };
}));

try {
  console.table(seed.immediate());
  if (process.argv.includes('--survey')) {
    const { seedAnalyzerScene, seedDemoSurvey } = require('./seed-demo-survey');
    const id = seedDemoSurvey();
    seedAnalyzerScene();
    console.log(`Demo road survey ready (project ${id}).`);
  }
  if (process.argv.includes('--maintenance')) {
    require('./seed-maintenance-demo').seedMaintenanceDemo();
  }
} catch (error) {
  console.error(`Could not prepare the demo. ${error.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}
