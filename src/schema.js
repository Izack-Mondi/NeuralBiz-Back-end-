const typeDefs = `#graphql
  enum VerificationMethod {
    EMAIL
    PHONE
  }

  enum UserStatus {
    PENDING_VERIFICATION
    PENDING_PASSWORD
    PENDING_PROFILE
    ACTIVE
  }

  type User {
    id: ID!
    fullName: String!
    email: String!
    phoneNumber: String
    country: String
    location: String
    interests: [String!]!
    status: UserStatus!
    emailVerified: Boolean!
    phoneVerified: Boolean!
    avatar: String
  }

  enum PostType { PRODUCT SERVICE SALE_REQUEST }
  enum Sector { AGRICULTURE BUSINESS }
  enum ListingType { PRODUCT SERVICE }
  enum ListingStatus { ACTIVE HIDDEN ARCHIVED }
  enum FeedTab { ALL BUSINESS AGRICULTURE }
  enum PostStatus { ACTIVE CLOSED REMOVED }
  enum MediaKind { IMAGE VIDEO }
  enum MediaStatus { UPLOADED PROCESSING READY FAILED }

  type MediaAsset {
    id: ID!
    kind: MediaKind!
    url: String!
    originalUrl: String!
    thumbnailUrl: String
    hlsUrl: String
    status: MediaStatus!
    durationSeconds: Float
  }

  type PostOwner {
    id: ID!
    fullName: String!
    name: String!
    avatar: String
  }

  type Post {
    id: ID!
    type: PostType!
    title: String!
    description: String
    sector: Sector!
    category: String!
    county: String!
    price: Float
    priceUnit: String
    quantityAvailable: String
    priceNegotiable: Boolean!
    availability: String
    yearsExperience: Int
    isBarterAvailable: Boolean!
    status: PostStatus!
    owner: PostOwner!
    media: [MediaAsset!]!
    createdAt: String!
    updatedAt: String!
  }

  type PostEdge { node: Post!, cursor: String! }
  type PageInfo { hasNextPage: Boolean!, endCursor: String }
  type PostConnection { edges: [PostEdge!]!, pageInfo: PageInfo! }
  input CreatePostInput {
    type: PostType!
    title: String!
    description: String
    sector: Sector!
    category: String!
    county: String!
    price: Float
    priceUnit: String
    quantityAvailable: String
    priceNegotiable: Boolean
    availability: String
    yearsExperience: Int
    isBarterAvailable: Boolean
    mediaAssetIds: [ID!]
  }
  input UpdatePostInput {
    id: ID!
    type: PostType
    title: String
    description: String
    sector: Sector
    category: String
    county: String
    price: Float
    priceUnit: String
    quantityAvailable: String
    priceNegotiable: Boolean
    availability: String
    yearsExperience: Int
    isBarterAvailable: Boolean
    mediaAssetIds: [ID!]
  }

  input CreateServiceOfferingInput {
    title: String!
    category: String!
    vertical: Sector!
    county: String!
    description: String
    skills: [String!]
    yearsExperience: Int
    startingPrice: Float
    priceUnit: String
    demoAssetId: ID
  }

  type OpportunityInsight {
    id: ID!
    key: String!
    vertical: Sector!
    category: String!
    region: String!
    score: Float!
    payload: JSON!
    postId: ID
    createdAt: String!
  }
  type OpportunityInsightsResult {
    insights: [OpportunityInsight!]!
    hasNextPage: Boolean!
    endCursor: String
    status: String!
  }
  scalar JSON

  type Playback {
    hlsUrl: String!
    durationSec: Float
    expiresAt: String
  }

  scalar DateTime

  type ListingOwner { id: ID!, displayName: String! }
  type Listing {
    id: ID!
    type: ListingType!
    sector: Sector!
    category: String!
    title: String!
    description: String!
    price: Float
    priceNegotiable: Boolean!
    priceUnit: String
    quantityAvailable: String
    county: String!
    location: String!
    imageUrls: [String!]!
    videoUrl: String
    status: ListingStatus!
    owner: ListingOwner!
    createdAt: DateTime!
    updatedAt: DateTime!
  }
  type ListingPage { items: [Listing!]!, nextCursor: String, hasMore: Boolean! }
  input ListingFilterInput {
    type: ListingType
    sector: Sector
    category: String
    county: String
    search: String
    minPrice: Float
    maxPrice: Float
  }
  input CreateListingInput {
    type: ListingType!
    sector: Sector!
    category: String!
    title: String!
    description: String!
    price: Float
    priceNegotiable: Boolean = false
    priceUnit: String
    quantityAvailable: String
    county: String!
    location: String!
    imageUrls: [String!] = []
    videoUrl: String
  }
  input UpdateListingInput {
    type: ListingType
    sector: Sector
    category: String
    title: String
    description: String
    price: Float
    priceNegotiable: Boolean
    priceUnit: String
    quantityAvailable: String
    county: String
    location: String
    imageUrls: [String!]
    videoUrl: String
  }

  type AuthPayload {
    accessToken: String
    refreshToken: String
    verificationRequired: Boolean
    message: String
    user: User!
  }

  input RegisterInput {
    fullName: String!
    email: String!
    phoneNumber: String
    verificationMethod: VerificationMethod
  }

  input VerifyRegistrationInput {
    userId: ID!
    code: String!
  }

  input ResendVerificationCodeInput {
    userId: ID
    email: String
    verificationMethod: VerificationMethod
  }

  input CompletePasswordSetupInput {
    userId: ID!
    password: String!
  }

  input CompleteProfileInput {
    userId: ID!
    fullName: String!
    country: String
    location: String
    interests: [String!]
  }

  input LoginInput {
    identifier: String!
    password: String!
  }

  input RefreshSessionInput {
    refreshToken: String!
  }

  input LogoutInput {
    refreshToken: String!
  }

  type Query {
    hello: String
    version: String
    me: User!
    posts(type: PostType, sector: Sector, county: String, category: String, search: String, minPrice: Float, maxPrice: Float, first: Int, after: String): PostConnection!
    homeFeed(tab: FeedTab, first: Int, after: String): PostConnection!
    opportunityInsights(first: Int, after: String): OpportunityInsightsResult!
    playback(postId: ID!): Playback!
    myPosts(type: PostType, first: Int, after: String): PostConnection!
    listings(filter: ListingFilterInput, cursor: String, limit: Int = 20): ListingPage!
    listing(id: ID!): Listing
    myListings(cursor: String, limit: Int = 20): ListingPage!
  }

  type Mutation {
    register(input: RegisterInput!): AuthPayload!
    verifyRegistration(input: VerifyRegistrationInput!): AuthPayload!
    resendVerificationCode(input: ResendVerificationCodeInput!): AuthPayload!
    completePasswordSetup(input: CompletePasswordSetupInput!): AuthPayload!
    completeProfile(input: CompleteProfileInput!): AuthPayload!
    login(input: LoginInput!): AuthPayload!
    refreshSession(input: RefreshSessionInput!): AuthPayload!
    logout(input: LogoutInput!): String!
    createPost(input: CreatePostInput!): Post!
    updatePost(input: UpdatePostInput!): Post!
    createServiceOffering(input: CreateServiceOfferingInput!): ID!
    createListing(input: CreateListingInput!): Listing!
    updateListing(id: ID!, input: UpdateListingInput!): Listing!
    archiveListing(id: ID!): Boolean!
    reportListing(id: ID!, reason: String!): Boolean!
  }
`;

module.exports = { typeDefs };
