# NeuralBiz API contract

The Flutter GraphQL operations below are extracted from
`flutter_project/lib/data/api_client.dart` by
`scripts/extract-flutter-queries.js` and validated against `src/schema.js` by
`test/flutter-contract.test.js`. The backend exposes `listings`, but the
Flutter Market repository currently uses the richer `posts` connection instead.

| Operation | Flutter sends | Backend supports | Status | Fix |
|---|---|---|---|---|
| `Register` | `input: RegisterInput!`; selects access/refresh tokens, verification state, message, and user profile | `Mutation.register(input: RegisterInput!): AuthPayload!`; same fields | OK | None |
| `VerifyRegistration` | `input: VerifyRegistrationInput!`; selects auth payload and user profile | `Mutation.verifyRegistration(input: VerifyRegistrationInput!): AuthPayload!`; same fields | OK | None |
| `ResendVerificationCode` | `input: ResendVerificationCodeInput!`; selects auth payload and user profile | `Mutation.resendVerificationCode(input: ResendVerificationCodeInput!): AuthPayload!`; same fields | OK | None |
| `CompletePasswordSetup` | `input: CompletePasswordSetupInput!`; selects auth payload and user profile | `Mutation.completePasswordSetup(input: CompletePasswordSetupInput!): AuthPayload!`; same fields | OK | None |
| `CompleteProfile` | `input: CompleteProfileInput!`; selects auth payload and user profile | `Mutation.completeProfile(input: CompleteProfileInput!): AuthPayload!`; same fields | OK | None |
| `Login` | `input: LoginInput!`; selects access/refresh tokens, verification state, message, and user profile | `Mutation.login(input: LoginInput!): AuthPayload!`; same fields | OK | None |
| `RefreshSession` | `input: RefreshSessionInput!`; selects auth payload and user profile | `Mutation.refreshSession(input: RefreshSessionInput!): AuthPayload!`; same fields | OK | None |
| `Logout` | `input: LogoutInput!`; selects returned message | `Mutation.logout(input: LogoutInput!): String!` | OK | None |
| `Me` | No variables; selects `id`, name, email, phone, location, interests, and verification state | `Query.me: User!`; all selected fields exist | OK | None |
| `HomeFeed` | `$tab: FeedTab`, `$first: Int`, `$after: String`; selects post fields, owner, media, cursors, and page info | `Query.homeFeed(tab: FeedTab, first: Int, after: String): PostConnection!`; selection matches | OK | None |
| `Playback` | `$postId: ID!`; selects HLS URL, duration, and expiry | `Query.playback(postId: ID!): Playback!`; selection matches | OK | None |
| `CreateServiceOffering` | `input: CreateServiceOfferingInput!`; selects returned ID | `Mutation.createServiceOffering(input: CreateServiceOfferingInput!): ID!` | OK | None |
| `OpportunityInsights` | `$first: Int`, `$after: String`; selects insight fields, cursor, and status | `Query.opportunityInsights(first: Int, after: String): OpportunityInsightsResult!`; all selected fields exist | OK | None |
| `MarketPosts` | `$type: PostType`, `$sector: Sector`, `$category: String`, `$county: String`, `$search: String`, `$minPrice: Float`, `$maxPrice: Float`, `$first: Int`, `$after: String`; selects post, owner, media, and pagination fields | `Query.posts` accepts the same filter and pagination arguments and returns `PostConnection!` | OK | None |
| `CreateMarketPost` | `input: CreatePostInput!`; selects the created post, owner, and media | `Mutation.createPost(input: CreatePostInput!): Post!`; selection matches | OK | None |
| `UpdateMarketPost` | `input: UpdatePostInput!`; selects the updated post, owner, and media | `Mutation.updatePost(input: UpdatePostInput!): Post!`; selection matches | OK | None |
| `GET /health` | No variables or authorization; expects JSON `{ "status": "ok" }` | `src/app.js` returns HTTP 200 with that JSON | OK | None |
| `POST /media/upload` | Bearer token; multipart `kind` (`IMAGE` or `VIDEO`) and `file`, plus optional `thumbnail` for video; reads `assetId`, `url`, `kind`, `mimeType`, and `size`, with `thumbnailUrl` when present | `src/app.js` streams and authenticates all parts; image and thumbnail cap 5 MiB, video cap 100 MiB | OK | None |

## Contract notes

- Protected feed, market, playback, and posting GraphQL operations require a
  valid bearer token; login and registration operations do not.
- The obsolete Flutter connection operations and legacy `createProduct`,
  `createPost`, and `createService` mutations were not used by any screen and
  targeted fields absent from the backend schema. Those unused calls were
  removed. Active posting uses `createPost(input:)` and
  `createServiceOffering(input:)`.
- `POST /media/upload` streams multipart file chunks to a temporary file. The
  request is not buffered in memory; Busboy and the media-kind policy enforce
  the file limits.
- `listings(filter:, cursor:, limit:)` is also available on the backend, but
  Flutter's current Market API maps listing filters to `posts(...)` and
  converts each `MarketPost` into its `Listing` model.
