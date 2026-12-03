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

async function createPost(token, input) {
  return gql(
    `mutation($input: CreatePostInput!) {
      createPost(input: $input) {
        id type title price priceUnit quantityAvailable priceNegotiable
        availability yearsExperience owner { id } media { id kind url }
      }
    }`,
    { input },
    token,
  );
}

const postInput = (overrides = {}) => ({
  type: 'PRODUCT',
  title: 'Fresh tomatoes',
  description: 'Locally grown tomatoes',
  sector: 'AGRICULTURE',
  category: 'Produce',
  county: 'Machakos',
  price: 150,
  priceUnit: 'kg',
  quantityAvailable: '50',
  priceNegotiable: false,
  mediaAssetIds: ['image-owner'],
  ...overrides,
});

before(async () => {
  app = await createApp({ dbPath: ':memory:', jwtSecret: 'test-secret', bcryptRounds: 4 });
  const now = Date.now();
  const password = bcrypt.hashSync('Strong$Pass1', 4);
  for (const [id, name, email] of [
    ['owner-id', 'Post Owner', 'owner@example.com'],
    ['other-id', 'Other User', 'other@example.com'],
  ]) {
    app.db.prepare(`
      INSERT INTO users (id, full_name, email, password_hash, status, email_verified, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
    `).run(id, name, email, password, now, now);
  }
  url = `http://127.0.0.1:${await app.listen(0)}/graphql`;
  ownerToken = await login('owner@example.com');
  otherToken = await login('other@example.com');
  for (const [id, ownerId, kind, fileUrl] of [
    ['image-owner', 'owner-id', 'IMAGE', 'https://media.example/image.jpg'],
    ['image-other', 'other-id', 'IMAGE', 'https://media.example/other.jpg'],
    ['video-owner', 'owner-id', 'VIDEO', 'https://media.example/video.mp4'],
  ]) {
    app.db.prepare(`
      INSERT INTO media_assets (id, owner_id, kind, original_url, status, created_at)
      VALUES (?, ?, ?, ?, 'READY', ?)
    `).run(id, ownerId, kind, fileUrl, now);
  }
});

after(async () => {
  await app.close();
});

test('posts supports app filters and extended Post fields; homeFeed paginates', async () => {
  const first = await createPost(ownerToken, postInput());
  const second = await createPost(ownerToken, postInput({
    title: 'Tomato seedlings',
    price: 250,
    priceUnit: 'tray',
    quantityAvailable: '12',
    priceNegotiable: true,
  }));
  assert.equal(first.errors, undefined);
  assert.equal(first.data.createPost.priceUnit, 'kg');
  assert.equal(first.data.createPost.quantityAvailable, '50');
  assert.equal(first.data.createPost.priceNegotiable, false);
  assert.equal(second.errors, undefined);

  const filtered = await gql(
    `query($minPrice: Float, $maxPrice: Float) {
      posts(minPrice: $minPrice, maxPrice: $maxPrice) {
        edges { node { id title price priceUnit quantityAvailable priceNegotiable } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { minPrice: 100, maxPrice: 200 },
    ownerToken,
  );
  assert.equal(filtered.errors, undefined);
  assert.deepEqual(filtered.data.posts.edges.map((edge) => edge.node.title), ['Fresh tomatoes']);

  const page = await gql(
    `query($tab: FeedTab, $first: Int) {
      homeFeed(tab: $tab, first: $first) {
        edges { cursor node { id title priceUnit quantityAvailable priceNegotiable } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    { tab: 'ALL', first: 1 },
    ownerToken,
  );
  assert.equal(page.errors, undefined);
  assert.equal(page.data.homeFeed.edges.length, 1);
  assert.equal(page.data.homeFeed.pageInfo.hasNextPage, true);
  assert.ok(page.data.homeFeed.pageInfo.endCursor);
});

test('updatePost is owner-only and updates media and post fields', async () => {
  const created = await createPost(ownerToken, postInput({ title: 'Update target' }));
  const id = created.data.createPost.id;
  const denied = await gql(
    `mutation($input: UpdatePostInput!) {
      updatePost(input: $input) { id }
    }`,
    { input: { id, title: 'Unauthorized edit' } },
    otherToken,
  );
  assert.equal(denied.errors[0].extensions.code, 'FORBIDDEN');

  const updated = await gql(
    `mutation($input: UpdatePostInput!) {
      updatePost(input: $input) {
        id title priceUnit quantityAvailable priceNegotiable media { id url }
      }
    }`,
    { input: { id, title: 'Updated listing', priceUnit: 'box', mediaAssetIds: ['image-owner'] } },
    ownerToken,
  );
  assert.equal(updated.errors, undefined);
  assert.equal(updated.data.updatePost.title, 'Updated listing');
  assert.equal(updated.data.updatePost.priceUnit, 'box');
  assert.equal(updated.data.updatePost.media[0].id, 'image-owner');
});

test('service offerings, opportunity insights, and playback resolve from stored data', async () => {
  const offering = await gql(
    `mutation($input: CreateServiceOfferingInput!) {
      createServiceOffering(input: $input)
    }`,
    {
      input: {
        title: 'Farm consulting',
        category: 'Consulting',
        vertical: 'AGRICULTURE',
        county: 'Nakuru',
        description: 'Advice for small farms',
        skills: ['soil testing'],
        yearsExperience: 5,
        startingPrice: 300,
        priceUnit: 'hour',
        demoAssetId: 'video-owner',
      },
    },
    ownerToken,
  );
  assert.equal(offering.errors, undefined);
  const storedService = app.db.prepare('SELECT * FROM services WHERE id = ?')
    .get(offering.data.createServiceOffering);
  assert.equal(storedService.vertical, 'AGRICULTURE');
  assert.deepEqual(JSON.parse(storedService.skills), ['soil testing']);
  assert.equal(storedService.demo_asset_id, 'video-owner');

  const post = await createPost(ownerToken, postInput({
    type: 'SERVICE',
    title: 'Video service',
    mediaAssetIds: ['video-owner'],
  }));
  assert.equal(post.errors, undefined);

  const playback = await gql(
    'query($postId: ID!) { playback(postId: $postId) { hlsUrl durationSec expiresAt } }',
    { postId: post.data.createPost.id },
    ownerToken,
  );
  assert.equal(playback.errors, undefined);
  assert.equal(playback.data.playback.hlsUrl, 'https://media.example/video.mp4');

  const insights = await gql(
    `query($first: Int) {
      opportunityInsights(first: $first) {
        insights { id key vertical category region score payload postId createdAt }
        hasNextPage endCursor status
      }
    }`,
    { first: 20 },
    ownerToken,
  );
  assert.equal(insights.errors, undefined);
  assert.ok(insights.data.opportunityInsights.insights.length > 0);
  assert.ok(insights.data.opportunityInsights.insights.some(
    (item) => item.payload.title === 'Video service',
  ));
  assert.equal(insights.data.opportunityInsights.status, 'READY');
});

test('protected feed operations return a coded authentication error', async () => {
  const result = await gql('query { homeFeed { edges { cursor } } }');
  assert.equal(result.errors[0].extensions.code, 'UNAUTHENTICATED');
});
