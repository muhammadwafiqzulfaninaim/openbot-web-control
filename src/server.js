import { pathToFileURL } from 'node:url';
import { loadDotEnv } from './env.js';
import { assertRunnableConfig, loadConfig } from './config.js';
import { createApp } from './app.js';
import { createOpenBotClient } from './openbot/client.js';

/**
 * Start the OpenBot Web Control server.
 */
export async function startServer(env = process.env) {
  loadDotEnv();
  const config = assertRunnableConfig(loadConfig(env));
  const openbot = createOpenBotClient(config);
  const { server } = createApp({ config, openbot });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });

  const mode = config.demoMode ? 'demo' : 'live';
  const address = server.address();
  const shownHost =
    typeof address === 'object' && address
      ? address.address === '::' || address.address === '0.0.0.0'
        ? 'localhost'
        : address.address
      : config.host;
  const shownPort = typeof address === 'object' && address ? address.port : config.port;
  console.log(`OpenBot Web Control v${config.version} (${mode} mode)`);
  console.log(`  Local URL:  http://${shownHost}:${shownPort}`);
  console.log(`  Listening:  ${config.host}:${shownPort}`);
  if (!config.demoMode) {
    const configured = await openbot.isConfigured();
    if (!configured) {
      console.warn(
        '  Warning: OpenBot automation credentials were not found. ' +
          'The dashboard will start, but OpenBot features return 503 until configured.',
      );
    }
  }

  const shutdown = (signal) => {
    console.log(`\nReceived ${signal}, shutting down...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  return { server, config, openbot };
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectRun) {
  startServer().catch((error) => {
    console.error(`Failed to start: ${error.message}`);
    process.exit(1);
  });
}
