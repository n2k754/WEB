// Construit l'app dans ../docs (servie par GitHub Pages).
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';

const out = new URL('../docs/', import.meta.url).pathname;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('public', out, { recursive: true });

const version = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
await esbuild.build({
  entryPoints: ['src/main.js'],
  bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15'],
  outfile: out + 'app.js',
  define: { global: 'globalThis', 'process.env.NODE_DEBUG': 'false', __APP_VERSION__: JSON.stringify(version) },
  inject: ['src/shims.js'],
  logLevel: 'info',
});

writeFileSync(out + 'sw.js', readFileSync(out + 'sw.js', 'utf8').replace('__VERSION__', version));
writeFileSync(out + '.nojekyll', '');
writeFileSync(out + 'version.json', JSON.stringify({ version }));
writeFileSync(out + 'index.html', readFileSync(out + 'index.html', 'utf8').replace('__VERSION__', version));
console.log('docs/ prêt, version', version);
