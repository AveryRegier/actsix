import { afterEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { replaceSymlinkedPackageWithRealFiles } = require('../scripts/dist.cjs');
let tempDir;

afterEach(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('distribution package copying', () => {
  test('replaces linked packages with real files without changing the source', () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actsix-dist-'));
    const source = path.join(tempDir, 'source');
    const nodeModules = path.join(tempDir, 'node_modules');
    const target = path.join(nodeModules, 'clox');
    fs.mkdirSync(source);
    fs.mkdirSync(nodeModules);
    fs.writeFileSync(path.join(source, 'index.js'), 'package contents');
    fs.symlinkSync(source, target, 'junction');

    expect(replaceSymlinkedPackageWithRealFiles('clox', source, nodeModules)).toBe(target);
    expect(fs.lstatSync(target).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(target, 'index.js'), 'utf8')).toBe('package contents');
    expect(fs.readFileSync(path.join(source, 'index.js'), 'utf8')).toBe('package contents');
  });

  describe('distribution platform handling', () => {
    test.each([
      ['win32', path.win32, 'C:\\work\\actsix\\scripts', 'npm.cmd'],
      ['win32', path.win32, '\\\\?\\C:\\work\\actsix\\scripts', 'npm.cmd'],
      ['darwin', path.posix, '/work/C:/actsix/scripts', 'npm']
    ])('uses native paths and npm command on %s', (platform, nativePath, scriptDir, npm) => {
      const dist = nativePath.join(scriptDir, '../dist');
      const normalizePackagePath = p => platform === 'win32' ? p.slice(p.indexOf('C:')) : p;
      const nodeModules = normalizePackagePath(nativePath.join(dist, 'node_modules'));
      const fakeFs = {
        existsSync: vi.fn(p => p !== dist),
        mkdirSync: vi.fn(),
        rmSync: vi.fn(),
        cpSync: vi.fn(),
        readFileSync: vi.fn(() => JSON.stringify({ dependencies: { clox: 'local', sengo: 'local' } })),
        writeFileSync: vi.fn(),
        createWriteStream: vi.fn(() => ({ on: vi.fn() }))
      };
      const execSync = vi.fn();
      const archive = { on: vi.fn(), pipe: vi.fn(), glob: vi.fn(), finalize: vi.fn() };
      const fakeModule = { exports: {} };
      const fakeRequire = name => ({
        fs: fakeFs,
        path: nativePath,
        archiver: () => archive,
        child_process: { execSync }
      })[name];
      fakeRequire.main = fakeModule;

      vm.runInNewContext(fs.readFileSync(require.resolve('../scripts/dist.cjs'), 'utf8'), {
        require: fakeRequire,
        module: fakeModule,
        __dirname: scriptDir,
        process: { platform },
        console: { log: vi.fn() }
      });

      expect(fakeFs.cpSync).toHaveBeenCalledWith(
        normalizePackagePath(nativePath.join(scriptDir, '../../clox/dist')),
        nativePath.join(nodeModules, 'clox'),
        { recursive: true }
      );
      expect(fakeFs.cpSync).toHaveBeenCalledWith(
        normalizePackagePath(nativePath.join(scriptDir, '../../sengo/client/dist')),
        nativePath.join(nodeModules, 'sengo'),
        { recursive: true }
      );
      expect(execSync.mock.calls.map(([command, options]) => [command, options.cwd])).toEqual([
        [`${npm} install --omit=dev`, dist],
        [`${npm} install --omit=dev`, nativePath.join(nodeModules, 'clox')],
        [`${npm} install --legacy-peer-deps --omit=dev`, nativePath.join(nodeModules, 'sengo')]
      ]);
      expect(archive.finalize).toHaveBeenCalledOnce();
    });
  });

  test('reports missing sources without removing the existing package', () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actsix-dist-'));
    const nodeModules = path.join(tempDir, 'node_modules');
    const target = path.join(nodeModules, 'sengo');
    fs.mkdirSync(target, { recursive: true });
    expect(() => replaceSymlinkedPackageWithRealFiles('sengo', path.join(tempDir, 'missing'), nodeModules))
      .toThrow('sengo source directory not found');
    expect(fs.existsSync(target)).toBe(true);
  });
});
