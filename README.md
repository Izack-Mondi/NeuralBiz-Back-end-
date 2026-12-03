# NeuralBiz Express GraphQL API

This repository contains the Express/Apollo GraphQL backend used by the
NeuralBiz Flutter app.

## Run locally

Requires Node.js 22.5 or newer because the service uses the built-in
`node:sqlite` module.

```powershell
npm ci
$env:JWT_SECRET = 'replace-with-a-long-random-secret'
npm start
```

The server listens on `0.0.0.0` and uses `PORT` (default `3000`).

- GraphQL API: `/graphql`
- Health check: `GET /health` returns HTTP 200 and `{"status":"ok"}` without
  querying the database.
- The SQLite database is initialized at startup. Its parent directory is
  created automatically.

## Environment variables

| Variable | Description |
| --- | --- |
| `JWT_SECRET` | Required in production. Secret used to sign access and refresh tokens. |
| `PUBLIC_BASE_URL` | Public origin used to construct media URLs. Do not set it to `localhost` for deployment. |
| `STORAGE_PROVIDER` | `local` or `cloudinary`; defaults to Cloudinary when all Cloudinary credentials are present, otherwise `local`. Local container storage is not durable. |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name; required with the other Cloudinary credentials when using Cloudinary storage. |
| `CLOUDINARY_API_KEY` | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret. |
| `DATABASE_PATH` | SQLite file path; defaults to `./data/neuralbiz.db`. |
| `PORT` | HTTP port; defaults to `3000`. |
| `NODE_ENV` | Set to `production` for deployment. Production startup requires `JWT_SECRET`. |
| `UPLOAD_DIRECTORY` | Directory for locally stored uploads; defaults to `./data/uploads`. |
| `SMTP_HOST` | SMTP server hostname for verification email. |
| `SMTP_PORT` | SMTP port; defaults to `587` (`465` uses implicit TLS). |
| `SMTP_USER` | SMTP authentication username. |
| `SMTP_PASS` | SMTP authentication password. |
| `MAIL_FROM` | Optional sender address; defaults to `NeuralBiz <SMTP_USER>`. |
| `AT_USERNAME` | Africa's Talking username; set with `AT_API_KEY` to enable SMS delivery. |
| `AT_API_KEY` | Africa's Talking API key; required with `AT_USERNAME` for SMS delivery. |
| `AT_SENDER_ID` | Optional Africa's Talking sender ID. |
| `SMS_DEV_FALLBACK` | Set to `true` to log SMS codes instead of sending when provider credentials are absent. |
| `NEURALBIZ_API_URL` | Optional target GraphQL URL for `scripts/try-signup.js`; defaults to `http://127.0.0.1:3000/graphql`. |
| `SEED_LISTINGS` | Set to `true` to allow `scripts/seed-listings.js` in non-production. |

Email verification requires all of `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` in
production. In development, verification codes are logged when email delivery
is not configured. Phone verification uses Africa's Talking when both
`AT_USERNAME` and `AT_API_KEY` are set; otherwise, SMS codes are logged in
development. In production, configure both credentials or explicitly enable
`SMS_DEV_FALLBACK=true`.

## API contract

See [`docs/api-contract.md`](docs/api-contract.md) for the GraphQL operations
and HTTP contract currently used by Flutter.

Run the backend tests with:

```sh
npm test
```

The checked-in Flutter operation fixture makes the schema contract test
independent of a Flutter checkout. To validate the current Flutter source,
set `FLUTTER_API_CLIENT` to
`flutter_project/lib/data/api_client.dart` before running `npm test`.
