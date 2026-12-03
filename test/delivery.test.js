const { test } = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');

const delivery = require('../src/delivery');
const { normalizePhone } = require('../src/auth/validation');

const SMS_ENV = ['NODE_ENV', 'AT_USERNAME', 'AT_API_KEY', 'AT_SENDER_ID', 'SMS_DEV_FALLBACK'];

async function withSmsEnvironment(values, fn) {
  const original = Object.fromEntries(SMS_ENV.map((key) => [key, process.env[key]]));
  for (const key of SMS_ENV) delete process.env[key];
  Object.assign(process.env, values);
  try {
    return await fn();
  } finally {
    for (const key of SMS_ENV) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
}

test('EMAIL codes are sent through the SMTP transport', async () => {
  process.env.SMTP_USER = 'noreply@example.com';
  delivery.setTransporter(nodemailer.createTransport({ jsonTransport: true }));

  const sent = [];
  const real = delivery.getTransporter();
  const originalSend = real.sendMail.bind(real);
  real.sendMail = async (m) => {
    const info = await originalSend(m);
    sent.push(JSON.parse(info.message));
    return info;
  };

  await delivery.sendVerificationCode({
    method: 'EMAIL',
    destination: 'henry@example.com',
    code: '482913',
    expiresInMinutes: 10,
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0].address, 'henry@example.com');
  assert.match(sent[0].subject, /482913/);
  assert.match(sent[0].text, /expires in 10 minutes/);
  assert.match(sent[0].from.address, /noreply@example.com/);
});

test('PHONE codes use a labelled development fallback when credentials are absent', async () => {
  await withSmsEnvironment({ NODE_ENV: 'development' }, async () => {
    const originalLog = console.log;
    const logged = [];
    console.log = (line) => logged.push(line);
    try {
      await delivery.sendVerificationCode({
        method: 'PHONE',
        destination: '0712345678',
        code: '482913',
        expiresInMinutes: 10,
      });
    } finally {
      console.log = originalLog;
    }

    assert.deepEqual(logged, [
      '[DEV SMS] to +254712345678: Your NeuralBiz verification code is 482913. It expires in 10 minutes.',
    ]);
  });
});

test("PHONE delivery in production requires Africa's Talking credentials", async () => {
  await withSmsEnvironment({ NODE_ENV: 'production' }, async () => {
    await assert.rejects(
      delivery.sendVerificationCode({
        method: 'PHONE',
        destination: '+254712345678',
        code: '482913',
      }),
      /AT_USERNAME and AT_API_KEY/,
    );
  });
});

test('SMS_DEV_FALLBACK allows labelled logging in production without credentials', async () => {
  await withSmsEnvironment({
    NODE_ENV: 'production',
    SMS_DEV_FALLBACK: 'true',
  }, async () => {
    const originalLog = console.log;
    const logged = [];
    console.log = (line) => logged.push(line);
    try {
      await delivery.sendVerificationCode({
        method: 'PHONE',
        destination: '+254712345678',
        code: '482913',
      });
    } finally {
      console.log = originalLog;
    }
    assert.match(logged[0], /^\[DEV SMS\] to \+254712345678:/);
  });
});

test("PHONE codes are sent through Africa's Talking when credentials are set", async () => {
  await withSmsEnvironment({
    NODE_ENV: 'production',
    AT_USERNAME: 'sandbox',
    AT_API_KEY: 'test-api-key',
    AT_SENDER_ID: 'NeuralBiz',
  }, async () => {
    const originalFetch = global.fetch;
    let request;
    global.fetch = async (url, options) => {
      request = { url, options };
      return { ok: true, status: 201, text: async () => '' };
    };

    try {
      await delivery.sendVerificationCode({
        method: 'PHONE',
        destination: '0712345678',
        code: '482913',
        expiresInMinutes: 10,
      });
    } finally {
      global.fetch = originalFetch;
    }

    assert.equal(
      request.url,
      'https://api.sandbox.africastalking.com/version1/messaging',
    );
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.apiKey, 'test-api-key');
    assert.equal(request.options.headers.Accept, 'application/json');
    const body = new URLSearchParams(request.options.body);
    assert.equal(body.get('username'), 'sandbox');
    assert.equal(body.get('to'), '+254712345678');
    assert.equal(
      body.get('message'),
      'Your NeuralBiz verification code is 482913. It expires in 10 minutes.',
    );
    assert.equal(body.get('from'), 'NeuralBiz');
  });
});

test('provider errors include the HTTP status and response body', async () => {
  await withSmsEnvironment({
    NODE_ENV: 'production',
    AT_USERNAME: 'neuralbiz',
    AT_API_KEY: 'test-api-key',
  }, async () => {
    const originalFetch = global.fetch;
    global.fetch = async () => ({
      ok: false,
      status: 403,
      text: async () => 'sender rejected',
    });

    try {
      await assert.rejects(
        delivery.sendVerificationCode({
          method: 'PHONE',
          destination: '+254712345678',
          code: '482913',
        }),
        /status 403: sender rejected/,
      );
    } finally {
      global.fetch = originalFetch;
    }
  });
});

test('Kenyan phone numbers are normalized to international format', () => {
  assert.equal(normalizePhone('0712345678'), '+254712345678');
  assert.equal(normalizePhone('0112345678'), '+254112345678');
  assert.equal(normalizePhone('254712345678'), '+254712345678');
  assert.equal(normalizePhone('+254 712 345 678'), '+254712345678');
  assert.throws(() => normalizePhone('07123'), /valid/i);
  assert.throws(() => normalizePhone('call 0712345678'), /valid/i);
});
