// Sends verification codes.
//
// EMAIL: sent through SMTP using nodemailer.
// PHONE: sent through Africa's Talking when credentials are configured.
//
// In development, when a channel isn't configured, the code is printed to the
// server console instead. In production a missing provider is an error.

const nodemailer = require('nodemailer');
const { normalizePhone } = require('./auth/validation');

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) return null;

  const port = Number(SMTP_PORT) || 587;
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465, // 465 = implicit TLS, 587 = STARTTLS
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transporter;
}

function fromAddress() {
  return process.env.MAIL_FROM || `NeuralBiz <${process.env.SMTP_USER}>`;
}

function buildEmail({ destination, code, expiresInMinutes = 10 }) {
  return {
    from: fromAddress(),
    to: destination,
    subject: `Your NeuralBiz verification code: ${code}`,
    text:
      `Your NeuralBiz verification code is ${code}.\n\n` +
      `It expires in ${expiresInMinutes} minutes. ` +
      `If you didn't try to sign up, you can ignore this email.`,
    html:
      `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto">` +
      `<h2 style="color:#16a34a">NeuralBiz</h2>` +
      `<p>Your verification code is:</p>` +
      `<p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p>` +
      `<p>It expires in ${expiresInMinutes} minutes.</p>` +
      `<p style="color:#666;font-size:12px">If you didn't try to sign up, you can ignore this email.</p>` +
      `</div>`,
  };
}

async function sendSms({ destination, code, expiresInMinutes = 10 }) {
  const phone = normalizePhone(destination);
  const message =
    `Your NeuralBiz verification code is ${code}. ` +
    `It expires in ${expiresInMinutes} minutes.`;
  const { AT_USERNAME, AT_API_KEY, AT_SENDER_ID, SMS_DEV_FALLBACK } = process.env;

  if (AT_USERNAME && AT_API_KEY) {
    const body = new URLSearchParams({
      username: AT_USERNAME,
      to: phone,
      message,
    });
    if (AT_SENDER_ID) body.set('from', AT_SENDER_ID);

    const endpoint =
      AT_USERNAME === 'sandbox'
        ? 'https://api.sandbox.africastalking.com/version1/messaging'
        : 'https://api.africastalking.com/version1/messaging';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        apiKey: AT_API_KEY,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    if (!response.ok) {
      const responseBody = await response.text();
      throw new Error(
        `Africa's Talking SMS request failed with status ${response.status}: ${responseBody}`,
      );
    }
    return;
  }

  if (process.env.NODE_ENV !== 'production' || SMS_DEV_FALLBACK === 'true') {
    console.log(`[DEV SMS] to ${phone}: ${message}`);
    return;
  }

  throw new Error('SMS delivery is not configured. Set AT_USERNAME and AT_API_KEY.');
}

let sender = async (message) => {
  const { method, destination, code } = message;
  const isProduction = process.env.NODE_ENV === 'production';

  if (method === 'EMAIL') {
    const mail = getTransporter();
    if (mail) {
      await mail.sendMail(buildEmail(message));
      return;
    }
    if (isProduction) throw new Error('SMTP is not configured.');
  } else {
    await sendSms(message);
    return;
  }

  console.log(`\n📨 [DEV] ${method} verification code for ${destination}: ${code}\n`);
};

async function sendVerificationCode(message) {
  await sender(message);
}

// Replace the whole delivery function (used by tests, or to plug in an SMS provider).
function setSender(fn) {
  sender = fn;
}

// Replace the SMTP transport (used by tests).
function setTransporter(t) {
  transporter = t;
}

module.exports = {
  sendVerificationCode,
  setSender,
  setTransporter,
  getTransporter,
  buildEmail,
};
