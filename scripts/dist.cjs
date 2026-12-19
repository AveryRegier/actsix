function replaceSymlinkedPackageWithRealFiles(pkgName, sourcePath, distNodeModules) {
    const targetPath = normalizeWinPath(path.join(distNodeModules, pkgName));
    if (!fs.existsSync(sourcePath)) {
        throw new Error(`${pkgName} source directory not found: ${sourcePath}`);
    }
    console.log(`Copying ${pkgName} from:`, sourcePath, 'to', targetPath);
    fs.rmSync(targetPath, { recursive: true, force: true });
    fs.cpSync(sourcePath, targetPath, { recursive: true });
    return targetPath;
}

function normalizeWinPath(p) {
    let normalized = path.normalize(p);
    if (process.platform === 'win32') {
        const driveIndex = normalized.indexOf('C:');
        normalized = normalized.slice(driveIndex);
    }
    return normalized;
}

const fs = require('fs');
const path = require('path');
const archiver = require('archiver');

const DIST_FOLDER = path.join(__dirname, '../dist');
const SITE_FOLDER = path.join(__dirname, '../site');
const LAMBDA_FOLDER = path.join(__dirname, '../src');
const SENGO_SOURCE_FOLDER = path.join(__dirname, '../../sengo');
const OUTPUT_ZIP = path.join(DIST_FOLDER, 'site-lambda.zip');

function prepareDistFolder() {
    if (fs.existsSync(DIST_FOLDER)) {
        fs.rmSync(DIST_FOLDER, { recursive: true, force: true });
    }
    fs.mkdirSync(DIST_FOLDER);

    // Copy site and src folders to dist
    fs.cpSync(SITE_FOLDER, path.join(DIST_FOLDER, 'site'), { recursive: true });
    fs.cpSync(LAMBDA_FOLDER, path.join(DIST_FOLDER, 'src'), { recursive: true });


    // Transform package.json before copying to dist
    const pkgPath = path.join(__dirname, '../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    // Remove clox and sengo from dependencies
    if (pkg.dependencies) {
        delete pkg.dependencies['clox'];
        delete pkg.dependencies['sengo'];
    }
    // Remove devDependencies and scripts
    delete pkg.devDependencies;
    delete pkg.scripts;
    fs.writeFileSync(path.join(DIST_FOLDER, 'package.json'), JSON.stringify(pkg, null, 2));

    // Install production dependencies in dist (now without clox/sengo)
    console.log('Installing production dependencies in dist...');
    const { execSync } = require('child_process');
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execSync(`${npm} install --omit=dev`, { cwd: DIST_FOLDER, stdio: 'inherit' });
    console.log('Production dependencies installed successfully.');

    // Copy real clox and sengo files into dist/node_modules
    const distNodeModules = normalizeWinPath(path.join(DIST_FOLDER, 'node_modules'));
    const cloxSource = normalizeWinPath(path.join(__dirname, '../../clox/dist'));
    const cloxTarget = replaceSymlinkedPackageWithRealFiles('clox', cloxSource, distNodeModules);
    const sengoDistFolder = normalizeWinPath(path.join(SENGO_SOURCE_FOLDER, 'client/dist'));
    const sengoTarget = replaceSymlinkedPackageWithRealFiles('sengo', sengoDistFolder, distNodeModules);

    // Install dependencies for clox and sengo in dist/node_modules
    console.log('Installing clox dependencies...');
    execSync(`${npm} install --omit=dev`, { cwd: cloxTarget, stdio: 'inherit' });
    console.log('clox dependencies installed.');
    console.log('Installing sengo dependencies with --legacy-peer-deps...');
    execSync(`${npm} install --legacy-peer-deps --omit=dev`, { cwd: sengoTarget, stdio: 'inherit' });
    console.log('sengo dependencies installed.');
}

function createZip() {
    const output = fs.createWriteStream(OUTPUT_ZIP);
    const options = {
        zlib: { level: 6 } // Balanced compression for speed and size
    };
    const archive = typeof archiver === 'function'
        ? archiver('zip', options)
        : new archiver.ZipArchive(options);

    output.on('close', () => {
        console.log(`Zip file created: ${OUTPUT_ZIP} (${archive.pointer()} total bytes)`);
    });

    archive.on('error', (err) => {
        throw err;
    });

    archive.pipe(output);

    console.log('Starting to create zip file...');

    // archive.on('progress', (data) => {
    //     console.log(`Progress: ${data.entries.processed} entries processed, ${data.fs.processedBytes} bytes written.`);
    // });

    console.log('Adding dist folder to the zip, excluding the zip file itself...');
    archive.glob('**/*', {
        cwd: DIST_FOLDER,
        ignore: [path.basename(OUTPUT_ZIP)],
        followSymlinks: true
    });

    console.log('Finalizing the zip file...');
    archive.finalize();
}

function main() {
    prepareDistFolder();
    createZip();
}

if (require.main === module) {
    main();
}

module.exports = { replaceSymlinkedPackageWithRealFiles };
