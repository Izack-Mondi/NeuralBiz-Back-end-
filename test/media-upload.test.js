const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');

let app;
let baseUrl;
let token;

before(async () => {
  app = await createApp({
    dbPath: ':memory:',
    jwtSecret: 'test-secret',
    bcryptRounds: 4,
    publicBaseUrl: 'http://127.0.0.1:3000',
  });
  const now = Date.now();
  app.db.prepare(`
    INSERT INTO users (id, full_name, email, password_hash, status, email_verified, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
  `).run(
    'upload-user',
    'Upload User',
    'upload@example.com',
    bcrypt.hashSync('Strong$Pass1', 4),
    now,
    now,
  );
  baseUrl = `http://127.0.0.1:${await app.listen(0)}`;
  const loginResponse = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'mutation($input: LoginInput!) { login(input: $input) { accessToken } }',
      variables: {
        input: { identifier: 'upload@example.com', password: 'Strong$Pass1' },
      },
    }),
  });
  token = (await loginResponse.json()).data.login.accessToken;
});

after(async () => app.close());

async function upload({
  filename = 'photo.png',
  mimeType = 'image/png',
  size = 16,
  kind = 'IMAGE',
}) {
  const form = new FormData();
  form.append('kind', kind);
  form.append('file', new Blob([new Uint8Array(size)], { type: mimeType }), filename);
  return fetch(`${baseUrl}/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
}

test('streams an image and returns the standardized asset response', async () => {
  const response = await upload({});
  assert.equal(response.status, 201, await response.clone().text());
  const result = await response.json();
  assert.deepEqual(Object.keys(result).sort(), [
    'assetId',
    'kind',
    'mimeType',
    'size',
    'url',
  ]);
  assert.equal(typeof result.assetId, 'string');
  assert.equal(result.kind, 'IMAGE');
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.size, 16);
});

test('rejects an image exceeding the streaming size limit', async () => {
  const response = await upload({ size: 5 * 1024 * 1024 + 1 });
  assert.equal(response.status, 413, await response.clone().text());
  assert.deepEqual(await response.json(), {
    code: 'FILE_TOO_LARGE',
    message: 'The selected file is too large.',
  });
});

test('rejects formats outside the shared upload allow-list', async () => {
  const response = await upload({
    filename: 'clip.webm',
    mimeType: 'video/webm',
  });
  assert.equal(response.status, 415);
  assert.equal((await response.json()).code, 'UNSUPPORTED_FORMAT');
});

test('accepts MOV video uploads and returns the asset ID', async () => {
  const response = await upload({
    filename: 'clip.mov',
    mimeType: 'video/quicktime',
    kind: 'VIDEO',
  });
  assert.equal(response.status, 201, await response.clone().text());
  const result = await response.json();
  assert.equal(result.kind, 'VIDEO');
  assert.equal(result.mimeType, 'video/quicktime');
  assert.equal(result.size, 16);
  assert.ok(result.assetId);
});
