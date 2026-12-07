import { spawn, execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const action = process.argv[2];
const origin = 'http://127.0.0.1:43191';
// IRB_TUNNEL=1 opens a Cloudflare quick tunnel so phones can open signing links; creator sign-in stays local-only.
const useTunnel = process.env.IRB_TUNNEL === '1';
const tunnelMetrics = 'http://127.0.0.1:43192';
// School-server settings: researcher password hash, cookie secret and tunnel choice. Never hand this file over.
const serverEnv = '.env.irb-server';
const BACKUPS_KEPT = 14;
let prompt, muted = false, inputClosed = false; const lines = [], waiting = []; // shared readline state for ask()

try {
  if (Number(process.versions.node.split('.')[0]) !== 24) {
    throw new Error('請先安裝 Node.js 24 LTS，再重新開啟此檔案。目前版本：' + process.version);
  }
  if (action === 'check') {
    console.log('Node.js 版本符合需求。');
  } else if (action === 'init' || action === 'start') {
    requirePackages();
    if (action === 'init' || !existsSync('public/pdfjs/pdf.worker.min.mjs')) {
      await run(['scripts/prepare-assets.mjs']);
    }
    await migrate();
    if (action === 'init') {
      console.log('\n安裝完成。接著執行「啟動.cmd」。');
    } else {
      await ensurePortFree();
      console.log('\n啟動後會開啟瀏覽器。請保留這個視窗，按 Ctrl+C 可停止。');
      console.log('網址：' + origin + '/signin-with-chatgpt?return_to=/\n');
      let tunnel;
      if (useTunnel) {
        ({ tunnel, url: process.env.IRB_SHARE_ORIGIN } = await startTunnel());
        console.log('手機連線模式：QR Code 會使用 ' + process.env.IRB_SHARE_ORIGIN + '\n');
      }
      const child = spawn(process.execPath, [
        '--import', './scripts/sites-env.mjs', './scripts/run-framework.mjs',
        'dev', '--port', '43191', '--hostname', '127.0.0.1',
      ], { cwd: root, stdio: 'inherit', windowsHide: true });
      process.exitCode = await supervise(child, tunnel, origin, () => {
        // The dev server compiles the signing route on first request (~10 s); do it now, not for the first participant.
        fetch(origin + '/sign/warmup', { signal: AbortSignal.timeout(60000) }).catch(() => {});
        if (process.env.IRB_NO_BROWSER !== '1' && process.platform === 'win32') {
          execFile('cmd.exe', ['/d', '/s', '/c', 'start "" "' + origin + '/signin-with-chatgpt?return_to=/"'],
            { windowsHide: true }, () => {});
        }
      });
    }
  } else if (action === 'setup-server') {
    requirePackages();
    await run(['scripts/prepare-assets.mjs']);
    await migrate();
    console.log('\n建置正式版本，約需 1 分鐘…');
    await run(['--import', './scripts/sites-env.mjs', './scripts/run-framework.mjs', 'build']);
    await configureServer();
    console.log('\n設定完成。接著執行「伺服器啟動.cmd」。');
  } else if (action === 'serve') {
    requirePackages();
    if (!existsSync(serverEnv)) throw new Error('尚未設定研究者密碼，請先執行「伺服器設定.cmd」。');
    if (!existsSync('dist/server/wrangler.json')) throw new Error('尚未建置正式版本，請先執行「伺服器設定.cmd」。');
    await migrate();
    backup();
    setInterval(backup, 24 * 3_600_000).unref();
    await ensurePortFree();
    let tunnel, publicUrl = null;
    if (readServerEnv().IRB_TUNNEL === 'quick') {
      ({ tunnel, url: publicUrl } = await startTunnel());
      // When started hidden at boot, this file is where researchers find today's address.
      writeFileSync('public-url.txt', publicUrl + '\r\n');
    }
    console.log('\n正式伺服器啟動中。請保留這個視窗，按 Ctrl+C 可停止。');
    console.log(publicUrl
      ? '對外網址（研究者登入、受試者簽名都用這個）：' + publicUrl
      : '本機網址：' + origin + '（對外網址請使用學校提供的網域或你的固定通道）');
    console.log('注意：臨時通道每次啟動網址都會改變，之前發出的 QR Code 會失效。\n');
    // Production build served by workerd; data stays in .wrangler/state, shared with the dev launcher.
    const child = spawn(process.execPath, [
      '--import', './scripts/sites-env.mjs', './node_modules/wrangler/bin/wrangler.js', 'dev',
      '--config', 'dist/server/wrangler.json', '--local', '--persist-to', '.wrangler/state',
      '--ip', '127.0.0.1', '--port', '43191', '--inspector-port', '0',
      '--env-file', serverEnv, '--show-interactive-dev-session=false',
    ], { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, CI: 'true' } });
    process.exitCode = await supervise(child, tunnel, origin + '/signin-with-chatgpt', () => {
      console.log('\n伺服器已就緒。' + (publicUrl ? '研究者請開啟：' + publicUrl : ''));
    });
  } else {
    throw new Error('請使用 check、init、start、setup-server 或 serve。');
  }
} catch (error) {
  console.error('\n' + error.message);
  process.exitCode = 1;
}

