#!/usr/bin/env node
/**
 * Exports the landing page's pictures of the app (scenes.tsx) to web/src/assets/landing/, each in
 * the dark and the light scheme, at twice the size it is shown at, as WebP. And what the story looks
 * like elsewhere (cards.tsx): the README's pictures, and the card a shared link gets.
 *
 *   node .kubi/landing/export.mjs [name…]
 *
 * Run it when the app's look changes in a way they show. Chrome is the installed one (LINES_CHROME
 * overrides the path), headless; the scenes are served by Vite and talk to nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const CHROME = process.env.LINES_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const QUALITY = 0.92;

/** Where a picture goes, and how many pixels it has for each of the page's. */
function placeOf(name) {
  // Read by crawlers, which want a PNG of one size (og:image in both index.html).
  if (name === 'og') return { ratio: 1, files: { dark: 'web/public/og.png' } };
  const files = (dir) => Object.fromEntries(['dark', 'light'].map((scheme) => [scheme, `${dir}/${name}-${scheme}.webp`]));
  if (name.startsWith('readme-')) return { ratio: name === 'readme-design' ? 1.25 : 2, files: files('docs/assets') };
  // The window is drawn at 0.82 of its size on the page (DayWide.tsx), all others as they are.
  return { ratio: name.startsWith('window-') ? 1.64 : 2, files: files('web/src/assets/landing') };
}

/** WebP by the browser's own encoder. */
const toWebp = async ({ png, quality }) => {
  const picture = new Image();
  picture.src = `data:image/png;base64,${png}`;
  await picture.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
  canvas.getContext('2d').drawImage(picture, 0, 0);
  return canvas.toDataURL('image/webp', quality).split(',')[1];
};

const server = await createServer({ configFile: path.join(HERE, 'vite.config.ts'), logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const open = async (query, ratio) => {
    const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, deviceScaleFactor: ratio });
    page.on('pageerror', (err) => console.error(`${query}: ${err.message}`));
    await page.goto(base + query, { waitUntil: 'networkidle' });
    return page;
  };
  const list = await open('', 1);
  const all = await list.locator('#scenes a').allInnerTexts();
  const names = process.argv.length > 2 ? process.argv.slice(2) : all;
  const unknown = names.filter((name) => !all.includes(name));
  if (unknown.length) throw new Error(`No picture called ${unknown.join(', ')}. There are: ${all.join(', ')}`);
  for (const name of names) {
    const { ratio, files } = placeOf(name);
    for (const [scheme, file] of Object.entries(files)) {
      const page = await open(`?scene=${name}&scheme=${scheme}`, ratio);
      await page.waitForSelector('#scene > *');
      // What turns or fades while it comes up has settled by then.
      await page.waitForTimeout(1500);
      const png = await page.locator('#scene').screenshot({ omitBackground: true, animations: 'disabled' });
      const out = file.endsWith('.png')
        ? png
        : Buffer.from(await list.evaluate(toWebp, { png: png.toString('base64'), quality: QUALITY }), 'base64');
      fs.mkdirSync(path.dirname(path.join(REPO, file)), { recursive: true });
      fs.writeFileSync(path.join(REPO, file), out);
      console.log(`${file}  ${(out.length / 1024).toFixed(0)} kB`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
