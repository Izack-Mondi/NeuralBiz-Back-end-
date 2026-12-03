const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createApp } = require('../src/app');

let app;
let baseUrl;
let graphqlUrl;
let token;
let uploadDirectory;

async function graphql(query, variables = {}, accessToken = token) {
  const response = await fetch(graphqlUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  return { response, body: await response.json() };
}

async function upload({
  filename,
  mimeType,
  kind,
  bytes = new Uint8Array([0, 1, 2, 3]),
  thumbnail = false,
  includeFile = true,
}) {
  const form = new FormData();
  form.append('kind', kind);
  if (includeFile) form.append('file', new Blob([bytes], { type: mimeType }), filename);
  if (thumbnail) {
    form.append(
      'thumbnail',
      new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' }),
      'farm-demo.jpg',
    );
  }
  return fetch(`${baseUrl}/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
}

before(async () => {
  const portProbe = net.createServer();
  await new Promise((resolve, reject) => {
    portProbe.once('error', reject);
    portProbe.listen(0, '127.0.0.1', resolve);
  });
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => {
    portProbe.close((error) => error ? reject(error) : resolve());
  });

  uploadDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'neuralbiz-e2e-'));
  app = await createApp({
    dbPath: ':memory:',
    uploadDirectory,
    publicBaseUrl: `http://127.0.0.1:${port}`,
    port,
    jwtSecret: 'e2e-only-secret',
    bcryptRounds: 4,
  });
  baseUrl = `http://127.0.0.1:${await app.listen(port)}`;
  graphqlUrl = `${baseUrl}/graphql`;

  const now = Date.now();
  app.db.prepare(`
    INSERT INTO users (id, full_name, email, password_hash, status, email_verified, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
  `).run(
    'e2e-owner',
    'E2E Owner',
    'e2e-owner@example.com',
    bcrypt.hashSync('E2E-only-password', 4),
    now,
    now,
  );
  const login = await graphql(
    'mutation Login($input: LoginInput!) { login(input: $input) { accessToken } }',
    { input: { identifier: 'e2e-owner@example.com', password: 'E2E-only-password' } },
    null,
  );
  assert.equal(login.response.status, 200);
  assert.equal(login.body.errors, undefined);
  token = login.body.data.login.accessToken;
});

after(async () => {
  if (app) await app.close();
  if (uploadDirectory) await fs.rm(uploadDirectory, { recursive: true, force: true });
});

