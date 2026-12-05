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

async function open(context, user, ok = false, mobile = false) {
  const calls = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const cloud = accounts.get(user) ?? new Map();
  let adMode = 'complete';
  accounts.set(user, cloud);
  await page.exposeBinding('fixtureBridge', (_source, handler, params) => {
    calls.push(handler);
    if (handler === 'SetSupportedHandlers') {
      return { supportedHandlers: ['VKWebAppStorageGet', 'VKWebAppStorageSet',
        'VKWebAppCheckNativeAds', 'VKWebAppShowNativeAds', 'VKWebAppShowBannerAd', 'VKWebAppHideBannerAd'] };
    }
    if (handler === 'VKWebAppGetUserInfo') return { id: user };
    if (handler === 'VKWebAppCheckNativeAds' && adMode === 'no-fill') return { result: false };
    if (handler === 'VKWebAppShowNativeAds' && adMode === 'closed') return { result: false };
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
        vk_language: 'ru', vk_platform: mobile ? 'mobile_android' : 'desktop_web', ...(ok ? { vk_client: 'ok' } : {}) });
      return route.fulfill({ contentType: types.html, body: `
        <body style="margin:0">
        <script>
          addEventListener('message', async event => {
            if (event.origin !== location.origin || !event.data?.handler) return;
            const { handler, params } = event.data;
            const data = await fixtureBridge(handler, params);
            const type = handler === 'SetSupportedHandlers' ? handler : handler + 'Result';
            const response = { type, data: { ...data, request_id: params.request_id } };
            event.source.postMessage(response, event.origin);
            if (handler === 'VKWebAppShowNativeAds') event.source.postMessage(response, event.origin);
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
  return { page, game, menu, snapshot, saved, calls, cloud, adMode(mode) { adMode = mode; } };
}

async function shopFor(device) {
  await device.menu.click();
  await device.game.getByRole('button', { name: 'Магазин монет' }).click();
  const shop = device.game.locator('.coin-shop');
  await shop.waitFor();
  return shop;
}

try {
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await open(contextA, 11);
  await a.game.getByRole('button', { name: /^Пропустить/ }).first().click();
  const start = await a.snapshot();
  const shop = await shopFor(a);
  const reward = shop.locator('[data-shop-focus="ad-small"]');
  a.adMode('no-fill');
  await reward.click();
  await shop.getByRole('status').filter({ hasText: /Видео сейчас недоступно/ }).waitFor();
  assert.deepEqual(await a.snapshot(), start);
  a.adMode('closed');
  await reward.click();
  await shop.getByRole('status').filter({ hasText: /без награды/ }).waitFor();
  assert.deepEqual(await a.snapshot(), start);
  a.adMode('complete');
  const aFrame = a.page.frames().find(frame => frame.parentFrame());
  await aFrame.evaluate(() => {
    const app = document.querySelector('#app');
    window.observedHeights = [app.clientHeight];
    new ResizeObserver(() => window.observedHeights.push(app.clientHeight)).observe(app);
  });
  await reward.evaluate(button => { button.click(); button.click(); });
  await shop.getByRole('status').filter({ hasText: /Начислено/ }).waitFor();
  assert.equal(await reward.isDisabled(), true);
  assert.equal(a.calls.filter(call => call === 'VKWebAppShowNativeAds').length, 2);
  await shop.getByRole('button', { name: 'Закрыть' }).click();
  await a.saved();
  assert.equal(await aFrame.evaluate(() => new Set(window.observedHeights).size), 1);
  const snapshot = await a.snapshot();
  assert.equal(snapshot.state.base.base.game.bank - start.state.base.base.game.bank, 1000);
  assert.ok(a.cloud.has('swfl_save_v1'));
  assert.ok(a.calls.includes('VKWebAppShowNativeAds'));
  assert.ok(!a.calls.includes('VKWebAppShowOrderBox'));
  await contextA.close();

  const contextB = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const b = await open(contextB, 11, false, true);
  assert.deepEqual(await b.snapshot(), snapshot);
  const restoredShop = await shopFor(b);
  assert.equal(await restoredShop.locator('[data-shop-focus="ad-small"]').isDisabled(), true);
  assert.ok(!b.calls.includes('VKWebAppShowNativeAds'));
  assert.ok(!b.calls.includes('VKWebAppStorageSet'));
  const frame = b.page.frames().find(frame => frame.parentFrame());
  await frame.evaluate(() => localStorage.clear());
  await b.page.reload();
  await b.menu.waitFor();
  assert.deepEqual(await b.snapshot(), snapshot);
  await b.page.close();

  const other = await open(contextB, 22, false, true);
  assert.equal(await other.snapshot(), null);
  await other.game.getByRole('button', { name: /^Пропустить/ }).first().click();
  await other.saved();
  assert.notDeepEqual(other.cloud, a.cloud);
  assert.equal((await other.snapshot()).state.base.base.game.bank, start.state.base.base.game.bank);
  const mobileShop = await shopFor(other);
  await mobileShop.locator('[data-shop-focus="ad-small"]').tap();
  await mobileShop.getByRole('status').filter({ hasText: /Начислено/ }).waitFor();
  assert.equal((await other.snapshot()).state.base.base.game.bank, 1000);
  assert.equal(other.calls.filter(call => call === 'VKWebAppShowNativeAds').length, 1);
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
  console.log('VK DEV browser QA passed: desktop no-fill and closed, duplicate callbacks and clicks, mobile reward, weekly limit across clean contexts, exact snapshots, local data removal, separate VK and OK profiles.');
} finally {
  await browser.close();
}
