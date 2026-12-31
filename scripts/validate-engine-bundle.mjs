import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(process.argv[2] || 'vendor/desktop-engine');
const required = [
  'dist/src/ipc-main.js',
  'dist/src/integration/ipc-client.js',
  'native/windows/replic-helper.ps1',
  'node_modules/ws/package.json',
  'package.json'
];

const missing = [];
for (const relative of required) {
  try {
    await access(path.join(root, relative));
  } catch {
    missing.push(relative);
  }
}

if (missing.length) {
  console.error('ORBIT engine bundle is incomplete:');
  for (const file of missing) console.error(` - ${file}`);
  process.exitCode = 1;
} else {
  const metadata = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const wsMetadata = JSON.parse(await readFile(path.join(root, 'node_modules/ws/package.json'), 'utf8'));
  const ipcClient = await readFile(path.join(root, 'dist/src/integration/ipc-client.js'), 'utf8');

  if (!metadata.dependencies?.ws) {
    throw new Error('The staged ORBIT engine package does not declare ws as a runtime dependency.');
  }
  if (!wsMetadata.version) {
    throw new Error('The staged ws runtime dependency has no version.');
  }
  if (!ipcClient.includes('../ipc-main.js')) {
    throw new Error('EngineClient does not reference the expected IPC entry point.');
  }

  console.log(
    `ORBIT bundle OK: engine ${metadata.version}; IPC entry point, Windows helper, and ws ${wsMetadata.version} are present.`
  );
}