function requirePackages() {
  if (!existsSync(path.join(root, 'node_modules/wrangler/bin/wrangler.js'))) {
    throw new Error('尚未安裝所需套件，請先執行「首次安裝.cmd」。');
  }
}

// Wrangler records applied migrations, so restarting preserves existing data.
async function migrate() {
  await run([
    '--import', './scripts/sites-env.mjs', './node_modules/wrangler/bin/wrangler.js',
    'd1', 'migrations', 'apply', 'DB', '--local',
    '--config', 'wrangler.local.json', '--persist-to', '.wrangler/state',
  ], { CI: 'true' });
}

// Do not silently reuse another process on the same port.
async function ensurePortFree() {
  const net = await import('node:net');
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(new Error('43191 連接埠已被使用。請先關閉先前的啟動視窗。')));
    probe.listen(43191, '127.0.0.1', () => probe.close(resolve));
  });
}

async function startTunnel() {
  // cloudflared keeps the public Host header, so tunnel visitors never get the local creator sign-in.
  const tunnel = spawn('cloudflared', [
    // http2 runs over TCP 443; the default QUIC (UDP 7844) keeps timing out on campus networks.
    'tunnel', '--no-autoupdate', '--protocol', 'http2', '--metrics', tunnelMetrics.slice('http://'.length), '--url', origin,
  ], { stdio: 'ignore', windowsHide: true });
  tunnel.once('error', () => {});
  return { tunnel, url: await tunnelUrl(tunnel) };
}

// Waits for the server to answer, runs onReady once, and resolves with the server's exit code.
async function supervise(child, tunnel, readyUrl, onReady) {
  let done = false;
  const completion = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => { done = true; resolve(code ?? 0); });
  });
  // Keep the child in the terminal's process group so Ctrl+C stops it too.
  const onInterrupt = () => { child.kill('SIGINT'); };
  process.on('SIGINT', onInterrupt);
  const ready = (async () => {
    while (!done) {
      try {
        const response = await fetch(readyUrl, { signal: AbortSignal.timeout(5000) });
        if (response.ok) { onReady(); return; }
      } catch { /* Wait for the local server to become ready. */ }
      await delay(1000);
    }
  })();
  const code = await completion;
  tunnel?.kill();
  process.removeListener('SIGINT', onInterrupt);
  await ready;
  return code;
}

async function tunnelUrl(tunnel) {
  for (let i = 0; i < 60 && tunnel.exitCode === null; i++) {
    try {
      const { hostname } = await (await fetch(tunnelMetrics + '/quicktunnel')).json();
      if (hostname) return 'https://' + hostname;
    } catch { /* Wait for cloudflared to register the tunnel. */ }
    await delay(1000);
  }
  tunnel.kill();
  throw new Error('Cloudflare 通道無法啟動。請確認已安裝 cloudflared、電腦可連上網路，且沒有其他手機連線視窗在執行。');
}

