const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('node:stream/promises');
const { openAsBlob } = require('node:fs');
const { transaction } = require('./db');
const { badInput, forbidden, unauthenticated } = require('./errors');

const PAGE_SIZE = 50;

function requireUser(user) {
  if (!user) throw unauthenticated('Please log in to continue.');
  return user;
}

function encodeCursor(row) {
  return Buffer.from(`${row.created_at}:${row.id}`).toString('base64url');
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  const value = Buffer.from(cursor, 'base64url').toString('utf8');
  const separator = value.indexOf(':');
  if (separator < 1) throw badInput('Invalid pagination cursor.');
  return { createdAt: Number(value.slice(0, separator)), id: value.slice(separator + 1) };
}

function validateListingInput(input, partial = false) {
  const required = ['type', 'sector', 'category', 'title', 'description', 'county', 'location'];
  if (!partial) {
    for (const field of required) if (input[field] === undefined || input[field] === null || input[field] === '') {
      throw badInput(`${field} is required.`);
    }
  }
  if (input.type !== undefined && !['PRODUCT', 'SERVICE'].includes(input.type)) throw badInput('Invalid listing type.');
  if (input.sector !== undefined && !['AGRICULTURE', 'BUSINESS'].includes(input.sector)) throw badInput('Invalid listing sector.');
  for (const field of ['category', 'county', 'location']) {
    if (input[field] !== undefined && (typeof input[field] !== 'string' || input[field].length > 120)) throw badInput(`${field} is too long.`);
  }
  if (input.title !== undefined && (typeof input.title !== 'string' || input.title.length < 1 || input.title.length > 160)) throw badInput('title must be 1-160 characters.');
  if (input.description !== undefined && (typeof input.description !== 'string' || input.description.length < 1 || input.description.length > 5000)) throw badInput('description must be 1-5000 characters.');
  if (input.price !== undefined && input.price !== null && (typeof input.price !== 'number' || input.price < 0)) throw badInput('price must be non-negative.');
  if (input.imageUrls !== undefined) {
    if (!Array.isArray(input.imageUrls) || input.imageUrls.length > 8) throw badInput('imageUrls cannot contain more than 8 URLs.');
    for (const value of input.imageUrls) {
      try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
      } catch {
        throw badInput('imageUrls must contain valid URLs.');
      }
    }
  }
  if (input.videoUrl !== undefined && input.videoUrl !== null) {
    try {
      const url = new URL(input.videoUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    } catch {
      throw badInput('videoUrl must be a valid URL.');
    }
  }
}

function validatePostInput(input, partial = false) {
  const required = ['type', 'title', 'sector', 'category', 'county'];
  if (!partial) {
    for (const field of required) {
      if (input[field] === undefined || input[field] === null || input[field] === '') {
        throw badInput(`${field} is required.`);
      }
    }
  }
  if (input.type !== undefined && !['PRODUCT', 'SERVICE', 'SALE_REQUEST'].includes(input.type)) {
    throw badInput('Invalid post type.');
  }
  if (input.sector !== undefined && !['AGRICULTURE', 'BUSINESS'].includes(input.sector)) {
    throw badInput('Invalid post sector.');
  }
  const stringLimits = {
    title: 160,
    description: 5000,
    category: 120,
    county: 120,
    priceUnit: 120,
    quantityAvailable: 120,
    availability: 120,
  };
  for (const [field, maxLength] of Object.entries(stringLimits)) {
    if (input[field] !== undefined && input[field] !== null &&
        (typeof input[field] !== 'string' || input[field].length > maxLength)) {
      throw badInput(`${field} is invalid.`);
    }
  }
  if (input.title !== undefined && input.title !== null && input.title.trim().length === 0) {
    throw badInput('title is required.');
  }
  if (input.price !== undefined && input.price !== null &&
      (typeof input.price !== 'number' || input.price < 0)) {
    throw badInput('price must be non-negative.');
  }
  if (input.yearsExperience !== undefined && input.yearsExperience !== null &&
      (!Number.isInteger(input.yearsExperience) || input.yearsExperience < 0)) {
    throw badInput('yearsExperience must be a non-negative integer.');
  }
  if (input.mediaAssetIds !== undefined && !Array.isArray(input.mediaAssetIds)) {
    throw badInput('mediaAssetIds must be a list.');
  }
}

