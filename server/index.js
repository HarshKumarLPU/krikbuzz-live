import './env.js';
import { startServer } from './app.js';

process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

const instance = await startServer();

async function shutdown(signal) {
  console.log(`[krikbuzz] ${signal} received, closing...`);
  await instance.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
