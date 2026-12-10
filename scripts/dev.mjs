// `shopify app dev` command for the web process (shopify.web.toml).
//
// 1. .env -> process env (values the CLI already set win).
// 2. One session database per Shopify app (session-<client id>.sqlite), migrated.
// 3. Checks MySQL (XAMPP) is up.
// 4. Starts two PHP built-in servers on php/:
//      PHP_PUBLIC_URL (8787): storefront traffic, via the App Proxy (app/routes/cod-proxy.$.jsx)
//      PHP_BASE_URL   (8788): Node -> PHP (db_proxy.php, cod_settings.php, cod_orders.php, ...)
//    Two, because `php -S` serves one request at a time on Windows: cod_checkout.php
//    waits on the Node app, which calls PHP again while it handles the order.
//    Their request logs go to logs/php-public.log and logs/php-internal.log.
// 5. react-router dev.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';

const env = { ...process.env };

if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (env[m[1]] === undefined || env[m[1]] === '') env[m[1]] = value;
  }
}

// This test app never touches BRIX Convert or any live system: its database, PHP
// servers and app relay must all be on this PC, in a database of its own.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|::1|\[::1\])$/i;
const isLocalUrl = (value) => { try { return LOCAL_HOST.test(new URL(value).hostname); } catch { return false; } };
const notLocal = [];
if (!LOCAL_HOST.test(env.MYSQL_HOST || '127.0.0.1')) notLocal.push(`MYSQL_HOST=${env.MYSQL_HOST} (must be this PC)`);
if (!/^brix_cod/i.test(env.MYSQL_DATABASE || 'brix_cod_test')) notLocal.push(`MYSQL_DATABASE=${env.MYSQL_DATABASE} (use this app's own database, named brix_cod...)`);
for (const key of ['PHP_BASE_URL', 'PHP_PUBLIC_URL', 'BRIX_APP_URL']) {
  if (env[key] && !isLocalUrl(env[key])) notLocal.push(`${key}=${env[key]} (must be localhost)`);
}
if (notLocal.length) {
  console.error(`\n[dev] Refusing to start: this test app only uses local services.\n  ${notLocal.join('\n  ')}\n`);
  process.exit(1);
}
// BRIX Convert's OTP wallet (Digifyce, live SMS + payments) stays off here.
env.OTP_WALLET_SHOPS = '';
env.OTP_WALLET_RECHARGE = '';

const apiKey = String(env.SHOPIFY_API_KEY || '').replace(/[^A-Za-z0-9]/g, '');
const configured = env.SESSION_DATABASE_URL || 'file:./session.sqlite';
if (apiKey && /^file:/.test(configured)) {
  const match = configured.match(/^(file:.*?)(\.sqlite|\.db)?$/i);
  env.SESSION_DATABASE_URL = `${match[1]}-${apiKey}${match[2] || '.sqlite'}`;
}

const shell = process.platform === 'win32';
const migrate = spawnSync('npx', ['prisma', 'migrate', 'deploy', '--schema=prisma/session/schema.prisma'], { stdio: 'inherit', env, shell });
if (migrate.status !== 0) process.exit(migrate.status || 1);

function portOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: Number(port) });
    socket.setTimeout(1500);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

const mysqlHost = env.MYSQL_HOST || '127.0.0.1';
const mysqlPort = env.MYSQL_PORT || '3306';
if (!(await portOpen(mysqlHost, mysqlPort))) {
  console.error(`\n[dev] MySQL is not running on ${mysqlHost}:${mysqlPort}. Start MySQL in the XAMPP Control Panel, then run \`npm run dev\` again.\n`);
  process.exit(1);
}

// The PHP relay (cod_checkout.php) calls this Node app directly on its local port.
env.BRIX_APP_URL = env.BRIX_APP_URL || `http://localhost:${env.PORT || 3000}`;
const php = env.PHP_BIN || 'php';
const publicUrl = new URL(env.PHP_PUBLIC_URL || 'http://127.0.0.1:8787');
const internalUrl = new URL(env.PHP_BASE_URL || 'http://127.0.0.1:8788');
env.PHP_PUBLIC_URL = publicUrl.origin;
env.PHP_BASE_URL = internalUrl.origin;

fs.mkdirSync('logs', { recursive: true });
const children = [];
for (const [name, url] of [['public', publicUrl], ['internal', internalUrl]]) {
  if (await portOpen(url.hostname, url.port)) {
    console.error(`\n[dev] Port ${url.port} is already in use (an old PHP server?). Stop it, then run \`npm run dev\` again.\n`);
    process.exit(1);
  }
  const log = fs.openSync(`logs/php-${name}.log`, 'a');
  const child = spawn(php, ['-S', url.host, '-t', 'php'], { env, stdio: ['ignore', log, log] });
  child.on('error', (error) => {
    console.error(`[dev] Could not start PHP (${php}): ${error.message}. Set PHP_BIN in .env to php.exe's full path.`);
    process.exit(1);
  });
  child.on('exit', (code) => { if (code !== null && code !== 0) console.error(`[dev] PHP ${name} server stopped (exit ${code}); see logs/php-${name}.log`); });
  children.push(child);
}
console.log(`[dev] PHP: storefront ${publicUrl.origin}, internal ${internalUrl.origin} (logs/php-*.log). App relay: ${env.BRIX_APP_URL}`);

const dev = spawn('npx', ['react-router', 'dev'], { stdio: 'inherit', env, shell });
children.push(dev);
function stopAll(signal) { for (const child of children) { try { child.kill(signal); } catch { /* already gone */ } } }
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll(signal));
process.on('exit', () => stopAll('SIGTERM'));
dev.on('exit', (code, signal) => { stopAll('SIGTERM'); process.exit(code ?? (signal ? 1 : 0)); });