function listingCursor(row) {
  return Buffer.from(`${row.created_at}:${row.id}`).toString('base64url');
}

function decodeListingCursor(cursor) {
  if (!cursor) return null;
  const value = Buffer.from(cursor, 'base64url').toString('utf8');
  const separator = value.indexOf(':');
  if (separator < 1) throw badInput('Invalid pagination cursor.');
  const createdAt = Number(value.slice(0, separator));
  if (!Number.isFinite(createdAt)) throw badInput('Invalid pagination cursor.');
  return { createdAt, id: value.slice(separator + 1) };
}

function createStorage(config) {
  const root = path.resolve(config.uploadDirectory || './data/uploads');
  if (config.storageProvider === 'local') {
    fs.mkdirSync(root, { recursive: true });
  }
  return {
    async save(source, name) {
      if (config.storageProvider === 'cloudinary') {
        const { cloudName: cloud, apiKey: key, apiSecret: secret } =
          config.cloudinary ?? {};
        if (!cloud || !key || !secret) throw new Error('Cloudinary storage is not configured.');
        const timestamp = Math.floor(Date.now() / 1000);
        const signature = crypto.createHash('sha1')
          .update(`timestamp=${timestamp}${secret}`)
          .digest('hex');
        const form = new FormData();
        const fileBlob = Buffer.isBuffer(source)
          ? new Blob([source])
          : await openAsBlob(source);
        form.append('file', fileBlob, name);
        form.append('api_key', key);
        form.append('timestamp', String(timestamp));
        form.append('signature', signature);
        const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/auto/upload`, { method: 'POST', body: form });
        if (!response.ok) throw new Error(`Cloudinary upload failed (${response.status}).`);
        const result = await response.json();
        return result.secure_url;
      }
      if (config.storageProvider !== 'local') {
        throw new Error(`Storage provider ${config.storageProvider} is not configured.`);
      }
      const fileName = `${crypto.randomUUID()}-${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const filePath = path.join(root, fileName);
      if (Buffer.isBuffer(source)) {
        fs.writeFileSync(filePath, source, { flag: 'wx' });
      } else {
        await pipeline(
          fs.createReadStream(source),
          fs.createWriteStream(filePath, { flags: 'wx' }),
        );
      }
      return `${config.publicBaseUrl.replace(/\/$/, '')}/media/files/${fileName}`;
    },
  };
}

function toMedia(row) {
  return {
    id: row.id,
    kind: row.kind,
    url: row.original_url,
    originalUrl: row.original_url,
    thumbnailUrl: row.thumbnail_url,
    hlsUrl: row.hls_url,
    status: row.status,
    durationSeconds: row.duration_seconds,
  };
}

function toPost(row, media) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    sector: row.sector,
    category: row.category,
    county: row.county,
    price: row.price,
    priceUnit: row.price_unit,
    quantityAvailable: row.quantity_available,
    priceNegotiable: Boolean(row.price_negotiable),
    availability: row.availability,
    yearsExperience: row.years_experience,
    isBarterAvailable: Boolean(row.is_barter_available),
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    owner: {
      id: row.owner_id,
      fullName: row.owner_name,
      name: row.owner_name,
      avatar: row.owner_avatar,
    },
    media,
  };
}

