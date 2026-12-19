import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const args = new Set(process.argv.slice(2));
const runBackend = !args.has('--frontend-only');
const runFrontend = !args.has('--backend-only');

const isWin = process.platform === 'win32';
const venvPython = isWin
  ? path.join(rootDir, 'backend', '.venv', 'Scripts', 'python.exe')
  : path.join(rootDir, 'backend', '.venv', 'bin', 'python');
const pythonBin = fs.existsSync(venvPython) ? venvPython : isWin ? 'python' : 'python3';

const children = [];

function startProcess(label, color, command, cmdArgs, cwd) {
  const child = spawn(command, cmdArgs, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWin && command.endsWith('.cmd'),
  });

  const prefix = `\x1b[${color}m[${label}]\x1b[0m `;
  child.stdout.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) process.stdout.write(`${prefix}${line}\n`);
    }
  });
  child.stderr.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) process.stderr.write(`${prefix}${line}\n`);
    }
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      process.stderr.write(`${prefix}exited with code ${code}\n`);
    }
  });

  children.push(child);
  return child;
}

if (runBackend) {
  process.stdout.write('\x1b[36mStarting FastAPI backend at http://127.0.0.1:8000\x1b[0m\n');
  startProcess(
    'API',
    '36',
    pythonBin,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000', '--reload'],
    path.join(rootDir, 'backend')
  );
}

if (runFrontend) {
  process.stdout.write('\x1b[32mStarting Vite frontend at http://localhost:5173\x1b[0m\n');
  const npmCmd = isWin ? 'npm.cmd' : 'npm';
  startProcess('WEB', '32', npmCmd, ['run', 'dev'], path.join(rootDir, 'frontend'));
}

function shutdown() {
  process.stdout.write('\nShutting down Everoute Fleet...\n');
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
