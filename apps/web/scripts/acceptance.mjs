import { spawn } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '../../..');
const webDir = join(rootDir, 'apps/web');
const outDir = resolve(
  process.env.ZHIYU_ACCEPTANCE_OUT ?? join(rootDir, '.artifacts/acceptance'),
);
const logsDir = join(outDir, 'logs');
const reportPath = join(outDir, 'summary.json');
const preexistingDebugLog = existsSync(join(rootDir, 'debug.log'));
const packageVersion = JSON.parse(
  readFileSync(join(rootDir, 'package.json'), 'utf8'),
).version;

const SMOKES = [
  ['smoke', 'apps/web/scripts/smoke.mjs'],
  ['foundation-smoke', 'apps/web/scripts/foundation-smoke.mjs'],
  ['projects-smoke', 'apps/web/scripts/projects-smoke.mjs'],
  ['workspace-smoke', 'apps/web/scripts/workspace-smoke.mjs'],
  ['outline-smoke', 'apps/web/scripts/outline-smoke.mjs'],
  ['sources-smoke', 'apps/web/scripts/sources-smoke.mjs'],
  ['cards-smoke', 'apps/web/scripts/cards-smoke.mjs'],
  ['today-review-smoke', 'apps/web/scripts/today-review-smoke.mjs'],
  ['excerpts-smoke', 'apps/web/scripts/excerpts-smoke.mjs'],
  ['insights-smoke', 'apps/web/scripts/insights-smoke.mjs'],
  ['search-smoke', 'apps/web/scripts/search-smoke.mjs'],
  ['quizzes-smoke', 'apps/web/scripts/quizzes-smoke.mjs'],
  ['assistant-smoke', 'apps/web/scripts/assistant-smoke.mjs'],
  ['settings-smoke', 'apps/web/scripts/settings-smoke.mjs'],
  ['reader-shell-smoke', 'apps/web/scripts/reader-shell-smoke.mjs'],
  ['ai-smoke', 'apps/web/scripts/ai-smoke.mjs'],
  ['backup-smoke', 'apps/web/scripts/backup-smoke.mjs'],
  ['provenance-smoke', 'apps/web/scripts/provenance-smoke.mjs'],
  ['review-undo-smoke', 'apps/web/scripts/review-undo-smoke.mjs'],
];

const skipSmokes =
  process.env.ZHIYU_ACCEPTANCE_SKIP_SMOKES === '1' ||
  process.env.ZHIYU_ACCEPTANCE_MATRIX_ONLY === '1';
