/**
 * Records the README's animated screenshots: opens steps in a real browser, captures Chrome's
 * screencast, and turns each clip into an animated WebP. Needs Google Chrome, ffmpeg, Python 3
 * with Pillow, and a running server whose answers are cached (so recording bills nothing):
 *   PORT=8810 GL_BRIDGE_PORT=8812 npm start
 *   PORT=8810 npx tsx scripts/record-media.ts <billing-project> [out-dir]
 * It takes over the canvas of that server, so point it at one nobody is using.
 */
import { chromium, type Browser, type Page } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = `http://127.0.0.1:${process.env.PORT ?? 8800}`;
const project = process.argv[2];
const out = process.argv[3] ?? 'docs/media';
if (!project) throw new Error('Pass the billing project id.');
mkdirSync(out, { recursive: true });
const VIEW = { width: 1440, height: 900 };
const FPS = 12;

/** Packs out-*.png in a folder into one looping animated WebP. Args: folder, output, ms per frame. */
const PACK_WEBP = `
import sys, glob
from PIL import Image
folder, out, ms = sys.argv[1], sys.argv[2], int(sys.argv[3])
frames = [Image.open(f).convert('RGB') for f in sorted(glob.glob(folder + '/out-*.png'))]
frames[0].save(out, save_all=True, append_images=frames[1:], duration=ms, loop=0, quality=72, method=5)
`;

const idle = async (p: Page) => {
  await p.waitForTimeout(400);
  await p.waitForSelector('.canvas-busy', { state: 'detached', timeout: 120_000 });
  await p.waitForTimeout(1500);
};

/** Open the app, connect if asked, and wait for the canvas. */
async function start(page: Page) {
  await page.goto(base);
  await page.waitForTimeout(1500);
  if (await page.locator('.connect').count()) {
    await page.waitForSelector('.project-list', { timeout: 30_000 });
    await page.locator(`.project input[value="${project}"]`).check();
    await page.getByRole('button', { name: 'Open the case' }).click();
  }
  await page.waitForSelector('.desk');
  await page.waitForSelector('.canvas iframe.shown', { timeout: 60_000 });
  // The clips are published: show a stand-in for the billing project's id.
  await page.addStyleTag({ content: `.account .link { font-size: 0 } .account .link::after { content: 'my-gcp-project'; font-size: 14px }` });
  await idle(page);
}

const openStep = async (page: Page, n: number) => {
  await page.locator('.log button').nth(n - 1).click();
  await idle(page);
};

interface Clip {
  name: string;
  /** Crop to the canvas instead of the whole window. */
  canvasOnly?: boolean;
  width: number;
  seconds: number;
  /** Get the page to the moment the clip starts. */
  setup(page: Page): Promise<void>;
  /** What happens on camera; recording runs for `seconds` from its start. */
  act?(page: Page): Promise<void>;
}

const CLIPS: Clip[] = [
  {
    name: 'hero',
    width: 1100,
    seconds: 7,
    setup: async (p) => {
      await openStep(p, 7);
    },
    act: async (p) => {
      await p.waitForTimeout(2500);
      await p.locator('#c-service').selectOption({ index: 1 });
    },
  },
  {
    name: 'step1-fold',
    canvasOnly: true,
    width: 820,
    seconds: 7,
    setup: async (p) => {
      await openStep(p, 1);
      if ((await p.locator('#c-fold').inputValue()) !== 'open') {
        await p.locator('#c-fold').selectOption('open');
        await idle(p);
      }
    },
    act: async (p) => {
      await p.waitForTimeout(800);
      await p.locator('#c-fold').selectOption('folded');
    },
  },
  {
    name: 'step3-cashout',
    canvasOnly: true,
    width: 820,
    seconds: 6,
    // The six transfers fall within an hour, most of them late in it: start recording well into
    // the playback, so the clip shows them appear.
    setup: async (p) => {
      await openStep(p, 3);
      await p.locator('.controls').getByRole('button', { name: /Play the cash-out/ }).click();
      await p.waitForTimeout(7500);
    },
  },
  {
    name: 'step4-trail',
    canvasOnly: true,
    width: 820,
    seconds: 8,
    setup: async (p) => {
      await openStep(p, 4);
      await p.locator('#c-hops').selectOption('3');
      await idle(p);
    },
    act: async (p) => {
      await p.waitForTimeout(800);
      await p.locator('#c-hops').selectOption('6');
    },
  },
  {
    name: 'step2-merge',
    canvasOnly: true,
    width: 820,
    seconds: 6,
    setup: async (p) => {
      await openStep(p, 2);
      if (await p.locator('.controls').getByRole('button', { name: 'Each address', exact: true, pressed: true }).count()) return;
      await p.locator('.controls').getByRole('button', { name: 'Each address', exact: true }).click();
      await idle(p);
    },
    act: async (p) => {
      await p.waitForTimeout(800);
      await p.locator('.controls').getByRole('button', { name: 'Merge by payer', exact: true }).click();
    },
  },
];

/** Frames from Chrome's screencast, with the time each was painted. */
async function screencast(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const frames: { data: string; at: number }[] = [];
  cdp.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ data: f.data, at: f.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: VIEW.width, maxHeight: VIEW.height, everyNthFrame: 1 });
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {});
    return frames;
  };
}

async function record(browser: Browser, clip: Clip) {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  await context.addInitScript(() => localStorage.setItem('ransom-trail-theme', 'dark'));
  const page = await context.newPage();
  await start(page);
  await clip.setup(page);
  const box = clip.canvasOnly ? await page.locator('.canvas').boundingBox() : null;
  const stop = await screencast(page);
  const began = Date.now();
  await clip.act?.(page);
  const left = clip.seconds * 1000 - (Date.now() - began);
  if (left > 0) await page.waitForTimeout(left);
  const frames = await stop();
  await context.close();
  if (frames.length < 2) throw new Error(`Only ${frames.length} frames were captured for ${clip.name}.`);

  // Write the frames with how long each stays on screen, for ffmpeg's concat reader.
  const dir = mkdtempSync(join(tmpdir(), 'rt-frames-'));
  const list: string[] = [];
  frames.forEach((f, i) => {
    const file = join(dir, `${String(i).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    const next = frames[i + 1]?.at ?? f.at + 1 / 12;
    list.push(`file '${file}'`, `duration ${Math.max(0.01, next - f.at).toFixed(3)}`);
  });
  list.push(`file '${join(dir, `${String(frames.length - 1).padStart(5, '0')}.jpg`)}'`);
  writeFileSync(join(dir, 'frames.txt'), list.join('\n'));

  // ffmpeg crops, scales and evens out the frame rate; Pillow packs the frames as animated WebP,
  // which GitHub plays and which is several times smaller than a GIF of the same clip.
  const crop = box ? `crop=${Math.round(box.width)}:${Math.round(box.height)}:${Math.round(box.x)}:${Math.round(box.y)},` : '';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'frames.txt'), '-vf', `${crop}fps=${FPS},scale=${clip.width}:-2:flags=lanczos`, join(dir, 'out-%04d.png')]);
  const webp = join(out, `${clip.name}.webp`);
  execFileSync('python3', ['-I', '-c', PACK_WEBP, dir, webp, String(Math.round(1000 / FPS))]);
  rmSync(dir, { recursive: true, force: true });
  console.log('saved', webp, `(${frames.length} frames)`);
}

const browser = await chromium.launch({ channel: 'chrome' });
const only = process.env.CLIPS?.split(',');
for (const clip of CLIPS) if (!only || only.includes(clip.name)) await record(browser, clip);
await browser.close();