// Writes .env.irb-server. Values are single-quoted and use ':' separators so .env parsing never expands them.
async function configureServer() {
  try { await askServerSettings(); } finally { prompt?.close(); }
}

async function askServerSettings() {
  if (existsSync(serverEnv) && !/^y/i.test(await ask('\n已經設定過研究者密碼。要重新設定嗎？(y/N) '))) {
    console.log('保留原本的研究者密碼與連線設定。');
    return;
  }
  let password = '';
  for (let attempt = 0; attempt < 3 && !password; attempt++) {
    const first = await ask('\n請設定研究者密碼（至少 8 個字元，輸入時不會顯示）：', true);
    if (first.length < 8) { console.log('密碼太短，請至少輸入 8 個字元。'); continue; }
    if (first !== await ask('請再輸入一次：', true)) { console.log('兩次輸入不一致，請重新設定。'); continue; }
    password = first;
  }
  if (!password) throw new Error('研究者密碼未設定完成，請重新執行「伺服器設定.cmd」。');
  // 100000 is the PBKDF2 iteration ceiling in the Workers runtime that verifies it.
  const iterations = 100000, salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const quick = !/^n/i.test(await ask('\n要用 Cloudflare 臨時通道讓手機連線嗎？\n若學校已提供網址，或你已有自己的固定通道，請輸入 n。(Y/n) '));
  writeFileSync(serverEnv, [
    '# 由「伺服器設定.cmd」產生。內含研究者密碼的雜湊與登入金鑰，請勿外流或交付給他人。',
    `IRB_PASSWORD_HASH='pbkdf2-sha256:${iterations}:${salt.toString('base64')}:${hash.toString('base64')}'`,
    `IRB_SESSION_SECRET='${randomBytes(32).toString('base64url')}'`,
    `IRB_TUNNEL='${quick ? 'quick' : 'off'}'`,
    '',
  ].join('\n'));
  console.log('已儲存研究者密碼。更換密碼後，所有已登入的研究者都需要重新登入。');
}

function readServerEnv() {
  const values = {};
  for (const line of readFileSync(serverEnv, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z_]+)='(.*)'$/.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  return values;
}

// One readline with a line queue, so input typed or pasted ahead of a question is not lost.
function ask(question, hidden = false) {
  if (!prompt) {
    prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    prompt._writeToOutput = (text) => { if (!muted) process.stdout.write(text); };
    prompt.on('line', (line) => { const next = waiting.shift(); if (next) next(line); else lines.push(line); });
    prompt.on('close', () => { inputClosed = true; while (waiting.length) waiting.shift()(''); });
  }
  process.stdout.write(question);
  muted = hidden;
  return new Promise((resolve) => {
    const done = (answer) => { muted = false; if (hidden) process.stdout.write('\n'); resolve(answer.replace(/^﻿/, '').replace(/\r$/, '')); };
    if (lines.length) done(lines.shift()); else if (inputClosed) done(''); else waiting.push(done);
  });
}

// Copies .wrangler/state (database and PDFs) to backups/, keeping the newest BACKUPS_KEPT copies.
function backup() {
  if (!existsSync('.wrangler/state')) return;
  try {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    mkdirSync('backups', { recursive: true });
    cpSync('.wrangler/state', path.join('backups', 'state-' + stamp), { recursive: true });
    const copies = readdirSync('backups').filter((name) => name.startsWith('state-')).sort();
    for (const old of copies.slice(0, Math.max(0, copies.length - BACKUPS_KEPT))) {
      rmSync(path.join('backups', old), { recursive: true, force: true });
    }
    console.log('已備份資料到 backups\\state-' + stamp);
  } catch (error) {
    console.warn('備份失敗：' + error.message);
  }
}

async function run(args, extraEnv = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root, stdio: 'inherit', windowsHide: true,
      env: { ...process.env, ...extraEnv },
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error('執行失敗，請保留上方錯誤訊息。結束代碼：' + code));
    });
  });
}
