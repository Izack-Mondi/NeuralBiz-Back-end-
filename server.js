const { createApp } = require('./src/app');

function warnForDeploymentConfig() {
  const hasCloudinaryCredentials = [
    process.env.CLOUDINARY_CLOUD_NAME,
    process.env.CLOUDINARY_API_KEY,
    process.env.CLOUDINARY_API_SECRET,
  ].every(Boolean);
  const storageProvider =
    process.env.STORAGE_PROVIDER ||
    (hasCloudinaryCredentials ? 'cloudinary' : 'local');
  if (storageProvider === 'local') {
    console.warn('Warning: STORAGE_PROVIDER=local uses container-local media storage.');
  }
  if (process.env.PUBLIC_BASE_URL?.toLowerCase().includes('localhost')) {
    console.warn('Warning: PUBLIC_BASE_URL contains localhost and is not publicly reachable.');
  }
}

async function main() {
  warnForDeploymentConfig();
  const neuralbiz = await createApp();
  const port = await neuralbiz.listen();

  console.log(`🚀 Server ready at http://localhost:${port}`);
  console.log(`📊 GraphQL endpoint: http://localhost:${port}/graphql`);
  console.log(`❤️  Health check: http://localhost:${port}/health`);
  console.log(`🗄️  Database: ${neuralbiz.config.dbPath}`);

  const shutdown = async () => {
    await neuralbiz.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Error starting server:', err);
  process.exit(1);
});
