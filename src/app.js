const http = require('http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('path');
const Busboy = require('busboy');
const express = require('express');
const cors = require('cors');
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const { ApolloServerPluginDrainHttpServer } = require('@apollo/server/plugin/drainHttpServer');

const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { typeDefs } = require('./schema');
const { createResolvers } = require('./resolvers');
const { createAuthService } = require('./auth/service');
const { createMarketService } = require('./market');
const { formatGraphQLError } = require('./errors');
const { MEDIA_FORMATS, mediaFormatFor } = require('./media_formats');

class MediaUploadError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function receiveMediaUpload(req) {
  return new Promise((resolve, reject) => {
    let parser;
    try {
      parser = Busboy({
        headers: req.headers,
        limits: {
          files: 2,
          fields: 1,
          fileSize: MEDIA_FORMATS.VIDEO.maxBytes,
        },
      });
    } catch {
      reject(new MediaUploadError(400, 'INVALID_MULTIPART', 'Use multipart/form-data.'));
      return;
    }

    let kind;
    const uploads = {};
    const writePromises = [];
    let parseError;
    const fail = (error) => {
      parseError ??= error;
    };

    parser.on('field', (name, value, info) => {
      if (name !== 'kind' || kind !== undefined || info.valueTruncated) {
        fail(new MediaUploadError(400, 'INVALID_UPLOAD', 'A single media kind field is required.'));
        return;
      }
      kind = value.trim().toUpperCase();
    });

    parser.on('file', (name, file, info) => {
      if (!['file', 'thumbnail'].includes(name) || uploads[name]) {
        fail(new MediaUploadError(
          400,
          'INVALID_UPLOAD',
          'Provide one file and at most one video thumbnail.',
        ));
        file.resume();
        return;
      }
      if (name === 'thumbnail' && kind !== 'VIDEO') {
        fail(new MediaUploadError(400, 'INVALID_UPLOAD', 'Thumbnails are only accepted for videos.'));
        file.resume();
        return;
      }

      const filename = path.basename((info.filename || '').replace(/\\/g, '/'));
      const uploadKind = name === 'thumbnail' ? 'IMAGE' : kind;
      const format = mediaFormatFor(uploadKind, filename, info.mimeType);
      if (!format) {
        fail(new MediaUploadError(
          415,
          'UNSUPPORTED_FORMAT',
          'Use jpg, jpeg, png, webp, mp4, or mov with a matching media kind.',
        ));
        file.resume();
        return;
      }

      const filePath = path.join(os.tmpdir(), `neuralbiz-upload-${crypto.randomUUID()}`);
      const output = fs.createWriteStream(filePath, { flags: 'wx' });
      let sizeBytes = 0;
      let tooLarge = false;
      const upload = { kind: uploadKind, filename, mimeType: format.mimeType, filePath };
      uploads[name] = upload;
      const writePromise = new Promise((resolveWrite, rejectWrite) => {
        output.once('error', rejectWrite);
        file.once('error', rejectWrite);
        output.once('finish', () => resolveWrite({ sizeBytes, tooLarge }));
        output.on('drain', () => file.resume());
        file.on('limit', () => {
          tooLarge = true;
          output.end();
        });
        file.on('data', (chunk) => {
          sizeBytes += chunk.length;
          if (tooLarge) return;
          if (sizeBytes > format.maxBytes) {
            tooLarge = true;
            output.end();
            return;
          }
          if (!output.write(chunk)) file.pause();
        });
        file.once('end', () => {
          if (!output.writableEnded) output.end();
        });
      });
      writePromises.push(writePromise.then((written) => {
        upload.sizeBytes = written.sizeBytes;
        upload.tooLarge = written.tooLarge;
      }));
      writePromise.catch(() => {});
    });

    parser.on('filesLimit', () => {
      fail(new MediaUploadError(400, 'INVALID_UPLOAD', 'Only a file and optional thumbnail may be uploaded.'));
    });
    parser.on('fieldsLimit', () => {
      fail(new MediaUploadError(400, 'INVALID_UPLOAD', 'Only the media kind field is allowed.'));
    });
    parser.once('error', fail);
    parser.once('close', async () => {
      try {
        await Promise.all(writePromises);
        if (parseError) throw parseError;
        const upload = uploads.file;
        if (!upload) {
          throw new MediaUploadError(400, 'INVALID_UPLOAD', 'A file and kind are required.');
        }
        if (Object.values(uploads).some((item) => item.tooLarge)) {
          throw new MediaUploadError(413, 'FILE_TOO_LARGE', 'The selected file is too large.');
        }
        upload.thumbnail = uploads.thumbnail;
        resolve(upload);
      } catch (error) {
        for (const upload of Object.values(uploads)) {
          try {
            await fs.promises.unlink(upload.filePath);
          } catch (cleanupError) {
            if (cleanupError.code !== 'ENOENT') console.error('Upload temp cleanup failed:', cleanupError);
          }
        }
        reject(error);
      }
    });
    req.once('error', fail);
    req.pipe(parser);
  });
}

async function removeTempFile(filePath) {
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const db = openDatabase(config.dbPath);
  const auth = createAuthService(db, config);
  const market = createMarketService(db, config);
  const app = express();
  const httpServer = http.createServer(app);
  const server = new ApolloServer({
    typeDefs,
    resolvers: createResolvers(market),
    introspection: !config.isProduction,
    formatError: formatGraphQLError,
    plugins: [ApolloServerPluginDrainHttpServer({ httpServer })],
  });
  await server.start();

  app.use(cors());
  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.use(express.json({ limit: '1mb' }));
  app.use('/graphql', expressMiddleware(server, {
    context: async ({ req }) => {
      const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
      const user = match ? auth.getUserFromAccessToken(match[1]) : null;
      return { auth, user, market };
    },
  }));
  app.use('/media/files', express.static(path.resolve(config.uploadDirectory)));
  app.post('/media/upload', async (req, res) => {
    let upload;
    try {
      const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
      const user = match ? auth.getUserFromAccessToken(match[1]) : null;
      if (!user) return res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Please log in to continue.' });
      upload = await receiveMediaUpload(req);
      const stored = await market.uploadMedia({
        user,
        kind: upload.kind,
        filePath: upload.filePath,
        filename: upload.filename,
        thumbnailPath: upload.thumbnail?.filePath,
        thumbnailFilename: upload.thumbnail?.filename,
      });
      return res.status(201).json({
        assetId: stored.id,
        url: stored.url,
        kind: upload.kind,
        mimeType: upload.mimeType,
        size: upload.sizeBytes,
        ...(stored.thumbnailUrl && upload.kind === 'VIDEO'
          ? { thumbnailUrl: stored.thumbnailUrl }
          : {}),
      });
    } catch (error) {
      const status = error instanceof MediaUploadError ? error.statusCode : 500;
      const code = error instanceof MediaUploadError ? error.code : 'UPLOAD_FAILED';
      const message = error instanceof MediaUploadError
        ? error.message
        : 'The file could not be uploaded.';
      if (status === 500) console.error('Media upload failed:', error);
      return res.status(status).json({ code, message });
    } finally {
      if (upload?.filePath) {
        try {
          await removeTempFile(upload.filePath);
        } catch (error) {
          console.error('Upload temp cleanup failed:', error);
        }
      }
      if (upload?.thumbnail?.filePath) {
        try {
          await removeTempFile(upload.thumbnail.filePath);
        } catch (error) {
          console.error('Upload thumbnail cleanup failed:', error);
        }
      }
    }
  });
  app.get('/api/status', (req, res) => res.json({ status: 'running', version: '1.1.0', timestamp: new Date().toISOString() }));

  return {
    config,
    db,
    async listen(port = config.port) {
      await new Promise((resolve) => httpServer.listen({ port, host: '0.0.0.0' }, resolve));
      return httpServer.address().port;
    },
    async close() {
      await server.stop();
      if (httpServer.listening) await new Promise((resolve) => httpServer.close(resolve));
      db.close();
    },
  };
}

module.exports = { createApp };
