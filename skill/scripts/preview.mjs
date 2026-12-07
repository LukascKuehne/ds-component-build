import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';

const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!['--change', '--root', '--port'].includes(key) || !process.argv[i + 1] || options[key]) {
    throw new Error('Use --change <directory> --root <project> --port <port>');
  }
  options[key] = process.argv[i + 1];
}
const change = resolve(options['--change']);
const root = resolve(options['--root']);
const port = Number(options['--port'] ?? 6117);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid preview port');
const state = JSON.parse(readFileSync(`${change}/component-journey.json`, 'utf8'));
if (!state.candidate) throw new Error('An approved journey candidate is required');
if (state.intent === 'retire') throw new Error('Retirement uses candidate-bound removal review, not a component gallery');
const origin = `http://127.0.0.1:${port}`;
await new Promise((done, reject) => {
  const probe = createServer();
  probe.once('error', (error) => reject(new Error(`Preview port ${port} is unavailable: ${error.message}. Select another port; unrelated services were left running.`)));
  probe.listen(port, '127.0.0.1', () => probe.close(done));
});
const [runner, ...runnerArgs] = existsSync(join(root, 'pnpm-lock.yaml')) ? ['pnpm', 'exec']
  : existsSync(join(root, 'yarn.lock')) ? ['yarn']
  : existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb')) ? ['bunx']
  : ['npx', '--no-install'];
const child = spawn(runner, [...runnerArgs, 'storybook', 'dev', '--ci', '--no-open', '--host', '127.0.0.1', '--port', String(port), '--exact-port'], {
  cwd: root, stdio: 'inherit',
  env: { ...process.env, COMPONENT_JOURNEY_CHANGE: change, COMPONENT_JOURNEY_ORIGIN: origin },
});
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = signal ? 1 : code ?? 1; });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
let ready = false;
for (let attempt = 0; attempt < 120 && child.exitCode === null; attempt += 1) {
  try {
    const response = await fetch(`${origin}/__component-journey`);
    if (response.ok) { ready = true; break; }
  } catch (error) {
    if (error.cause?.code !== 'ECONNREFUSED') {
      console.error(`Preview readiness failed: ${error.message}`);
      child.kill('SIGTERM');
      process.exitCode = 1;
      break;
    }
  }
  await new Promise((done) => setTimeout(done, 500));
}
if (ready) console.log(`Designer review: ${origin}/iframe.html?id=workflow-designer-review--review&viewMode=story`);
else {
  console.error('Preview did not become ready; inspect the Storybook logs and candidate approval.');
  child.kill('SIGTERM');
  process.exitCode = 1;
}
