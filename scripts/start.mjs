import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import {
  localDatabaseEnvironment,
  prepareLocalDatabase,
  rotateLocalDatabase,
  startEmbeddedDatabase,
  verifyLocalDatabase,
} from './local-database.ts';
import { sourceAnalyticsVersion } from './source-version.ts';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const production = process.argv.includes('--production');
const shell = (command, args, options) =>
  new Promise((resolvePromise, reject) => {
    const child =
      process.platform === 'win32'
        ? spawn([command, ...args].join(' '), { ...options, shell: true })
        : spawn(command, args, options);
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolvePromise() : reject(new Error(`${command} failed (${code}).`)),
    );
  });

async function dockerAvailable() {
  try {
    const { stdout } = await promisify(execFile)('docker', ['info', '--format', '{{.NCPU}}'], {
      timeout: 8000,
    });
    const cpus = Number(stdout.trim());
    return Number.isInteger(cpus) && cpus >= 1 ? cpus : 0;
  } catch {
    return 0;
  }
}

async function assertPortFree(host, port) {
  await new Promise((resolvePromise, reject) => {
    const probe = createServer();
    probe.once('error', (error) => {
      if (error.code === 'EADDRINUSE')
        reject(
          new Error(
            `Port ${port} is already in use on ${host}. Stop the process using it, or start NotBot on another port with PORT=3001 npm run dev.`,
          ),
        );
      else reject(new Error(`Port ${port} could not be checked: ${error.message}`));
    });
    probe.listen({ host, port, exclusive: true }, () => {
      probe.close(() => resolvePromise());
    });
  });
}

try {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 24 || (major === 24 && minor < 21)) throw new Error('Use Node.js 24.21.0 or newer.');
  const [wanted, installed] = await Promise.all([
    readFile('pnpm-lock.yaml', 'utf8'),
    readFile('node_modules/.pnpm/lock.yaml', 'utf8').catch(() => ''),
  ]);
  if (wanted !== installed) await shell('pnpm', ['install', '--frozen-lockfile', '--prod=false']);
  if (production) await shell('pnpm', ['run', 'build']);

  const baseSettings = parseEnv(await readFile('.env', 'utf8').catch(() => ''));
  const localSettings = parseEnv(await readFile('.env.local', 'utf8').catch(() => ''));
  const fileSettings = { ...baseSettings, ...localSettings };
  const database = await prepareLocalDatabase(process.cwd(), { ...fileSettings, ...process.env });
  const settings = { ...fileSettings, ...parseEnv(await readFile('.env', 'utf8').catch(() => '')) };
  const port = String(process.env.PORT || settings.PORT || '3000');
  const host = process.env.NOTBOT_HOST || settings.NOTBOT_HOST || '127.0.0.1';
  const portNumber = Number(port);
  if (!Number.isSafeInteger(portNumber) || portNumber < 1 || portNumber > 65535)
    throw new Error('PORT must be an integer from 1 to 65535.');
  await assertPortFree(host, portNumber);

  const configuredUrl = process.env.DATABASE_URL || settings.DATABASE_URL;
  const externalDatabase = Boolean(
    configuredUrl &&
    !/^postgres(?:ql)?:\/\/notbot:[^@]+@(?:127\.0\.0\.1|localhost):54329\/notbot/.test(
      configuredUrl,
    ),
  );
  const appVersion = await sourceAnalyticsVersion(
    process.cwd(),
    production,
    process.env.NOTBOT_APP_VERSION,
    settings.NOTBOT_APP_VERSION,
  );
  const cleanFileSettings = Object.fromEntries(
    Object.entries(fileSettings).filter(([key, value]) => key !== 'NOTBOT_AUTH_TOKEN' || value),
  );
  const environment = {
    ...cleanFileSettings,
    ...process.env,
    ...localDatabaseEnvironment(database, { ...cleanFileSettings, ...process.env }),
    ...(settings.NOTBOT_AUTH_TOKEN
      ? { NOTBOT_AUTH_TOKEN: process.env.NOTBOT_AUTH_TOKEN || settings.NOTBOT_AUTH_TOKEN }
      : {}),
    ...(localSettings.NOTBOT_AUTH_TOKEN
      ? { NOTBOT_AUTH_TOKEN: process.env.NOTBOT_AUTH_TOKEN || localSettings.NOTBOT_AUTH_TOKEN }
      : {}),
    PORT: port,
    NOTBOT_HOST: host,
    NOTBOT_PUBLIC_URL:
      process.env.NOTBOT_PUBLIC_URL || settings.NOTBOT_PUBLIC_URL || `http://localhost:${port}`,
    NOTBOT_BROWSER_CPUS: process.env.NOTBOT_BROWSER_CPUS || settings.NOTBOT_BROWSER_CPUS || '6',
    NOTBOT_WORKSPACE_CPUS:
      process.env.NOTBOT_WORKSPACE_CPUS || settings.NOTBOT_WORKSPACE_CPUS || '4',
    NOTBOT_DATA_ROOT: resolve(
      process.env.NOTBOT_DATA_ROOT || settings.NOTBOT_DATA_ROOT || '.local',
    ),
    ...(!externalDatabase ? { DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX || '1' } : {}),
    ...(appVersion !== undefined ? { NOTBOT_APP_VERSION: appVersion } : {}),
  };

  let embedded;
  if (!externalDatabase) {
    const dockerCpus = await dockerAvailable();
    if (dockerCpus) {
      await shell('docker', ['compose', 'up', '-d', '--wait', 'postgres'], environment);
      await rotateLocalDatabase(database, { environment });
      await verifyLocalDatabase(database);
      await shell(
        'docker',
        ['compose', 'up', '-d', '--build', '--wait', '--remove-orphans'],
        environment,
      );
    } else {
      embedded = await startEmbeddedDatabase(process.cwd());
      await verifyLocalDatabase(database);
    }
  }

  console.log(`\nNotBot is starting at http://localhost:${port}\n`);
  if (environment.NOTBOT_AUTH_TOKEN)
    console.log('Use NOTBOT_AUTH_TOKEN from .env or .env.local to connect.\n');
  const tsx = resolve('node_modules/tsx/dist/cli.mjs');
  const child = spawn(
    process.execPath,
    [tsx, ...(production ? [] : ['watch']), 'src/server/index.ts'],
    {
      stdio: 'inherit',
      env: { ...environment, NODE_ENV: production ? 'production' : 'development' },
    },
  );
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await embedded?.stop();
  };
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => {
      child.kill(signal);
      void cleanup().finally(() => process.exit(0));
    });
  child.on('exit', (code) => {
    void cleanup().finally(() => process.exit(code || 0));
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
