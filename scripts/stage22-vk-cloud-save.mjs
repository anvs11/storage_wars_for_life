import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.STAGE22_PLAYWRIGHT_PATH ?? 'playwright');
const dist = resolve(process.env.STAGE22_VK_DIST ?? 'release/vk/cloud-dev-build');
const origin = 'https://vk-cloud-save.test';
const accounts = new Map();
const errors = [];
const externalRequests = [];
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' };
const browser = await chromium.launch({ channel: process.env.STAGE22_BROWSER_CHANNEL ?? 'msedge' });

async function open(context, user, ok = false) {
  const calls = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const cloud = accounts.get(user) ?? new Map();
  accounts.set(user, cloud);
  await page.exposeBinding('fixtureBridge', (_source, handler, params) => {
    calls.push(handler);
    if (handler === 'SetSupportedHandlers') {
      return { supportedHandlers: ['VKWebAppStorageGet', 'VKWebAppStorageSet',
        'VKWebAppCheckNativeAds', 'VKWebAppShowNativeAds', 'VKWebAppShowBannerAd', 'VKWebAppHideBannerAd'] };
    }
    if (handler === 'VKWebAppGetUserInfo') return { id: user };
    if (handler === 'VKWebAppStorageGet') {
      return { keys: params.keys.map(key => ({ key, value: cloud.get(key) ?? '' })) };
    }
    if (handler === 'VKWebAppStorageSet') {
      assert.ok(params.value.length <= 2048);
      cloud.set(params.key, params.value);
    }
    return { result: true };
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      externalRequests.push(url.origin);
      return route.abort();
    }
    if (url.pathname === '/container') {
      const search = new URLSearchParams({ vk_app_id: '54941002', vk_user_id: String(user),
        vk_language: 'ru', vk_platform: 'desktop_web', ...(ok ? { vk_client: 'ok' } : {}) });
      return route.fulfill({ contentType: types.html, body: `
        <body style="margin:0">
        <script>
          addEventListener('message', async event => {
            if (event.origin !== location.origin || !event.data?.handler) return;
            const { handler, params } = event.data;
            const data = await fixtureBridge(handler, params);
            const type = handler === 'SetSupportedHandlers' ? handler : handler + 'Result';
            event.source.postMessage({ type, data: { ...data, request_id: params.request_id } }, event.origin);
          });
        </script>
        <iframe style="width:100vw;height:100vh;border:0;display:block" src="/?${search}"></iframe>` });
    }
    const file = resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(dist + sep)) return route.abort();
    const body = await readFile(file).catch(() => null);
    return body ? route.fulfill({ body, contentType: types[file.split('.').at(-1)] }) : route.fulfill({ status: 404 });
  });
  await page.goto(origin + '/container');
  const game = page.frameLocator('iframe');
  const menu = game.locator('.game-menu summary');
  await menu.waitFor();
  const snapshot = () => page.frames().find(frame => frame.parentFrame()).evaluate(key =>
    JSON.parse(localStorage.getItem(key)), `stage22:${ok ? 'ok' : 'vk'}:54941002:${user}:storage-wars.stage2`);
  async function saved() {
    await menu.click();
    await game.locator('[data-vk-save]').getByText('Прогресс сохранён в VK', { exact: true }).waitFor();
    await menu.click();
  }
  return { page, game, menu, snapshot, saved, calls, cloud };
}

try {
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await open(contextA, 11);
  await a.game.getByRole('button', { name: /^Пропустить/ }).first().click();
  const start = await a.snapshot();
  await a.menu.click();
  await a.game.getByRole('button', { name: 'Магазин монет' }).click();
  await a.game.locator('[data-shop-focus="ad-small"]').click();
  await a.game.locator('.coin-shop').getByRole('status').filter({ hasText: /Начислено/ }).waitFor();
  await a.game.locator('.coin-shop').getByRole('button', { name: 'Закрыть' }).click();
  await a.saved();
  const snapshot = await a.snapshot();
  assert.equal(snapshot.state.base.base.game.bank - start.state.base.base.game.bank, 1000);
  assert.ok(a.cloud.has('swfl_save_v1'));
  assert.ok(a.calls.includes('VKWebAppShowNativeAds'));
  assert.ok(!a.calls.includes('VKWebAppShowOrderBox'));
  await contextA.close();

  const contextB = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const b = await open(contextB, 11);
  assert.deepEqual(await b.snapshot(), snapshot);
  assert.ok(!b.calls.includes('VKWebAppStorageSet'));
  const frame = b.page.frames().find(frame => frame.parentFrame());
  await frame.evaluate(() => localStorage.clear());
  await b.page.reload();
  await b.menu.waitFor();
  assert.deepEqual(await b.snapshot(), snapshot);
  await b.page.close();

  const other = await open(contextB, 22);
  assert.equal(await other.snapshot(), null);
  await other.game.getByRole('button', { name: /^Пропустить/ }).first().click();
  await other.saved();
  assert.notDeepEqual(other.cloud, a.cloud);
  assert.equal((await other.snapshot()).state.base.base.game.bank, start.state.base.base.game.bank);
  await other.page.close();

  const ok = await open(contextB, 11, true);
  assert.equal(await ok.snapshot(), null);
  await ok.game.getByRole('button', { name: /^Пропустить/ }).first().click();
  assert.equal((await ok.snapshot()).state.base.base.game.bank, start.state.base.base.game.bank);
  assert.ok(ok.calls.every(call => !call.startsWith('VKWebAppStorage')));
  const restored = await open(contextB, 11);
  assert.deepEqual(await restored.snapshot(), snapshot);
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  console.log('VK cloud browser QA passed: two isolated contexts, reward and exact snapshot, local data removal, other VK account, separate OK.');
} finally {
  await browser.close();
}
