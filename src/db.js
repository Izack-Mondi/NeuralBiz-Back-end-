const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

// Each entry runs once, in order. Never edit an old entry: add a new one.
const MIGRATIONS = [
  // 1: users + auth
  `
  CREATE TABLE users (
    id             TEXT PRIMARY KEY,
    full_name      TEXT NOT NULL,
    email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone_number   TEXT UNIQUE,
    password_hash  TEXT,
    country        TEXT,
    location       TEXT,
    interests      TEXT NOT NULL DEFAULT '[]',
    status         TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
    email_verified INTEGER NOT NULL DEFAULT 0,
    phone_verified INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );

  CREATE TABLE verification_codes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method       TEXT NOT NULL,
    code_hash    TEXT NOT NULL,
    expires_at   INTEGER NOT NULL,
    attempts     INTEGER NOT NULL DEFAULT 0,
    consumed_at  INTEGER,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX idx_codes_user ON verification_codes(user_id, created_at);

  CREATE TABLE refresh_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    expires_at   INTEGER NOT NULL,
    revoked_at   INTEGER,
    replaced_by  TEXT,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX idx_refresh_user ON refresh_tokens(user_id);
  `,

  // 2: marketplace + feed content (used from step 3 onward)
  `
  CREATE TABLE products (
    id            TEXT PRIMARY KEY,
    seller_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    description   TEXT,
    price         REAL NOT NULL,
    unit          TEXT NOT NULL,
    category      TEXT NOT NULL,
    location      TEXT,
    media_url     TEXT,
    thumbnail_url TEXT,
    media_type    TEXT NOT NULL DEFAULT 'IMAGE',
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_products_seller ON products(seller_id);
  CREATE INDEX idx_products_category ON products(category);

  CREATE TABLE services (
    id            TEXT PRIMARY KEY,
    provider_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    description   TEXT,
    category      TEXT NOT NULL,
    location      TEXT,
    price         TEXT,
    availability  TEXT,
    experience    TEXT,
    media_url     TEXT,
    thumbnail_url TEXT,
    media_type    TEXT NOT NULL DEFAULT 'IMAGE',
    rating        REAL NOT NULL DEFAULT 0,
    reviews       INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_services_provider ON services(provider_id);

  CREATE TABLE posts (
    id             TEXT PRIMARY KEY,
    author_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type           TEXT NOT NULL DEFAULT 'GENERAL',
    caption        TEXT,
    media_url      TEXT,
    thumbnail_url  TEXT,
    media_type     TEXT NOT NULL DEFAULT 'IMAGE',
    product_id     TEXT REFERENCES products(id) ON DELETE SET NULL,
    service_id     TEXT REFERENCES services(id) ON DELETE SET NULL,
    likes_count    INTEGER NOT NULL DEFAULT 0,
    comments_count INTEGER NOT NULL DEFAULT 0,
    views_count    INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX idx_posts_feed ON posts(created_at DESC, id DESC);
  CREATE INDEX idx_posts_type ON posts(type, created_at DESC);
  `,

  // 3: unified marketplace posts and uploaded media
  `
  CREATE TABLE media_assets (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('IMAGE', 'VIDEO')),
    original_url TEXT NOT NULL,
    thumbnail_url TEXT,
    hls_url TEXT,
    status TEXT NOT NULL DEFAULT 'READY',
    duration_seconds REAL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_media_owner ON media_assets(owner_id);

  CREATE TABLE market_posts (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('PRODUCT', 'SERVICE', 'SALE_REQUEST')),
    title TEXT NOT NULL,
    description TEXT,
    sector TEXT NOT NULL CHECK (sector IN ('AGRICULTURE', 'BUSINESS')),
    category TEXT NOT NULL,
    county TEXT NOT NULL,
    price REAL,
    is_barter_available INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_market_posts_feed ON market_posts(status, type, created_at DESC, id DESC);

  CREATE TABLE post_media (
    post_id TEXT NOT NULL REFERENCES market_posts(id) ON DELETE CASCADE,
    media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
    display_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (post_id, media_asset_id)
  );
  `,

  // 4: listings, reports, and analytics
  `
  CREATE TABLE listings (
    id                  TEXT PRIMARY KEY,
    type                TEXT NOT NULL CHECK (type IN ('PRODUCT', 'SERVICE')),
    sector              TEXT NOT NULL CHECK (sector IN ('AGRICULTURE', 'BUSINESS')),
    category            TEXT NOT NULL,
    title               TEXT NOT NULL,
    description         TEXT NOT NULL,
    price               REAL,
    price_negotiable    INTEGER NOT NULL DEFAULT 0,
    price_unit          TEXT,
    quantity_available  TEXT,
    county              TEXT NOT NULL,
    location            TEXT NOT NULL,
    image_urls          TEXT NOT NULL DEFAULT '[]',
    video_url           TEXT,
    status              TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'HIDDEN', 'ARCHIVED')),
    owner_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    report_count        INTEGER NOT NULL DEFAULT 0,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
  );
  CREATE INDEX idx_listings_feed ON listings(status, type, sector, county, created_at DESC, id DESC);

  CREATE TABLE reports (
    id          TEXT PRIMARY KEY,
    listing_id  TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason      TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_reports_listing ON reports(listing_id, created_at DESC);

  CREATE TABLE analytics_events (
    id          TEXT PRIMARY KEY,
    event_name  TEXT NOT NULL,
    entity_id   TEXT,
    user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
    payload     TEXT NOT NULL DEFAULT '{}',
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_analytics_events_name ON analytics_events(event_name, created_at DESC);
  `,

  // 5: expanded posts and structured service offerings
  `
  ALTER TABLE market_posts ADD COLUMN price_unit TEXT;
  ALTER TABLE market_posts ADD COLUMN quantity_available TEXT;
  ALTER TABLE market_posts ADD COLUMN price_negotiable INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE market_posts ADD COLUMN availability TEXT;
  ALTER TABLE market_posts ADD COLUMN years_experience INTEGER;

  ALTER TABLE services ADD COLUMN vertical TEXT NOT NULL DEFAULT 'BUSINESS';
  ALTER TABLE services ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE services ADD COLUMN years_experience INTEGER;
  ALTER TABLE services ADD COLUMN price_unit TEXT;
  ALTER TABLE services ADD COLUMN demo_asset_id TEXT REFERENCES media_assets(id);
  `,
];

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

// node:sqlite is synchronous, so run multi-statement work inside one
// transaction (no `await` inside fn).
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDatabase, transaction };
