require('dotenv').config();

function loadConfig(overrides = {}) {
  const env = process.env;
  const isProduction = env.NODE_ENV === 'production';
  const cloudinaryVariables = {
    CLOUDINARY_CLOUD_NAME: env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: env.CLOUDINARY_API_SECRET,
  };
  const cloudinary = {
    cloudName: cloudinaryVariables.CLOUDINARY_CLOUD_NAME,
    apiKey: cloudinaryVariables.CLOUDINARY_API_KEY,
    apiSecret: cloudinaryVariables.CLOUDINARY_API_SECRET,
  };
  const hasCloudinaryCredentials = Object.values(cloudinary).every(Boolean);
  const storageProvider =
    overrides.storageProvider ??
    env.STORAGE_PROVIDER ??
    (hasCloudinaryCredentials ? 'cloudinary' : 'local');
  if (storageProvider === 'cloudinary' && !hasCloudinaryCredentials) {
    const missing = Object.entries(cloudinaryVariables)
      .filter(([, value]) => !value)
      .map(([name]) => name);
    throw new Error(
      `STORAGE_PROVIDER=cloudinary requires: ${missing.join(', ')}.`,
    );
  }
  const publicBaseUrl =
    overrides.publicBaseUrl ??
    env.PUBLIC_BASE_URL ??
    (isProduction ? null : `http://localhost:${Number(env.PORT) || 3000}`);
  if (isProduction && storageProvider === 'local' && publicBaseUrl) {
    let publicUrl;
    try {
      publicUrl = new URL(publicBaseUrl);
    } catch {
      throw new Error('PUBLIC_BASE_URL must be a valid public URL in production.');
    }
    const hostname = publicUrl.hostname.toLowerCase();
    if (!['http:', 'https:'].includes(publicUrl.protocol)) {
      throw new Error('PUBLIC_BASE_URL must be a valid public URL in production.');
    }
    if (
      hostname !== 'localhost' &&
      !hostname.endsWith('.localhost') &&
      (hostname === '::1' ||
        hostname === '[::1]' ||
        hostname === '0.0.0.0' ||
        /^127\./.test(hostname))
    ) {
      throw new Error(
        'PUBLIC_BASE_URL must be configured to a public URL when using local storage in production.',
      );
    }
  }

  let jwtSecret = overrides.jwtSecret ?? env.JWT_SECRET;
  if (!jwtSecret) {
    if (isProduction) {
      throw new Error('JWT_SECRET must be set when NODE_ENV=production');
    }
    jwtSecret = 'dev-only-insecure-secret-change-me';
    console.warn('⚠️  JWT_SECRET is not set. Using an insecure dev secret.');
  }

  return {
    isProduction,
    port: Number(env.PORT) || 3000,
    dbPath: env.DATABASE_PATH || './data/neuralbiz.db',
    uploadDirectory: env.UPLOAD_DIRECTORY || './data/uploads',
    publicBaseUrl,
    storageProvider,
    cloudinary,
    jwtSecret,
    jwtIssuer: 'neuralbiz',
    accessTokenTtl: '15m',
    refreshTokenTtlDays: 30,
    bcryptRounds: 10,
    codeTtlMinutes: 10,
    codeMaxAttempts: 5,
    resendCooldownSeconds: 60,
    loginMaxFailures: 8,
    loginWindowMinutes: 15,
    ...overrides,
  };
}

module.exports = { loadConfig };