function createMarketService(db, config) {
  const storage = createStorage(config);
  const findMedia = db.prepare('SELECT * FROM media_assets WHERE id = ?');

  function toListing(row) {
    return {
      id: row.id,
      type: row.type,
      sector: row.sector,
      category: row.category,
      title: row.title,
      description: row.description,
      price: row.price,
      priceNegotiable: Boolean(row.price_negotiable),
      priceUnit: row.price_unit,
      quantityAvailable: row.quantity_available,
      county: row.county,
      location: row.location,
      imageUrls: JSON.parse(row.image_urls),
      videoUrl: row.video_url,
      status: row.status,
      owner: { id: row.owner_id, displayName: row.owner_name },
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  function listListings({ filter = {}, cursor, limit = 20, ownerId, includeInactive = false } = {}) {
    const parsedLimit = Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > PAGE_SIZE) throw badInput('limit must be between 1 and 50.');
    const decoded = decodeListingCursor(cursor);
    const clauses = [];
    const args = [];
    if (!includeInactive) clauses.push("l.status = 'ACTIVE'");
    if (ownerId) { clauses.push('l.owner_id = ?'); args.push(ownerId); }
    for (const [field, column] of [['type', 'l.type'], ['sector', 'l.sector'], ['category', 'l.category'], ['county', 'l.county']]) {
      if (filter[field]) { clauses.push(`${column} = ?`); args.push(filter[field]); }
    }
    if (filter.search) {
      const search = `%${String(filter.search).toLowerCase()}%`;
      clauses.push('(LOWER(l.title) LIKE ? OR LOWER(l.description) LIKE ? OR LOWER(l.category) LIKE ?)');
      args.push(search, search, search);
    }
    if (filter.minPrice !== undefined && filter.minPrice !== null) { clauses.push('l.price >= ?'); args.push(filter.minPrice); }
    if (filter.maxPrice !== undefined && filter.maxPrice !== null) { clauses.push('l.price <= ?'); args.push(filter.maxPrice); }
    if (decoded) {
      clauses.push('(l.created_at < ? OR (l.created_at = ? AND l.id < ?))');
      args.push(decoded.createdAt, decoded.createdAt, decoded.id);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT l.*, u.full_name AS owner_name
      FROM listings l JOIN users u ON u.id = l.owner_id
      ${where}
      ORDER BY l.created_at DESC, l.id DESC LIMIT ?
    `).all(...args, parsedLimit + 1);
    const items = rows.slice(0, parsedLimit).map(toListing);
    return {
      items,
      nextCursor: rows.length > parsedLimit ? listingCursor(rows[parsedLimit - 1]) : null,
      hasMore: rows.length > parsedLimit,
    };
  }

  function listPosts({
    type,
    sector,
    county,
    category,
    search,
    minPrice,
    maxPrice,
    first = 20,
    after,
    serviceOnly = false,
    ownerId,
  }) {
    if (minPrice != null && minPrice < 0) throw badInput('minPrice must be non-negative.');
    if (maxPrice != null && maxPrice < 0) throw badInput('maxPrice must be non-negative.');
    if (minPrice != null && maxPrice != null && minPrice > maxPrice) {
      throw badInput('minPrice cannot be greater than maxPrice.');
    }
    const limit = Math.min(Math.max(Number(first) || 20, 1), PAGE_SIZE);
    const cursor = decodeCursor(after);
    const clauses = ["p.status = 'ACTIVE'"];
    const args = [];
    if (minPrice !== undefined && minPrice !== null) {
      clauses.push('p.price >= ?');
      args.push(minPrice);
    }
    if (maxPrice !== undefined && maxPrice !== null) {
      clauses.push('p.price <= ?');
      args.push(maxPrice);
    }
    if (type) { clauses.push('p.type = ?'); args.push(type); }
    if (serviceOnly) {
      clauses.push("p.type = 'SERVICE'");
      clauses.push("EXISTS (SELECT 1 FROM post_media pm JOIN media_assets ma ON ma.id = pm.media_asset_id WHERE pm.post_id = p.id AND ma.kind = 'VIDEO' AND ma.status = 'READY')");
    }
    if (ownerId) { clauses.push('p.owner_id = ?'); args.push(ownerId); }
    if (sector) { clauses.push('p.sector = ?'); args.push(sector); }
    if (county) { clauses.push('p.county = ?'); args.push(county); }
    if (category) { clauses.push('p.category = ?'); args.push(category); }
    if (search) { clauses.push('(p.title LIKE ? OR p.description LIKE ? OR p.category LIKE ?)'); args.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (cursor) {
      clauses.push('(p.created_at < ? OR (p.created_at = ? AND p.id < ?))');
      args.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const rows = db.prepare(`
      SELECT p.*, u.full_name AS owner_name, u.location AS owner_avatar
      FROM market_posts p JOIN users u ON u.id = p.owner_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY p.created_at DESC, p.id DESC LIMIT ?
    `).all(...args, limit + 1);
    const hasNextPage = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const mediaQuery = db.prepare(`
      SELECT m.* FROM media_assets m JOIN post_media pm ON pm.media_asset_id = m.id
      WHERE pm.post_id = ? ORDER BY pm.display_order ASC
    `);
    const edges = pageRows.map((row) => ({ node: toPost(row, mediaQuery.all(row.id).map(toMedia)), cursor: encodeCursor(row) }));
    return { edges, pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor || null } };
  }

  function postById(id) {
    const row = db.prepare(`
      SELECT p.*, u.full_name AS owner_name, u.location AS owner_avatar
      FROM market_posts p JOIN users u ON u.id = p.owner_id
      WHERE p.id = ?
    `).get(id);
    if (!row) return null;
    const media = db.prepare(`
      SELECT m.* FROM media_assets m JOIN post_media pm ON pm.media_asset_id = m.id
      WHERE pm.post_id = ? ORDER BY pm.display_order ASC
    `).all(id).map(toMedia);
    return toPost(row, media);
  }

  function validatePostMedia(type, mediaIds, ownerId) {
    const media = mediaIds.map((id) => findMedia.get(id));
    if (media.some((item) => !item || item.owner_id !== ownerId)) {
      throw forbidden('You do not own one of the selected media files.');
    }
    if (type === 'PRODUCT' && (media.length < 1 || media.some((item) => item.kind !== 'IMAGE'))) {
      throw badInput('PRODUCT_REQUIRES_IMAGE');
    }
    if (type === 'SERVICE') {
      const videos = media.filter((item) => item?.kind === 'VIDEO');
      if (videos.length > 1 || media.some((item) => !item)) {
        throw badInput('SERVICE_ACCEPTS_AT_MOST_ONE_VIDEO');
      }
    }
    if (type === 'SALE_REQUEST' && media.length) {
      throw badInput('SALE_REQUEST_CANNOT_HAVE_MEDIA');
    }
    return media;
  }

  return {
    storage,
    async uploadMedia({
      user,
      kind,
      filePath,
      buffer,
      filename,
      thumbnailPath,
      thumbnailFilename,
    }) {
      requireUser(user);
      if (!['IMAGE', 'VIDEO'].includes(kind)) throw badInput('UNSUPPORTED_FORMAT');
      const id = crypto.randomUUID();
      const now = Date.now();
      const url = await storage.save(filePath ?? buffer, filename);
      const thumbnailUrl = kind === 'IMAGE'
        ? url
        : thumbnailPath
        ? await storage.save(thumbnailPath, thumbnailFilename)
        : null;
      db.prepare(`INSERT INTO media_assets (id, owner_id, kind, original_url, thumbnail_url, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'READY', ?)`).run(id, user.id, kind, url, thumbnailUrl, now);
      return { id, url, thumbnailUrl, status: 'READY' };
    },
    createPost({ user, input }) {
      requireUser(user);
      validatePostInput(input);
      const type = input.type;
      const mediaIds = input.mediaAssetIds || [];
      validatePostMedia(type, mediaIds, user.id);
      const id = crypto.randomUUID();
      const now = Date.now();
      transaction(db, () => {
        db.prepare(`INSERT INTO market_posts
          (id, type, title, description, sector, category, county, price, price_unit,
           quantity_available, price_negotiable, availability, years_experience,
           is_barter_available, owner_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          id, type, input.title, input.description || null, input.sector, input.category, input.county,
          input.price ?? null, input.priceUnit ?? null, input.quantityAvailable ?? null,
          input.priceNegotiable ? 1 : 0, input.availability ?? null,
          input.yearsExperience ?? null, input.isBarterAvailable ? 1 : 0, user.id, now, now);
        const insert = db.prepare('INSERT INTO post_media (post_id, media_asset_id, display_order) VALUES (?, ?, ?)');
        mediaIds.forEach((mediaId, index) => insert.run(id, mediaId, index));
      });
      return postById(id);
    },
    updatePost({ user, input }) {
      requireUser(user);
      const existing = db.prepare('SELECT * FROM market_posts WHERE id = ?').get(input.id);
      if (!existing) throw badInput('Post not found.');
      if (existing.owner_id !== user.id) throw forbidden('You do not own this post.');
      validatePostInput(input, true);

      const values = {
        type: input.type ?? existing.type,
        title: input.title ?? existing.title,
        description: input.description === undefined ? existing.description : input.description,
        sector: input.sector ?? existing.sector,
        category: input.category ?? existing.category,
        county: input.county ?? existing.county,
        price: input.price === undefined ? existing.price : input.price,
        price_unit: input.priceUnit === undefined ? existing.price_unit : input.priceUnit,
        quantity_available: input.quantityAvailable === undefined
          ? existing.quantity_available
          : input.quantityAvailable,
        price_negotiable: input.priceNegotiable === undefined
          ? existing.price_negotiable
          : Number(input.priceNegotiable),
        availability: input.availability === undefined ? existing.availability : input.availability,
        years_experience: input.yearsExperience === undefined
          ? existing.years_experience
          : input.yearsExperience,
        is_barter_available: input.isBarterAvailable === undefined
          ? existing.is_barter_available
          : Number(input.isBarterAvailable),
      };
      if (!['PRODUCT', 'SERVICE', 'SALE_REQUEST'].includes(values.type)) {
        throw badInput('Invalid post type.');
      }

      const replacesMedia = input.mediaAssetIds !== undefined;
      if (replacesMedia && !Array.isArray(input.mediaAssetIds)) {
        throw badInput('mediaAssetIds must be a list.');
      }
      const mediaIds = replacesMedia
        ? input.mediaAssetIds
        : db.prepare('SELECT media_asset_id FROM post_media WHERE post_id = ? ORDER BY display_order')
            .all(input.id)
            .map((row) => row.media_asset_id);
      validatePostMedia(values.type, mediaIds, user.id);

      transaction(db, () => {
        db.prepare(`UPDATE market_posts SET
          type = ?, title = ?, description = ?, sector = ?, category = ?, county = ?,
          price = ?, price_unit = ?, quantity_available = ?, price_negotiable = ?,
          availability = ?, years_experience = ?, is_barter_available = ?, updated_at = ?
          WHERE id = ?`).run(
          values.type, values.title, values.description, values.sector, values.category,
          values.county, values.price, values.price_unit, values.quantity_available,
          values.price_negotiable, values.availability, values.years_experience,
          values.is_barter_available, Date.now(), input.id,
        );
        if (replacesMedia) {
          db.prepare('DELETE FROM post_media WHERE post_id = ?').run(input.id);
          const insert = db.prepare(
            'INSERT INTO post_media (post_id, media_asset_id, display_order) VALUES (?, ?, ?)',
          );
          mediaIds.forEach((mediaId, index) => insert.run(input.id, mediaId, index));
        }
      });
      return postById(input.id);
    },
    createServiceOffering({ user, input }) {
      requireUser(user);
      if (!input.title.trim() || !input.category.trim() || !input.county.trim()) {
        throw badInput('title, category, and county are required.');
      }
      if ([input.title, input.category, input.county].some((value) => value.length > 500)) {
        throw badInput('Service offering fields are too long.');
      }
      if (!Array.isArray(input.skills ?? [])) throw badInput('skills must be a list.');
      if (input.yearsExperience != null && input.yearsExperience < 0) {
        throw badInput('yearsExperience must be non-negative.');
      }
      if (input.startingPrice != null && input.startingPrice < 0) {
        throw badInput('startingPrice must be non-negative.');
      }

      let demo = null;
      if (input.demoAssetId) {
        demo = findMedia.get(input.demoAssetId);
        if (!demo || demo.owner_id !== user.id) {
          throw forbidden('You do not own the selected demo media.');
        }
        if (demo.kind !== 'VIDEO') throw badInput('The service demo must be a video.');
      }

      const id = crypto.randomUUID();
      const now = Date.now();
      db.prepare(`INSERT INTO services
        (id, provider_id, name, description, category, location, price, media_url,
         thumbnail_url, media_type, created_at, vertical, skills, years_experience,
         price_unit, demo_asset_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, user.id, input.title, input.description ?? null, input.category,
        input.county, input.startingPrice == null ? null : String(input.startingPrice),
        demo?.original_url ?? null, demo?.thumbnail_url ?? null, demo ? 'VIDEO' : 'IMAGE',
        now, input.vertical, JSON.stringify(input.skills ?? []),
        input.yearsExperience ?? null, input.priceUnit ?? null, demo?.id ?? null,
      );
      return id;
    },
    opportunityInsights({ first = 20, after } = {}) {
      const posts = listPosts({ first, after });
      const insights = posts.edges.map(({ node }) => ({
        id: node.id,
        key: `market-post:${node.id}`,
        vertical: node.sector,
        category: node.category,
        region: node.county,
        score: Math.max(
          0,
          1 - (Date.now() - Date.parse(node.createdAt)) / (30 * 24 * 60 * 60 * 1000),
        ),
        payload: {
          title: node.title,
          description: node.description,
          type: node.type,
          price: node.price,
        },
        postId: node.id,
        createdAt: node.createdAt,
      }));
      return {
        insights,
        hasNextPage: posts.pageInfo.hasNextPage,
        endCursor: posts.pageInfo.endCursor,
        status: insights.length ? 'READY' : 'EMPTY',
      };
    },
    playback(postId) {
      const video = db.prepare(`
        SELECT m.original_url, m.duration_seconds
        FROM post_media pm JOIN media_assets m ON m.id = pm.media_asset_id
        WHERE pm.post_id = ? AND m.kind = 'VIDEO'
        ORDER BY pm.display_order LIMIT 1
      `).get(postId);
      if (!video) throw badInput('No video is available for this post.');
      return {
        hlsUrl: video.original_url,
        durationSec: video.duration_seconds,
        expiresAt: null,
      };
    },
    posts(args) { return listPosts(args); },
    homeFeed(args) { return listPosts(args); },
    myPosts(args, user) { return listPosts({ ...args, ownerId: user.id }); },
    listings(args) { return listListings(args); },
    listing(id) {
      const row = db.prepare(`
        SELECT l.*, u.full_name AS owner_name FROM listings l
        JOIN users u ON u.id = l.owner_id
        WHERE l.id = ? AND l.status = 'ACTIVE'
      `).get(id);
      return row ? toListing(row) : null;
    },
    myListings(args, user) {
      return listListings({ ...args, filter: {}, ownerId: user.id, includeInactive: true });
    },
    createListing({ input, user }) {
      requireUser(user);
      validateListingInput(input);
      const id = crypto.randomUUID();
      const now = Date.now();
      transaction(db, () => {
        db.prepare(`
          INSERT INTO listings
            (id, type, sector, category, title, description, price, price_negotiable, price_unit,
             quantity_available, county, location, image_urls, video_url, owner_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id, input.type, input.sector, input.category, input.title, input.description,
          input.price ?? null, input.priceNegotiable ? 1 : 0, input.priceUnit ?? null,
          input.quantityAvailable ?? null, input.county, input.location,
          JSON.stringify(input.imageUrls || []), input.videoUrl ?? null, user.id, now, now,
        );
        db.prepare(`
          INSERT INTO analytics_events (id, event_name, entity_id, user_id, payload, created_at)
          VALUES (?, 'listing_created', ?, ?, '{}', ?)
        `).run(crypto.randomUUID(), id, user.id, now);
      });
      return listListings({ filter: { }, ownerId: user.id, includeInactive: true, limit: 1 }).items[0];
    },
    updateListing({ id, input, user }) {
      requireUser(user);
      validateListingInput(input, true);
      const existing = db.prepare('SELECT * FROM listings WHERE id = ?').get(id);
      if (!existing) return null;
      if (existing.owner_id !== user.id) throw forbidden('You do not own this listing.');
      const values = {
        type: input.type ?? existing.type,
        sector: input.sector ?? existing.sector,
        category: input.category ?? existing.category,
        title: input.title ?? existing.title,
        description: input.description ?? existing.description,
        price: Object.prototype.hasOwnProperty.call(input, 'price') ? input.price : existing.price,
        price_negotiable: input.priceNegotiable === undefined ? existing.price_negotiable : (input.priceNegotiable ? 1 : 0),
        price_unit: input.priceUnit === undefined ? existing.price_unit : input.priceUnit,
        quantity_available: input.quantityAvailable === undefined ? existing.quantity_available : input.quantityAvailable,
        county: input.county ?? existing.county,
        location: input.location ?? existing.location,
        image_urls: input.imageUrls === undefined ? existing.image_urls : JSON.stringify(input.imageUrls),
        video_url: input.videoUrl === undefined ? existing.video_url : input.videoUrl,
      };
      db.prepare(`
        UPDATE listings SET type = ?, sector = ?, category = ?, title = ?, description = ?, price = ?,
          price_negotiable = ?, price_unit = ?, quantity_available = ?, county = ?, location = ?,
          image_urls = ?, video_url = ?, updated_at = ? WHERE id = ?
      `).run(
        values.type, values.sector, values.category, values.title, values.description, values.price,
        values.price_negotiable, values.price_unit, values.quantity_available, values.county, values.location,
        values.image_urls, values.video_url, Date.now(), id,
      );
      return this.listingForOwner(id, user.id);
    },
    listingForOwner(id, ownerId) {
      const row = db.prepare(`
        SELECT l.*, u.full_name AS owner_name FROM listings l JOIN users u ON u.id = l.owner_id
        WHERE l.id = ? AND l.owner_id = ?
      `).get(id, ownerId);
      return row ? toListing(row) : null;
    },
    archiveListing({ id, user }) {
      requireUser(user);
      const existing = db.prepare('SELECT owner_id FROM listings WHERE id = ?').get(id);
      if (!existing) return false;
      if (existing.owner_id !== user.id) throw forbidden('You do not own this listing.');
      db.prepare("UPDATE listings SET status = 'ARCHIVED', updated_at = ? WHERE id = ?").run(Date.now(), id);
      return true;
    },
    reportListing({ id, reason, user }) {
      requireUser(user);
      if (typeof reason !== 'string' || reason.trim().length < 1 || reason.length > 1000) throw badInput('reason must be 1-1000 characters.');
      const existing = db.prepare('SELECT id FROM listings WHERE id = ?').get(id);
      if (!existing) return false;
      transaction(db, () => {
        db.prepare('INSERT INTO reports (id, listing_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(crypto.randomUUID(), id, user.id, reason.trim(), Date.now());
        db.prepare('UPDATE listings SET report_count = report_count + 1 WHERE id = ?').run(id);
      });
      return true;
    },
  };
}

module.exports = { createMarketService };
