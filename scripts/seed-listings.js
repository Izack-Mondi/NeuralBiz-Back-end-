const crypto = require('crypto');
const { openDatabase } = require('../src/db');
const { loadConfig } = require('../src/config');

if (process.env.NODE_ENV === 'production' || process.env.SEED_LISTINGS !== 'true') {
  console.log('Listings seed disabled. Set SEED_LISTINGS=true outside production to run it.');
  process.exit(0);
}

const config = loadConfig();
const db = openDatabase(config.dbPath);
const owner = db.prepare('SELECT id FROM users WHERE status = ? ORDER BY created_at LIMIT 1').get('ACTIVE');
if (!owner) {
  db.close();
  throw new Error('Create an active user before seeding listings.');
}

const now = Date.now();
db.prepare(`
  INSERT INTO listings
    (id, type, sector, category, title, description, price, price_negotiable, price_unit,
     quantity_available, county, location, image_urls, video_url, owner_id, created_at, updated_at)
  VALUES (?, 'PRODUCT', 'AGRICULTURE', 'Produce', 'Fresh tomatoes',
    'Fresh farm tomatoes available for local delivery.', 120, 0, '/kg', '200 kg',
    'Machakos', 'Machakos Town', '[]', NULL, ?, ?, ?)
`).run(crypto.randomUUID(), owner.id, now, now);
db.close();
console.log('Seeded one listing.');
