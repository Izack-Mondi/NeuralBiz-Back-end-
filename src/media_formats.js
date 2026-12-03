const path = require('node:path');

const MEDIA_FORMATS = Object.freeze({
  IMAGE: Object.freeze({
    maxBytes: 5 * 1024 * 1024,
    extensions: Object.freeze({
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    }),
  }),
  VIDEO: Object.freeze({
    maxBytes: 100 * 1024 * 1024,
    extensions: Object.freeze({
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
    }),
  }),
});

function mediaFormatFor(kind, filename, declaredMimeType) {
  const format = MEDIA_FORMATS[kind];
  if (!format) return null;
  const extension = path.extname(filename).toLowerCase();
  const mimeType = format.extensions[extension];
  if (!mimeType) return null;
  if (declaredMimeType && declaredMimeType !== mimeType &&
      declaredMimeType !== 'application/octet-stream') {
    return null;
  }
  return { kind, mimeType, maxBytes: format.maxBytes };
}

module.exports = { MEDIA_FORMATS, mediaFormatFor };
