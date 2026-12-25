#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} failed; packaging stopped.`);
}
/** The text a command prints, or undefined when it fails. */
function read(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : undefined;
}
const isLink = (file) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/**
 * Puts the host and its desktop widgets (#772) in `.build/app/Gem Life.app`, signed for this Mac only.
 * `--install` keeps the app in `~/Applications` instead, with a link to it here, and later builds follow the link.
 */
function packageApp() {
  const appID = 'com.gemsforge.gemlife';
  const folder = path.join(root, '.build/app');
  const link = path.join(folder, 'Gem Life.app');
  const draft = path.join(folder, 'new', 'Gem Life.app');
  const contents = path.join(draft, 'Contents');
  // macOS reads a widget again only when its version changes.
  const version = String(Math.floor(Date.now() / 1000));
  const widgets = path.join(root, '.build/widgets');
  run('xcodebuild', ['-quiet', '-project', 'GemLifeWidgets/GemLifeWidgets.xcodeproj', '-target', 'GemLifeWidgets',
    '-configuration', 'Release', `SYMROOT=${widgets}`, `OBJROOT=${widgets}/objects`, `ARCHS=${read('uname', ['-m'])}`,
    `CURRENT_PROJECT_VERSION=${version}`, 'build']);

  rmSync(path.join(folder, 'new'), { recursive: true, force: true });
  for (const name of ['MacOS', 'PlugIns', 'Resources']) mkdirSync(path.join(contents, name), { recursive: true });
  cpSync(path.join(read('swift', ['build', '-c', 'release', '--show-bin-path']), 'GemLifeHost'), path.join(contents, 'MacOS/GemLifeHost'));
  cpSync(path.join(root, 'GemLifeWidgets/App-Info.plist'), path.join(contents, 'Info.plist'));
  run('plutil', ['-replace', 'CFBundleVersion', '-string', version, path.join(contents, 'Info.plist')]);
  // The icon macOS shows for the app and in Edit Widgets: the Console's own logo, made square.
  run('sips', ['--resampleHeightWidthMax', '512', '--padToHeightWidth', '512', '512', '--setProperty', 'format', 'icns',
    'Console/packages/ui/src/assets/brand/gemsforge-primary-logo.png', '--out', path.join(contents, 'Resources/AppIcon.icns')]);
  run('ditto', [path.join(widgets, 'Release/GemLifeWidgets.appex'), path.join(contents, 'PlugIns/GemLifeWidgets.appex')]);
  run('codesign', ['--force', '--sign', '-', draft]);
  run('codesign', ['--verify', '--deep', '--strict', draft]);

  const installed = path.join(homedir(), 'Applications/Gem Life.app');
  const app = process.argv.includes('--install') || isLink(link) ? installed : link;
  if (app === installed && existsSync(installed)
    && read('plutil', ['-extract', 'CFBundleIdentifier', 'raw', path.join(installed, 'Contents/Info.plist')]) !== appID)
    throw new Error(`${installed} is another app; nothing was installed.`);
  mkdirSync(path.dirname(app), { recursive: true });
  rmSync(app, { recursive: true, force: true });
  renameSync(draft, app);
  rmSync(path.join(folder, 'new'), { recursive: true });
  if (app === installed) {
    rmSync(link, { recursive: true, force: true });
    symlinkSync(installed, link);
  }
  console.log(`Packaged ${app}`);
}

run('npm', ['run', 'build'], path.join(root, 'Console'));
const source = path.join(root, 'Console/dist');
const target = path.join(root, 'GemLifeHost/Resources/Console');
if (!existsSync(path.join(source, 'index.html'))) throw new Error('Production index is missing.');
// Only this generated folder is replaced; preserve its tracked placeholder.
for (const entry of readdirSync(target)) if (entry !== 'README.txt') rmSync(path.join(target, entry), { recursive: true });
cpSync(source, target, { recursive: true });
const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
const dirty = spawnSync('git', ['diff', '--quiet', 'HEAD'], { cwd: root }).status !== 0;
writeFileSync(path.join(target, 'build-version.json'), JSON.stringify({ revision: revision.status === 0 ? revision.stdout.trim() : 'local', dirty, builtAt: new Date().toISOString() }) + '\n');
if (!process.argv.includes('--assets-only')) {
  run('swift', ['build', '-c', 'release', '--product', 'GemLifeHost']);
  run('swift', ['build', '-c', 'release', '--product', 'GemsForgeAPI']);
  packageApp();
}
console.log('Gem Life production assets staged. Use GEM_LIFE_PRODUCTION=1 swift run GemLife to launch.');
