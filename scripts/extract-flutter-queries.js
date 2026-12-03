const fs = require('node:fs');
const path = require('node:path');

const apiClientPath =
  process.env.FLUTTER_API_CLIENT ||
  path.join(
    __dirname,
    '..',
    'flutter_project',
    'lib',
    'data',
    'api_client.dart',
  );

function extractFlutterQueries(source = fs.readFileSync(apiClientPath, 'utf8')) {
  const literals = /r?'''([\s\S]*?)'''|r?"""([\s\S]*?)"""/g;
  const operations = [];
  let match;

  while ((match = literals.exec(source)) !== null) {
    const document = match[1] ?? match[2];
    if (!/^\s*(query|mutation|subscription)\b/.test(document)) continue;
    const mapStart = source.indexOf('{', literals.lastIndex);
    const variables = [];
    if (mapStart !== -1) {
      let depth = 0;
      let index = mapStart;
      while (index < source.length) {
        const character = source[index];
        if (character === '{') {
          depth++;
          index++;
          continue;
        }
        if (character === '}') {
          depth--;
          index++;
          if (depth === 0) break;
          continue;
        }
        if (depth === 1 && (character === "'" || character === '"')) {
          const quote = character;
          let key = '';
          index++;
          while (index < source.length && source[index] !== quote) {
            if (source[index] === '\\') index++;
            key += source[index] ?? '';
            index++;
          }
          index++;
          while (/\s/.test(source[index] ?? '')) index++;
          if (/^[A-Za-z_]\w*$/.test(key) && source[index] === ':') {
            variables.push(key);
          }
          continue;
        }
        index++;
      }
    }
    operations.push({
      source: document.trim(),
      offset: match.index,
      variables,
    });
  }

  return operations;
}

if (require.main === module) {
  process.stdout.write(`${JSON.stringify(extractFlutterQueries(), null, 2)}\n`);
}

module.exports = { extractFlutterQueries };
