const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSchema, parse, validate } = require('graphql');
const { typeDefs } = require('../src/schema');
const { extractFlutterQueries } = require('../scripts/extract-flutter-queries');

test('every Flutter API operation validates against the backend schema', () => {
  const schema = buildSchema(typeDefs);
  const operations = process.env.FLUTTER_API_CLIENT
    ? extractFlutterQueries(
        fs.readFileSync(process.env.FLUTTER_API_CLIENT, 'utf8'),
      )
    : JSON.parse(
        fs.readFileSync(
          path.join(__dirname, 'fixtures', 'flutter-operations.json'),
          'utf8',
        ),
      );
  assert.ok(operations.length > 0, 'No GraphQL operations were extracted');

  const failures = [];
  for (const { source, variables } of operations) {
    const document = parse(source);
    const operation = document.definitions.find(
      (definition) => definition.kind === 'OperationDefinition',
    );
    const operationName = operation?.name?.value ?? '<anonymous>';
    for (const error of validate(schema, document)) {
      failures.push(`${operationName}: ${error.message}`);
    }
    const suppliedVariables = new Set(variables);
    for (const definition of operation?.variableDefinitions ?? []) {
      const name = definition.variable.name.value;
      if (!suppliedVariables.has(name)) {
        failures.push(
          `${operationName}: Flutter does not supply variable $${name}.`,
        );
      }
    }
  }

  assert.deepEqual(failures, []);
});
