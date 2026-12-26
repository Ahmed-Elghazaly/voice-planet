import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { growWorld } from '../src/app/pipeline';
import { encodeWav } from '../src/audio/wav';
import { DEMO_SENTENCES, DEMO_VOICES, speak } from '../src/demo/voice';
import { fixtureClip } from './fixtures';

const outside: string[] = [];
const problems: string[] = [];

test.beforeEach(({ page }) => {
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol))
      outside.push(r.url());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
});

test.afterEach(() => {
  expect(outside, 'requests to other sites').toEqual([]);
  expect(problems, 'errors on the page').toEqual([]);
  outside.length = 0;
  problems.length = 0;
});

async function idle(page: Page): Promise<void> {
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'idle');
}

const code = (page: Page, id: string): Promise<string> =>
  page.locator(id).evaluate((el) => el.textContent.replace(/\s/g, ''));

test('the start screen grows the same planet the unit tests compute, byte for byte', async ({ page }) => {
  await page.goto('/');
  await idle(page);
  const expected = growWorld(speak(DEMO_SENTENCES[0]!, DEMO_VOICES[0]!).clip);
  await expect(page.locator('#planet-name')).toHaveText(expected.traits.name);
  expect(await code(page, '#recording-code')).toBe(expected.analysis.fingerprint);
  // The geometry hash covers every vertex position, colour and growth time.
  expect(await code(page, '#planet-code')).toBe(expected.mesh.code);
  await expect(page.locator('.fact')).toHaveCount(11);
  await expect(page.locator('#status')).toContainText('demo voice');
});

test('a typed question is spoken, grows while it plays, and gets rings', async ({ page }) => {
  await page.goto('/');
  await idle(page);
  await page.fill('#demo-text', 'Hello there, stranger. Are you ready to see your world?');
  await page.click('label[for=voice-lyra]');
  await page.click('#speak');
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'playing');
  await idle(page);
  await expect(page.locator('[data-fact=rings] .fact-value')).toHaveText('Yes');
  // Three phrases (split at the comma and the full stop): two moons.
  await expect(page.locator('[data-fact=moons] .fact-value')).toHaveText('2');
  await expect(page.locator('[data-fact=ocean] .fact-because')).toContainText('paused 2 times');
  await expect(page.locator('#planet-source')).toContainText('Lyra');
});

test('opening a WAV regrows exactly the planet computed from that file, and saves it back unchanged', async ({
  page,
}) => {
  const clip = fixtureClip();
  const wav = Buffer.from(encodeWav(clip));
  const expected = growWorld(clip);
  await page.goto('/');
  await idle(page);
  await page.setInputFiles('#file', { name: 'speech.wav', mimeType: 'audio/wav', buffer: wav });
  await idle(page);
  await expect(page.locator('#planet-source')).toContainText('speech.wav');
  expect(await code(page, '#recording-code')).toBe(expected.analysis.fingerprint);
  expect(await code(page, '#planet-code')).toBe(expected.mesh.code);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-wav')]);
  const saved = readFileSync(await download.path());
  expect(saved.equals(wav)).toBe(true);

  // A second time, the same.
  await page.setInputFiles('#file', { name: 'again.wav', mimeType: 'audio/wav', buffer: saved });
  await idle(page);
  expect(await code(page, '#planet-code')).toBe(expected.mesh.code);
});

test('saves a picture, a 3D model and the data', async ({ page }) => {
  await page.goto('/');
  await idle(page);
  const save = async (id: string): Promise<{ name: string; bytes: Buffer }> => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(id)]);
    return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
  };
  const png = await save('#save-png');
  expect(png.name).toMatch(/^worldsong-.+-[0-9a-f]{8}\.png$/);
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG');
  const glb = await save('#save-glb');
  expect(glb.bytes.subarray(0, 4).toString()).toBe('glTF');
  expect(glb.bytes.length).toBeGreaterThan(1_000_000);
  const json = JSON.parse((await save('#save-json')).bytes.toString()) as { app: string; traits: unknown[] };
  expect(json.app).toBe('Worldsong');
  expect(json.traits).toHaveLength(11);
});

test('records from the microphone and grows a planet from it', async ({ page }) => {
  await page.goto('/');
  await idle(page);
  await page.click('#record');
  await expect(page.locator('#recording')).toBeVisible();
  await expect(page.locator('#recording-time')).not.toHaveText('0.0');
  await page.waitForTimeout(7000);
  await page.click('#stop');
  await expect(page.locator('#planet-source')).toContainText('Your voice', { timeout: 60_000 });
  await idle(page);
  // The fake microphone plays the "Mist" voice (about 165 Hz).
  const land = await page.locator('[data-fact=land] .fact-because').textContent();
  const hz = Number(/(\d+) Hz/.exec(land ?? '')?.[1]);
  expect(hz).toBeGreaterThan(130);
  expect(hz).toBeLessThan(200);
});

test('inside a frame that forbids the microphone, it explains and offers the demo', async ({ page }) => {
  // A host page that embeds Worldsong in a frame whose policy denies the
  // microphone, as sandboxed previews do.
  await page.route('**/embed-test.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe src="/" allow="microphone 'none'" style="width:1200px;height:800px"></iframe>`,
    }),
  );
  await page.goto('/embed-test.html');
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('#app')).toHaveAttribute('data-state', 'idle');
  await frame.locator('#record').click();
  await expect(frame.locator('.toast-error')).toContainText('frame that doesn’t allow the microphone');
  await expect(frame.locator('#recording')).toBeHidden();
});

test('works on a phone-sized screen without sideways scrolling', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-state', 'idle');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.locator('#record')).toBeVisible();
  await context.close();
});

test('keyboard: ? opens the help, T jumps to the sentence box', async ({ page }) => {
  await page.goto('/');
  await idle(page);
  await page.keyboard.press('Shift+?');
  await expect(page.locator('#help')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#help')).toBeHidden();
  await page.keyboard.press('t');
  await expect(page.locator('#demo-text')).toBeFocused();
});

test('explains silent and unreadable files', async ({ page }) => {
  await page.goto('/');
  await idle(page);
  const silent = Buffer.from(encodeWav({ sampleRate: 16000, samples: new Int16Array(32000) }));
  await page.setInputFiles('#file', { name: 'silence.wav', mimeType: 'audio/wav', buffer: silent });
  await expect(page.locator('.toast-error').first()).toContainText('silent');
  await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('.toast-error').last()).toContainText('couldn’t be read');
});
