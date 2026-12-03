const { GraphQLError } = require('graphql');

const make = (code) => (message) =>
  new GraphQLError(message, { extensions: { code } });

const SAFE_GRAPHQL_CODES = new Set([
  'ACCOUNT_INCOMPLETE',
  'BAD_USER_INPUT',
  'CONFLICT',
  'FORBIDDEN',
  'GRAPHQL_PARSE_FAILED',
  'GRAPHQL_VALIDATION_FAILED',
  'TOO_MANY_REQUESTS',
  'UNAUTHENTICATED',
]);

function formatGraphQLError(formattedError, error) {
  const code = error?.extensions?.code ?? formattedError.extensions?.code;
  if (!code || !SAFE_GRAPHQL_CODES.has(code)) {
    return {
      message: 'An unexpected error occurred.',
      extensions: { code: 'INTERNAL' },
    };
  }

  return {
    ...formattedError,
    extensions: { ...formattedError.extensions, code },
  };
}

module.exports = {
  badInput: make('BAD_USER_INPUT'),
  unauthenticated: make('UNAUTHENTICATED'),
  forbidden: make('FORBIDDEN'),
  conflict: make('CONFLICT'),
  tooManyRequests: make('TOO_MANY_REQUESTS'),
  accountIncomplete: make('ACCOUNT_INCOMPLETE'),
  formatGraphQLError,
};
