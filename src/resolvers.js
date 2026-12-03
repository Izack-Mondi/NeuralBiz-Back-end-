const { unauthenticated } = require('./errors');
const { GraphQLScalarType, valueFromASTUntyped } = require('graphql');

function requireUser(user) {
  if (!user) throw unauthenticated('Please log in to continue.');
  return user;
}

function createResolvers(market) {
  return {
  JSON: new GraphQLScalarType({
    name: 'JSON',
    serialize: (value) => value,
    parseValue: (value) => value,
    parseLiteral: (ast) => valueFromASTUntyped(ast),
  }),
  DateTime: {
    serialize(value) {
      return new Date(value).toISOString();
    },
  },
  Query: {
    hello: () => 'Hello from NeuralBiz Backend!',
    version: () => '1.1.0',
    me: (_, __, { auth, user }) => {
      if (!user) throw unauthenticated('Please log in to continue.');
      return auth.toApiUser(user);
    },
    posts: (_, args, { market, user }) => {
      requireUser(user);
      return market.posts(args);
    },
    homeFeed: (_, args, { market, user }) => {
      requireUser(user);
      return market.homeFeed({ ...args, sector: args.tab === 'ALL' ? undefined : args.tab });
    },
    opportunityInsights: (_, args, { market, user }) => {
      requireUser(user);
      return market.opportunityInsights(args);
    },
    playback: (_, { postId }, { market, user }) => {
      requireUser(user);
      return market.playback(postId);
    },
    myPosts: (_, args, { market, user }) => {
      requireUser(user);
      return market.myPosts(args, user);
    },
    listings: (_, args, { market, user }) => {
      requireUser(user);
      return market.listings(args);
    },
    listing: (_, { id }, { market, user }) => {
      requireUser(user);
      return market.listing(id);
    },
    myListings: (_, args, { market, user }) => {
      requireUser(user);
      return market.myListings(args, user);
    },
  },

  Mutation: {
    register: (_, { input }, { auth }) => auth.register(input),
    verifyRegistration: (_, { input }, { auth }) => auth.verifyRegistration(input),
    resendVerificationCode: (_, { input }, { auth }) => auth.resendVerificationCode(input),
    completePasswordSetup: (_, { input }, { auth }) => auth.completePasswordSetup(input),
    completeProfile: (_, { input }, { auth, user }) => auth.completeProfile(input, user),
    login: (_, { input }, { auth }) => auth.login(input),
    refreshSession: (_, { input }, { auth }) => auth.refreshSession(input),
    logout: (_, { input }, { auth }) => auth.logout(input),
    createPost: (_, { input }, { market, user }) => market.createPost({ input, user }),
    updatePost: (_, { input }, { market, user }) => market.updatePost({ input, user }),
    createServiceOffering: (_, { input }, { market, user }) =>
      market.createServiceOffering({ input, user }),
    createListing: (_, { input }, { market, user }) => market.createListing({ input, user }),
    updateListing: (_, { id, input }, { market, user }) => market.updateListing({ id, input, user }),
    archiveListing: (_, { id }, { market, user }) => market.archiveListing({ id, user }),
    reportListing: (_, { id, reason }, { market, user }) => market.reportListing({ id, reason, user }),
  },
  User: {
    avatar: () => null,
  },
  Post: {
    owner: (post) => post.owner,
    media: (post) => post.media,
  },
  };
}

module.exports = { createResolvers };
