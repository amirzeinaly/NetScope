// Builds netscope-helper.apk with the Android SDK tools alone.
// Usage: node companion/build.js  (needs ANDROID_HOME and JAVA_HOME)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, 'build'), key = join(here, '..', 'data', 'helper.keystore');
const { ANDROID_HOME, JAVA_HOME } = process.env;
if (!ANDROID_HOME || !JAVA_HOME) throw new Error('Set ANDROID_HOME and JAVA_HOME');
const newest = (dir, pattern) => join(dir, readdirSync(dir).filter((n) => pattern.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1));
const tools = newest(join(ANDROID_HOME, 'build-tools'), /^[\d.]+$/), platform = join(newest(join(ANDROID_HOME, 'platforms'), /^android-[\d.]+$/), 'android.jar');
const exe = process.platform === 'win32' ? '.exe' : '';
const run = (file, ...args) => execFileSync(file, args, { stdio: 'inherit' });
const java = (name, ...args) => run(join(JAVA_HOME, 'bin', name + exe), ...args);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'classes'), { recursive: true });
mkdirSync(dirname(key), { recursive: true });
const src = join(here, 'src', 'dev', 'netscope', 'helper');
java('javac', '-source', '11', '-target', '11', '-nowarn', '-classpath', platform, '-d', join(out, 'classes'), ...readdirSync(src).map((f) => join(src, f)));
const classes = join(out, 'classes', 'dev', 'netscope', 'helper');
java('java', '-cp', join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '29', '--lib', platform, '--output', out, ...readdirSync(classes).map((f) => join(classes, f)));
const raw = join(out, 'raw.apk'), aligned = join(out, 'aligned.apk');
run(join(tools, 'aapt2' + exe), 'link', '-I', platform, '--manifest', join(here, 'AndroidManifest.xml'), '-o', raw);
java('jar', '--update', '--file', raw, '--no-manifest', '-C', out, 'classes.dex');
run(join(tools, 'zipalign' + exe), '-f', '4', raw, aligned);
// A local key: the helper is only ever installed over adb from this computer.
if (!existsSync(key)) java('keytool', '-genkeypair', '-keystore', key, '-storepass', 'netscope', '-alias', 'helper', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=NetScope Helper');
java('java', '-jar', join(tools, 'lib', 'apksigner.jar'), 'sign', '--ks', key, '--ks-pass', 'pass:netscope', '--v4-signing-enabled', 'false', '--out', join(here, 'netscope-helper.apk'), aligned);
rmSync(out, { recursive: true });
