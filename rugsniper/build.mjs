// Construit l'app dans ../docs (servie par GitHub Pages).
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';

const out = new URL('../docs/', import.meta.url).pathname;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('public', out, { recursive: true });

await esbuild.build({
  entryPoints: ['src/main.js'],
  bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15'],
  outfile: out + 'app.js',
  define: { global: 'globalThis', 'process.env.NODE_DEBUG': 'false' },
  inject: ['src/shims.js'],
  logLevel: 'info',
});

const version = Date.now().toString(36);
writeFileSync(out + 'sw.js', readFileSync(out + 'sw.js', 'utf8').replace('__VERSION__', version));
writeFileSync(out + '.nojekyll', '');
console.log('docs/ prêt, version', version);
