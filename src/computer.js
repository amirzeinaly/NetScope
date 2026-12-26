import { spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { generateSPKIFingerprint } from 'mockttp';

const TRUST_PASSWORD = 'netscope';
const { ProgramFiles, 'ProgramFiles(x86)': ProgramFilesX86, LOCALAPPDATA } = process.env;
const BROWSERS = [
  { id: 'chrome', name: 'Chrome', windows: 'Google/Chrome/Application/chrome.exe', mac: 'Google Chrome', linux: 'google-chrome' },
  { id: 'edge', name: 'Edge', windows: 'Microsoft/Edge/Application/msedge.exe', mac: 'Microsoft Edge', linux: 'microsoft-edge' },
  { id: 'brave', name: 'Brave', windows: 'BraveSoftware/Brave-Browser/Application/brave.exe', mac: 'Brave Browser', linux: 'brave-browser' },
  { id: 'chromium', name: 'Chromium', windows: 'Chromium/Application/chrome.exe', mac: 'Chromium', linux: 'chromium' },
];
function browserPath(browser) {
  const candidates = process.platform === 'win32' ? [ProgramFiles, ProgramFilesX86, LOCALAPPDATA].filter(Boolean).map((dir) => join(dir, browser.windows))
    : process.platform === 'darwin' ? [`/Applications/${browser.mac}.app/Contents/MacOS/${browser.mac}`]
      : ['/usr/bin', '/usr/local/bin', '/snap/bin'].map((dir) => join(dir, browser.linux));
  return candidates.find((path) => existsSync(path));
}

// Java's own JKS format, written by hand so that no JDK is needed: entries of trusted certificates and a keyed SHA-1.
export function javaTrustStore(pems, password = TRUST_PASSWORD) {
  const int = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const text = (s) => { const b = Buffer.from(s), size = Buffer.alloc(2); size.writeUInt16BE(b.length); return Buffer.concat([size, b]); };
  const entries = pems.map((pem, i) => {
    const { raw } = new X509Certificate(pem);
    return Buffer.concat([int(2), text(`ca-${i}`), Buffer.alloc(8), text('X.509'), int(raw.length), raw]);
  });
  const content = Buffer.concat([int(0xfeedfeed), int(2), int(pems.length), ...entries]);
  const digest = createHash('sha1').update(Buffer.from(password, 'utf16le').swap16()).update('Mighty Aphrodite').update(content).digest();
  return Buffer.concat([content, digest]);
}

export function environment({ port, caFile, bundleFile, trustStore, curlHome, host = '127.0.0.1' }) {
  const proxy = `http://${host}:${port}`;
  // Java splits this variable on spaces, but understands quotes.
  const java = [`-Dhttp.proxyHost=${host}`, `-Dhttp.proxyPort=${port}`, `-Dhttps.proxyHost=${host}`, `-Dhttps.proxyPort=${port}`,
    `"-Djavax.net.ssl.trustStore=${trustStore}"`, '-Djavax.net.ssl.trustStoreType=jks', `-Djavax.net.ssl.trustStorePassword=${TRUST_PASSWORD}`];
  return {
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy,
    // Node
    NODE_USE_ENV_PROXY: '1', NODE_EXTRA_CA_CERTS: caFile,
    // OpenSSL, curl, Python, Git, AWS, Deno and Cargo replace their list of CAs, so they get the public ones too.
    SSL_CERT_FILE: bundleFile, CURL_CA_BUNDLE: bundleFile, REQUESTS_CA_BUNDLE: bundleFile, PIP_CERT: bundleFile, GIT_SSL_CAINFO: bundleFile,
    AWS_CA_BUNDLE: bundleFile, DENO_CERT: caFile, CARGO_HTTP_CAINFO: bundleFile,
    ...(curlHome ? { CURL_HOME: curlHome } : {}),
    JAVA_TOOL_OPTIONS: java.join(' '),
  };
}
const psQuote = (s) => `'${s.replaceAll("'", "''")}'`;
const shQuote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
// Windows treats HTTP_PROXY and http_proxy as one variable, so the lowercase copies are for other shells only.
export const powershellCommand = (env) => Object.entries(env).filter(([k]) => k === k.toUpperCase()).map(([k, v]) => `$env:${k} = ${psQuote(v)}`).join('; ');
export const bashCommand = (env) => `export ${Object.entries(env).map(([k, v]) => `${k}=${shQuote(v)}`).join(' ')}`;
// Terminal on macOS runs a .command file in a new window. The shell that stays open keeps these variables.
export const terminalScript = (env) => `#!/bin/bash\n${bashCommand(env)}\nclear\necho 'NetScope captures what you run in this window.'\nexec "$SHELL" -l\n`;

export function dockerOptions({ port, dataDir }) {
  const inside = '/netscope', env = environment({ port, host: 'host.docker.internal', caFile: `${inside}/ca.pem`, bundleFile: `${inside}/bundle.pem`, trustStore: `${inside}/truststore.jks` });
  // Only the public files are mounted: the data folder also holds the CA's private key.
  const files = ['ca.pem', 'bundle.pem', 'truststore.jks'].map((f) => `-v "${join(dataDir, f)}:${inside}/${f}:ro"`);
  return ['--add-host host.docker.internal:host-gateway', ...files, ...Object.entries(env).map(([k, v]) => `-e ${v.includes('"') ? `"${k}=${v.replaceAll('"', '')}"` : `${k}=${v.includes(' ') ? `"${v}"` : v}`}`)].join(' ');
}

export async function createComputer({ dataDir, caCert, openPort, proxyPort, firstPort }) {
  const at = (name) => join(dataDir, name);
  writeFileSync(at('ca.pem'), caCert);
  writeFileSync(at('bundle.pem'), [...rootCertificates, caCert].map((c) => c.trim()).join('\n') + '\n');
  writeFileSync(at('truststore.jks'), javaTrustStore([...rootCertificates, caCert]));
  const files = { caFile: at('ca.pem'), bundleFile: at('bundle.pem'), trustStore: at('truststore.jks') };

  if (process.platform === 'win32') {
    // curl on Windows ignores CURL_CA_BUNDLE and fails on certificates without revocation details. CURL_HOME
    // replaces the user's own settings file, so that one is copied in first.
    const own = ['.curlrc', '_curlrc'].map((f) => join(homedir(), f)).find((f) => existsSync(f));
    mkdirSync(at('curl'), { recursive: true });
    writeFileSync(at('curl/.curlrc'), `${own ? readFileSync(own, 'utf8') : ''}\ncacert = "${files.bundleFile.replaceAll('\\', '/')}"\nssl-revoke-best-effort\n`, { mode: 0o600 });
    files.curlHome = at('curl');
  }

  // Fixed ports, so terminals and containers keep working when NetScope is restarted.
  const relays = {};
  const names = ['Terminal', 'Docker', ...BROWSERS.map((b) => b.name)];
  for (const [i, app] of names.entries()) {
    const source = { device: 'This computer', app };
    relays[app] = await openPort(proxyPort, source, firstPort + i).catch(() => openPort(proxyPort, source));
  }
  const terminalEnv = environment({ port: relays.Terminal.port, ...files });
  const fingerprint = await generateSPKIFingerprint(caCert);

  const launch = (file, args, options = {}) => new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', cwd: homedir(), ...options });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  return {
    info: () => ({
      browsers: BROWSERS.filter(browserPath).map(({ id, name }) => ({ id, name })),
      platform: process.platform, canOpenTerminal: ['win32', 'darwin'].includes(process.platform),
      powershell: powershellCommand(terminalEnv), bash: bashCommand(terminalEnv), docker: dockerOptions({ port: relays.Docker.port, dataDir }),
    }),
    async openBrowser(id) {
      const browser = BROWSERS.find((b) => b.id === id), path = browser && browserPath(browser);
      if (!path) throw new Error('Browser not found');
      // A profile of its own: the certificate exception and the proxy never reach the user's normal browser.
      await launch(path, [`--user-data-dir=${at(`browser-${id}`)}`, `--proxy-server=http://127.0.0.1:${relays[browser.name].port}`, '--proxy-bypass-list=<-loopback>',
        `--ignore-certificate-errors-spki-list=${fingerprint}`, '--disable-quic', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', 'about:blank']);
    },
    async openTerminal() {
      if (process.platform === 'darwin') {
        const file = at('NetScope.command');
        writeFileSync(file, terminalScript(terminalEnv));
        chmodSync(file, 0o700);
        return launch('open', ['-a', 'Terminal', file]);
      }
      if (process.platform !== 'win32') throw new Error('Copy the command into your own terminal instead');
      await launch('cmd.exe', ['/c', 'start', '"NetScope"', 'powershell.exe', '-NoExit', '-Command', '"Write-Host NetScope captures what you run in this window."'],
        { env: { ...process.env, ...terminalEnv }, windowsVerbatimArguments: true, windowsHide: true });
    },
    close() {
      for (const relay of Object.values(relays)) relay.close();
    },
  };
}
