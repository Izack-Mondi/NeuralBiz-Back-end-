const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');

let app;
let url;
let ownerToken;
let otherToken;

async function gql(query, variables = {}, token) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

async function login(email) {
  const result = await gql(
    'mutation($input: LoginInput!) { login(input: $input) { accessToken } }',
    { input: { identifier: email, password: 'Strong$Pass1' } },
  );
  return result.data.login.accessToken;
}

before(async () => {
  app = await createApp({ dbPath: ':memory:', jwtSecret: 'test-secret', bcryptRounds: 4 });
  const now = Date.now();
  const password = bcrypt.hashSync('Strong$Pass1', 4);
  app.db.prepare(`
    INSERT INTO users (id, full_name, email, password_hash, status, email_verified, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
  `).run('owner-id', ' Listing Owner ', 'owner@example.com', password, now, now);
  app.db.prepare(`
    INSERT INTO users (id, full_name, email, password_hash, status, email_verified, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
  `).run('other-id', ' Other User ', 'other@example.com', password, now, now);
  url = `http://127.0.0.1:${await app.listen(0)}/graphql`;
  ownerToken = await login('owner@example.com');
  otherToken = await login('other@example.com');
});

after(async () => app.close());

const input = {
  type: 'PRODUCT',
  sector: 'AGRICULTURE',
  category: 'Produce',
  title: 'Fresh tomatoes',
  description: 'Farm fresh tomatoes',
  price: 120,
  county: 'Machakos',
  location: 'Machakos Town',
  imageUrls: ['https://example.com/tomatoes.jpg'],
};

test('create, filter + pagination, owner-only update, archive, and report listing', async () => {
  const created = await gql(
    'mutation($input: CreateListingInput!) { createListing(input: $input) { id title status owner { id displayName } } }',
    { input },
    ownerToken,
  );
  assert.equal(created.errors, undefined);
  const listingId = created.data.createListing.id;
  assert.equal(created.data.createListing.status, 'ACTIVE');
  assert.equal(created.data.createListing.owner.displayName, ' Listing Owner ');

  const second = await gql(
    'mutation($input: CreateListingInput!) { createListing(input: $input) { id } }',
    { input: { ...input, title: 'Tomato seedlings' } },
    ownerToken,
  );
  assert.equal(second.errors, undefined);

  const filtered = await gql(
    'query($filter: ListingFilterInput!) { listings(filter: $filter, limit: 1) { items { id title } hasMore nextCursor } }',
    { filter: { search: 'TOMATO' } },
    otherToken,
  );
  const firstPageId = filtered.data.listings.items[0].id;
  assert.ok([listingId, second.data.createListing.id].includes(firstPageId));
  assert.equal(filtered.data.listings.hasMore, true);
  assert.ok(filtered.data.listings.nextCursor);
  const nextPage = await gql(
    'query($filter: ListingFilterInput!, $cursor: String) { listings(filter: $filter, cursor: $cursor, limit: 1) { items { id } hasMore } }',
    { filter: { search: 'TOMATO' }, cursor: filtered.data.listings.nextCursor },
    otherToken,
  );
  assert.deepEqual(nextPage.data.listings.items.map((item) => item.id), [
    firstPageId === listingId ? second.data.createListing.id : listingId,
  ]);

  const denied = await gql(
    'mutation($id: ID!, $input: UpdateListingInput!) { updateListing(id: $id, input: $input) { id } }',
    { id: listingId, input: { title: 'Changed' } },
    otherToken,
  );
  assert.equal(denied.errors[0].extensions.code, 'FORBIDDEN');

  const updated = await gql(
    'mutation($id: ID!, $input: UpdateListingInput!) { updateListing(id: $id, input: $input) { title } }',
    { id: listingId, input: { title: 'Updated tomatoes' } },
    ownerToken,
  );
  assert.equal(updated.data.updateListing.title, 'Updated tomatoes');

  const report = await gql(
    'mutation($id: ID!, $reason: String!) { reportListing(id: $id, reason: $reason) }',
    { id: listingId, reason: 'Misleading price' },
    otherToken,
  );
  assert.equal(report.data.reportListing, true);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM reports WHERE listing_id = ?').get(listingId).count, 1);

  const archived = await gql('mutation($id: ID!) { archiveListing(id: $id) }', { id: listingId }, ownerToken);
  assert.equal(archived.data.archiveListing, true);
  const hidden = await gql('query($id: ID!) { listing(id: $id) { id } }', { id: listingId }, otherToken);
  assert.equal(hidden.data.listing, null);
});