const skipMatrix = process.env.ZHIYU_ACCEPTANCE_SKIP_MATRIX === '1';
const failFast = process.env.ZHIYU_ACCEPTANCE_FAIL_FAST === '1';
const smokeFilter = new Set(
  (process.env.ZHIYU_ACCEPTANCE_SMOKES ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

const summary = {
  schema: 1,
  version: packageVersion,
  startedAt: new Date().toISOString(),
  origin: '',
  artifacts: outDir,
  status: 'running',
  steps: [],
};

function ensureBuildAndCleanup() {
  if (!existsSync(join(webDir, '.next/BUILD_ID'))) {
    throw new Error(
      '未找到生产构建 apps/web/.next/BUILD_ID；请先运行 pnpm build:web，再运行 pnpm acceptance:web。',
    );
  }
  if (outDir === rootDir || outDir === webDir || outDir.length < rootDir.length) {
    throw new Error(`拒绝清理不安全的验收输出目录：${outDir}`);
  }
  if (existsSync(outDir)) {
    for (const entry of readdirSync(outDir)) {
      rmSync(join(outDir, entry), { recursive: true, force: true });
    }
  }
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(join(outDir, 'screenshots'), { recursive: true });
}

function writeSummary() {
  summary.finishedAt = new Date().toISOString();
  summary.durationMs =
    Date.parse(summary.finishedAt) - Date.parse(summary.startedAt);
  writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Web 生产服务未在 ${timeoutMs}ms 内就绪：${lastError}`);
}

function runNodeStep(name, scriptPath, env, options = {}) {
  return new Promise((resolveStep) => {
    const started = Date.now();
    const logPath = join(logsDir, `${name}.log`);
    const logStream = createWriteStream(logPath, { flags: 'w' });
    const child = spawn(process.execPath, [join(rootDir, scriptPath)], {
      cwd: rootDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? 900000);
    child.stdout.on('data', (chunk) => {
      logStream.write(chunk);
      if (options.stream) process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      logStream.write(chunk);
      if (options.stream) process.stderr.write(chunk);
    });
    child.on('error', (error) => {
      logStream.write(`\n[acceptance-runner] ${error.stack ?? error.message}\n`);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timeout);
      logStream.end();
      const entry = {
        name,
        script: scriptPath,
        status: code === 0 && !timedOut ? 'passed' : 'failed',
        exitCode: code,
        signal: signal ?? null,
        timedOut,
        durationMs: Date.now() - started,
        log: logPath.slice(outDir.length + 1),
      };
      if (entry.status === 'failed') {
        const text = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
        entry.tail = text.split(/\r?\n/).slice(-30).join('\n');
      }
      resolveStep(entry);
    });
  });
}

async function main() {
  ensureBuildAndCleanup();
  writeSummary();
  let serverLogStream = null;
  let embeddedServer = null;
  const launchCwd = process.cwd();
  try {
    let origin = process.env.ZHIYU_URL ?? process.env.ZHIYU_WEB_ORIGIN;
    if (!origin) {
      const port = await freePort();
      origin = `http://127.0.0.1:${port}`;
      const serverLog = join(logsDir, 'web-server.log');
      serverLogStream = createWriteStream(serverLog, { flags: 'w' });
      process.env.NODE_ENV = 'production';
      process.chdir(webDir);
      const { default: next } = await import('next');
      const app = next({
        dev: false,
        dir: webDir,
        hostname: '127.0.0.1',
        port,
      });
      const handle = app.getRequestHandler();
      await app.prepare();
      embeddedServer = createHttpServer((request, response) => {
        Promise.resolve(handle(request, response)).catch((error) => {
          serverLogStream?.write(`${error?.stack ?? error}\n`);
          if (!response.headersSent) response.writeHead(500);
          response.end('Internal Server Error');
        });
      });
      await new Promise((resolveListen, rejectListen) => {
        embeddedServer.once('error', rejectListen);
        embeddedServer.listen(port, '127.0.0.1', resolveListen);
      });
      serverLogStream.write(`In-process Next server listening on ${origin}\n`);
      await waitForServer(origin);
    }
    summary.origin = origin;
    const browserChannel = process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium';
    const childEnv = {
      ...process.env,
      ZHIYU_URL: origin,
      ZHIYU_WEB_ORIGIN: origin,
      ZHIYU_BROWSER_CHANNEL: browserChannel,
      ZHIYU_ACCEPTANCE_OUT: outDir,
    };

    console.log(`[acceptance] version=${packageVersion} origin=${origin}`);
    if (!skipMatrix) {
      console.log('[acceptance] 运行 Web 状态/外观/宽度矩阵与外部行为审计…');
      const matrixStep = await runNodeStep(
        'acceptance-matrix',
        'apps/web/scripts/acceptance-matrix.mjs',
        childEnv,
        { stream: true, timeoutMs: 1800000 },
      );
      summary.steps.push(matrixStep);
      writeSummary();
      if (matrixStep.status !== 'passed' && failFast) {
        throw new Error(`矩阵验收失败，详见 ${matrixStep.log}`);
      }
    } else {
      console.log('[acceptance] 按环境变量跳过矩阵，仅复跑冒烟。');
    }

    if (!skipSmokes) {
      const selectedSmokes = smokeFilter.size
        ? SMOKES.filter(([name]) => smokeFilter.has(name))
        : SMOKES;
      for (const [name, scriptPath] of selectedSmokes) {
        console.log(`[acceptance] 复跑既有冒烟：${name}`);
        const step = await runNodeStep(name, scriptPath, childEnv, {
          stream: false,
          timeoutMs: 900000,
        });
        summary.steps.push(step);
        writeSummary();
        console.log(
          `[acceptance] ${name}: ${step.status} (${Math.round(step.durationMs / 1000)}s)`,
        );
        if (step.status !== 'passed') {
          console.error(`[acceptance] ${name} 失败，日志：${step.log}`);
          if (step.tail) console.error(step.tail);
          if (failFast) break;
        }
      }
    } else {
      console.log(`[acceptance] 按环境变量跳过既有 ${SMOKES.length} 个冒烟复跑。`);
    }

    const failed = summary.steps.filter((step) => step.status !== 'passed');
    summary.status = failed.length === 0 ? 'passed' : 'failed';
    writeSummary();
    if (failed.length) {
      console.error(
        `[acceptance] 失败：${failed.map((step) => step.name).join('、')}；结果见 ${reportPath}`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `[acceptance] 全部通过：${summary.steps.length} 个步骤；结果见 ${reportPath}`,
      );
    }
  } finally {
    if (embeddedServer) {
      await new Promise((resolveClose) => {
        embeddedServer.close(resolveClose);
        embeddedServer.closeAllConnections?.();
      });
    }
    if (serverLogStream && !serverLogStream.writableEnded) {
      serverLogStream.end();
    }
    process.chdir(launchCwd);
    const debugLog = join(rootDir, 'debug.log');
    if (!preexistingDebugLog && existsSync(debugLog)) rmSync(debugLog, { force: true });
  }
}

try {
  await main();
  process.exit(process.exitCode ?? 0);
} catch (error) {
  summary.status = 'failed';
  summary.error = error instanceof Error ? error.stack ?? error.message : String(error);
  writeSummary();
  console.error(`[acceptance] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
  process.exit(1);
}
