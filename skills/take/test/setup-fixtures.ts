import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const tool = fileURLToPath(new URL('..', import.meta.url));
const modules = path.join(tool, 'node_modules');

const script = (...lines: string[]) => ['#!/bin/sh', ...lines, ''].join('\n');

export const FFMPEG = {
  good: script('echo "ffmpeg version 7.1.1 Copyright (c) the FFmpeg developers" >&2', 'echo " V....D libx264  libx264 H.264"'),
  own: script('echo "ffmpeg version 6.0 Copyright (c) the FFmpeg developers" >&2', 'echo " V....D libx264  libx264 H.264"'),
  old: script('echo "ffmpeg version 4.4.2-0ubuntu0.22.04.1 Copyright (c) the FFmpeg developers" >&2', `echo "Unrecognized option 'fps_mode'." >&2`, 'exit 1'),
  noH264: script('echo "ffmpeg version 7.0 Copyright (c) the FFmpeg developers" >&2', 'echo " V....D libopenh264  OpenH264"'),
  broken: script('echo "dyld: Library not loaded: libx264.dylib" >&2', 'exit 134'),
};
const FFPROBE = script('echo "ffprobe version 4.4.1 Copyright (c) the FFmpeg developers"');

interface Ran {
  status: number;
  out: string;
}

const STAND_INS = {
  oldNode: "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '20.11.0' } })",
  noChrome: "import fs from 'node:fs'; const real = fs.existsSync; fs.existsSync = (file) => !/Google Chrome\\.app|opt\\/google\\/chrome/.test(String(file)) && real(file)",
};

export function node(args: string[], env: NodeJS.ProcessEnv = process.env, standIn?: keyof typeof STAND_INS): Promise<Ran> {
  const preload = standIn && { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(STAND_INS[standIn])}` };
  return new Promise((done) => {
    execFile(process.execPath, args, { env: { ...env, ...preload } }, (error, stdout, stderr) => done({ status: error ? Number(error.code) : 0, out: stdout + stderr }));
  });
}

export async function fakeChromium(env: NodeJS.ProcessEnv, body: string) {
  const { out } = await node(['--input-type=module', '-e', `import { chromium } from ${JSON.stringify(pathToFileURL(path.join(modules, 'playwright', 'index.mjs')))}; console.log(chromium.executablePath())`], env);
  fakeTool(path.dirname(out.trim()), path.basename(out.trim()), script(body));
}

export function fakeTool(folder: string, name: string, body: string) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), body, { mode: 0o755 });
}

export function takeInstall() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'take-install-')));
  const home = path.join(dir, 'take');
  const packages = path.join(home, 'node_modules');
  for (const f of ['bin', 'src', 'themes', 'package.json']) fs.cpSync(path.join(tool, f), path.join(home, f), { recursive: true });
  fs.mkdirSync(packages);
  for (const name of fs.readdirSync(modules)) if (!['ffmpeg-static', '@ffprobe-installer'].includes(name)) fs.symlinkSync(path.join(fs.realpathSync(modules), name), path.join(packages, name));
  for (const f of ['index.js', 'install.js', 'package.json']) fs.cpSync(path.join(modules, 'ffmpeg-static', f), path.join(packages, 'ffmpeg-static', f));
  const ffprobe = path.join(packages, '@ffprobe-installer', 'ffprobe');
  fakeTool(ffprobe, 'ffprobe', FFPROBE);
  fs.writeFileSync(path.join(ffprobe, 'index.js'), "module.exports = { path: require('node:path').join(__dirname, 'ffprobe') };\n");
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const env: NodeJS.ProcessEnv = { PATH: bin, HOME: path.join(dir, 'home'), PLAYWRIGHT_BROWSERS_PATH: path.join(dir, 'browsers'), CI: '1' };
  return {
    home,
    bin,
    env,
    ownFfmpeg: path.join(packages, 'ffmpeg-static', 'ffmpeg'),
    run: (file: string, args: string[] = [], more: NodeJS.ProcessEnv = {}) => node([path.join(home, file), ...args], { ...env, ...more }, 'noChrome'),
    remove: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export async function downloads(answer: (res: http.ServerResponse, file: Buffer) => void) {
  const file = gzipSync(FFMPEG.own);
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url ?? '');
    if (/\.gz$/.test(req.url ?? '')) answer(res, file);
    else res.writeHead(/\.zip$/.test(req.url ?? '') ? 404 : 200).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    asked,
    env: { FFMPEG_BINARIES_URL: address, PLAYWRIGHT_DOWNLOAD_HOST: address },
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

export async function selfSignedSite(body: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-cert-'));
  const [key, cert] = ['key.pem', 'cert.pem'].map((name) => path.join(dir, name));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(body));
  fs.rmSync(dir, { recursive: true, force: true });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `https://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
