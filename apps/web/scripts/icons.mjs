// Genera los íconos PNG de la PWA a partir de los SVG de public/icons, hechos con el logo
// oficial de Go-SCM (public/brand). Los tamaños chicos usan solo el "GO" (favicon.svg).
// Uso: pnpm --filter @go-track/web icons
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';

const dir = new URL('../public/icons/', import.meta.url);
const svg = (name) => readFile(new URL(name, dir));

const outputs = [
  ['icon.svg', 'icon-192.png', 192],
  ['icon.svg', 'icon-512.png', 512],
  ['favicon.svg', 'favicon-32.png', 32],
  ['favicon.svg', '../../src/app/icon.png', 32],
  ['maskable.svg', '../../src/app/apple-icon.png', 180],
  ['maskable.svg', 'maskable-512.png', 512],
  ['maskable.svg', 'apple-touch-icon.png', 180],
  ['badge.svg', 'badge-96.png', 96],
];

for (const [source, target, size] of outputs) {
  await sharp(await svg(source), { density: 384 })
    .resize(size, size)
    .png()
    .toFile(new URL(target, dir).pathname);
  console.log(`${target} (${size}px)`);
}
