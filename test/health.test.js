const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { formatGraphQLError } = require('../src/errors');

let app;
let baseUrl;

before(async () => {
  app = await createApp({ dbPath: ':memory:', jwtSecret: 'test-secret' });
  baseUrl = `http://127.0.0.1:${await app.listen(0)}`;
});

after(async () => {
  await app.close();
});

test('health endpoint returns a dependency-free healthy response', async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('unclassified GraphQL errors receive a safe INTERNAL code and message', () => {
  const formatted = formatGraphQLError(
    { message: 'database password leaked', extensions: { code: 'INTERNAL_SERVER_ERROR' } },
    new Error('database password leaked'),
  );
  assert.deepEqual(formatted, {
    message: 'An unexpected error occurred.',
    extensions: { code: 'INTERNAL' },
  });
});