test('HTTP journey covers health, auth, feeds, listings, posting, media, and playback', async () => {
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const home = await graphql(
    `query HomeFeed($first: Int) {
      homeFeed(first: $first) { edges { node { id title } } pageInfo { hasNextPage } }
    }`,
    { first: 1 },
  );
  assert.equal(home.body.errors, undefined);

  const imageResponse = await upload({
    filename: 'produce.jpg',
    mimeType: 'image/jpeg',
    kind: 'IMAGE',
  });
  assert.equal(imageResponse.status, 201, await imageResponse.clone().text());
  const image = await imageResponse.json();
  assert.deepEqual(
    { assetId: typeof image.assetId, url: typeof image.url, kind: image.kind },
    { assetId: 'string', url: 'string', kind: 'IMAGE' },
  );

  const product = await graphql(
    `mutation CreateProductPost($input: CreatePostInput!) {
      createPost(input: $input) { id title type media { id kind url } }
    }`,
    {
      input: {
        type: 'PRODUCT',
        title: 'Fresh tomatoes',
        description: 'Locally grown tomatoes',
        sector: 'AGRICULTURE',
        category: 'Produce',
        county: 'Machakos',
        price: 150,
        mediaAssetIds: [image.assetId],
      },
    },
  );
  assert.equal(product.body.errors, undefined);
  assert.equal(product.body.data.createPost.media[0].id, image.assetId);

  const serviceOffering = await graphql(
    `mutation CreateServiceOffering($input: CreateServiceOfferingInput!) {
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
      },
    },
  );
  assert.equal(serviceOffering.body.errors, undefined);
  assert.ok(serviceOffering.body.data.createServiceOffering);

  const videoResponse = await upload({
    filename: 'farm-demo.mp4',
    mimeType: 'video/mp4',
    kind: 'VIDEO',
    thumbnail: true,
  });
  assert.equal(videoResponse.status, 201, await videoResponse.clone().text());
  const video = await videoResponse.json();
  assert.equal(video.kind, 'VIDEO');
  assert.ok(video.assetId);
  assert.ok(video.thumbnailUrl);
  const thumbnailResponse = await fetch(video.thumbnailUrl);
  assert.equal(thumbnailResponse.status, 200);
  assert.deepEqual(
    [...new Uint8Array(await thumbnailResponse.arrayBuffer())],
    [9, 8, 7],
  );

  const service = await graphql(
    `mutation CreateServicePost($input: CreatePostInput!) {
      createPost(input: $input) { id type media { id kind thumbnailUrl } }
    }`,
    {
      input: {
        type: 'SERVICE',
        title: 'Farm advisory',
        description: 'On-site advisory service',
        sector: 'AGRICULTURE',
        category: 'Consulting',
        county: 'Nakuru',
        mediaAssetIds: [image.assetId, video.assetId],
      },
    },
  );
  assert.equal(service.body.errors, undefined);
  assert.equal(
    service.body.data.createPost.media.find((item) => item.kind === 'VIDEO')
      .thumbnailUrl,
    video.thumbnailUrl,
  );
  const servicePostId = service.body.data.createPost.id;

  const update = await graphql(
    `mutation UpdatePost($input: UpdatePostInput!) {
      updatePost(input: $input) { id title }
    }`,
    { input: { id: product.body.data.createPost.id, title: 'Updated tomatoes' } },
  );
  assert.equal(update.body.errors, undefined);
  assert.equal(update.body.data.updatePost.title, 'Updated tomatoes');

  const filteredPosts = await graphql(
    `query FilteredPosts(
      $type: PostType, $sector: Sector, $category: String, $county: String,
      $search: String, $minPrice: Float, $maxPrice: Float, $first: Int, $after: String
    ) {
      posts(
        type: $type, sector: $sector, category: $category, county: $county,
        search: $search, minPrice: $minPrice, maxPrice: $maxPrice, first: $first, after: $after
      ) {
        edges { cursor node { id title type } }
        pageInfo { hasNextPage endCursor }
      }
    }`,
    {
      type: 'PRODUCT',
      sector: 'AGRICULTURE',
      category: 'Produce',
      county: 'Machakos',
      search: 'tomatoes',
      minPrice: 100,
      maxPrice: 200,
      first: 1,
      after: null,
    },
  );
  assert.equal(filteredPosts.body.errors, undefined);
  assert.equal(filteredPosts.body.data.posts.edges.length, 1);
  assert.equal(filteredPosts.body.data.posts.edges[0].node.id, product.body.data.createPost.id);
  assert.equal(typeof filteredPosts.body.data.posts.pageInfo.hasNextPage, 'boolean');

  const listingCreate = await graphql(
    `mutation CreateListing($input: CreateListingInput!) {
      createListing(input: $input) { id title type }
    }`,
    {
      input: {
        type: 'PRODUCT',
        sector: 'AGRICULTURE',
        category: 'Produce',
        title: 'Tomato crates',
        description: 'Fresh tomato crates',
        price: 150,
        county: 'Machakos',
        location: 'Machakos',
      },
    },
  );
  assert.equal(listingCreate.body.errors, undefined);
  const listings = await graphql(
    `query Listings($filter: ListingFilterInput, $limit: Int) {
      listings(filter: $filter, limit: $limit) {
        items { id title type }
        nextCursor
        hasMore
      }
    }`,
    {
      filter: {
        type: 'PRODUCT',
        sector: 'AGRICULTURE',
        category: 'Produce',
        county: 'Machakos',
        search: 'tomato',
        minPrice: 100,
        maxPrice: 200,
      },
      limit: 10,
    },
  );
  assert.equal(listings.body.errors, undefined);
  assert.equal(listings.body.data.listings.items[0].id, listingCreate.body.data.createListing.id);

  const insights = await graphql(
    `query OpportunityInsights($first: Int) {
      opportunityInsights(first: $first) {
        insights { id postId payload }
        hasNextPage endCursor status
      }
    }`,
    { first: 10 },
  );
  assert.equal(insights.body.errors, undefined);
  assert.ok(insights.body.data.opportunityInsights.insights.length > 0);

  const playback = await graphql(
    'query Playback($postId: ID!) { playback(postId: $postId) { hlsUrl durationSec expiresAt } }',
    { postId: servicePostId },
  );
  assert.equal(playback.body.errors, undefined);
  assert.equal(playback.body.data.playback.hlsUrl, video.url);
});

test('protected GraphQL operations return coded errors for missing and bad tokens', async () => {
  for (const accessToken of [null, 'not-a-valid-token']) {
    const result = await graphql('query { homeFeed { edges { cursor } } }', {}, accessToken);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.errors[0].extensions.code, 'UNAUTHENTICATED');
  }
});

test('upload rejects oversized, unsupported, and incomplete multipart requests', async () => {
  const oversized = await upload({
    filename: 'large.jpg',
    mimeType: 'image/jpeg',
    kind: 'IMAGE',
    bytes: new Uint8Array(5 * 1024 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, 'FILE_TOO_LARGE');

  const unsupported = await upload({
    filename: 'clip.webm',
    mimeType: 'video/webm',
    kind: 'VIDEO',
  });
  assert.equal(unsupported.status, 415);
  assert.equal((await unsupported.json()).code, 'UNSUPPORTED_FORMAT');

  const missingFile = await upload({
    filename: '',
    mimeType: '',
    kind: 'IMAGE',
    includeFile: false,
  });
  assert.equal(missingFile.status, 400);
  assert.equal((await missingFile.json()).code, 'INVALID_UPLOAD');
});
