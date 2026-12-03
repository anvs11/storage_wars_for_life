import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.STAGE22_PLAYWRIGHT_PATH ?? 'playwright');
const dist = resolve(process.env.STAGE22_VK_DIST ?? 'dist-vk');
const origin = 'https://stage22.test';
const allowOkPacks = process.env.STAGE22_OK_PACKS === '1';
const allowVkPacks = process.env.STAGE22_VK_PACKS === '1';
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' };
const browser = await chromium.launch({ channel: process.env.STAGE22_BROWSER_CHANNEL ?? 'msedge' });

try {
  const context = await browser.newContext();
  const blocked = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      blocked.push(url.origin);
      return route.abort();
    }
    if (url.pathname === '/container') {
      const search = new URLSearchParams({ vk_app_id: '140', vk_user_id: url.searchParams.get('user') || '1',
        vk_language: url.searchParams.get('lang') || 'en', vk_platform: url.searchParams.get('client') || 'desktop_web' });
      if (url.searchParams.has('ok')) search.set('vk_client', 'ok');
      return route.fulfill({ contentType: types.html, body: `
        <body style="margin:0"><iframe style="width:100vw;height:100vh;border:0;display:block" src="/?${search}"></iframe>
        <script>
          window.calls = [];
          window.ad = 'complete';
          addEventListener('message', event => {
            if (event.origin !== location.origin || !event.data?.handler) return;
            const { handler, params } = event.data;
            calls.push(handler + ':' + (params.ad_format || ''));
            let data = { result: true };
            let type = handler + 'Result';
            if (handler === 'SetSupportedHandlers') {
              data = { supportedHandlers: ['VKWebAppCheckNativeAds', 'VKWebAppShowNativeAds',
                'VKWebAppShowBannerAd', 'VKWebAppHideBannerAd', 'VKWebAppShowOrderBox'] };
              type = handler;
            }
            if (handler === 'VKWebAppCheckNativeAds' && ad === 'no-fill') data.result = false;
            if (handler === 'VKWebAppShowNativeAds' && ad === 'closed') data.result = false;
            if (handler === 'VKWebAppShowNativeAds' && ad === 'error') {
              type = handler + 'Failed';
              data = { error_type: 'client_error', error_data: { error_code: 1 } };
            }
            if (handler === 'VKWebAppShowBannerAd' || handler === 'VKWebAppHideBannerAd') {
              document.querySelector('iframe').style.height = handler === 'VKWebAppShowBannerAd'
                ? 'calc(100vh - 48px)' : '100vh';
            }
            const message = { type, data: { ...data, request_id: params.request_id } };
            const respond = () => {
              event.source.postMessage(message, event.origin);
              if (handler === 'VKWebAppShowNativeAds') event.source.postMessage(message, event.origin);
            };
            if (handler === 'VKWebAppShowNativeAds' && ad === 'silent') {
              window.finishAd = respond;
              return;
            }
            if (handler === 'VKWebAppShowNativeAds' && params.ad_format === 'interstitial') window.finishAd = respond;
            else respond();
          });
        </script>` });
    }
    const file = resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(dist + sep)) return route.abort();
    const body = await readFile(file).catch(() => null);
    return body ? route.fulfill({ body, contentType: types[file.split('.').at(-1)] }) : route.fulfill({ status: 404 });
  });
  const page = await context.newPage();
  await page.clock.install();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const game = page.frameLocator('iframe');
  const shop = game.locator('.coin-shop');
  const bid = id => shop.locator('[data-shop-focus="ad-' + id + '"]');
  const bank = () => shop.locator('.coin-shop__bank').textContent().then(text => Number(text.replace(/\D/g, '')));
  async function openShop() {
    await game.locator('.game-menu summary').click();
    await game.getByRole('button', { name: /^(Coin shop|Магазин монет)$/ }).click();
    await shop.waitFor();
  }
  async function open(query) {
    await page.goto(origin + '/container?' + query);
    const skip = game.getByRole('button', { name: /^(Skip|Пропустить)/ }).first();
    await game.locator('.game-menu summary').waitFor();
    if (await skip.isVisible()) await skip.click();
    await openShop();
  }
  async function watch(id, ad = 'complete') {
    await page.evaluate(value => { window.ad = value; }, ad);
    await bid(id).click();
    await shop.getByRole('status').filter({ hasText: /./ }).waitFor();
    assert.equal(await bid(id).isEnabled(), true);
  }
  const progress = id => bid(id).locator('..').locator('progress').evaluate(node => node.value);
  async function reviewsFor(key, ok = false) {
    const frame = page.frames().find(frame => frame.parentFrame());
    await frame.evaluate(saveKey => {
      const snapshot = JSON.parse(localStorage.getItem(saveKey));
      snapshot.state.base.reviews = [
        { buyer: 'Иван', item: 'Лампа', stars: 1, text: 'Не работает.' },
        { buyer: 'Лена', item: 'Тиски', stars: 3, text: 'Сломались.' },
        { buyer: 'Олег', item: 'Велосипед', stars: 4, text: 'Всё хорошо.' },
      ];
      localStorage.setItem(saveKey, JSON.stringify(snapshot));
    }, key);
    await page.reload();
    await game.locator('.game-phone-trigger').click();
    await game.locator('[data-phone-key=profile-header]').click();
    const first = game.locator('[data-phone-key=review-0]');
    const second = game.locator('[data-phone-key=review-1]');
    assert.equal(await game.locator('[data-phone-key=review-2]').count(), 0);
    if (ok) await page.clock.setFixedTime(await page.evaluate(() => Date.now()) + 31_000);
    await page.evaluate(() => { window.ad = 'closed'; });
    await first.click();
    await game.getByText(/Просмотр завершён без изменения рейтинга|your rating stayed the same/i).waitFor();
    assert.equal(await first.isEnabled(), true);
    await page.evaluate(() => { window.ad = 'complete'; });
    const currentFrame = page.frames().find(frame => frame.parentFrame());
    await currentFrame.evaluate(saveKey => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === saveKey) {
          Storage.prototype.setItem = setItem;
          throw Error('QA: simulate a single failed review save');
        }
        return setItem.call(this, name, value);
      };
    }, key);
    await first.click();
    const retry = first.filter({ hasText: /Повторить исключение отзыва|Retry hiding the review/i });
    await retry.waitFor();
    const shows = await page.evaluate(() => window.calls.filter(call => call === 'VKWebAppShowNativeAds:reward').length);
    await retry.click();
    await first.waitFor({ state: 'detached' });
    assert.equal(await second.isEnabled(), true);
    assert.equal(await page.evaluate(() => window.calls.filter(call => call === 'VKWebAppShowNativeAds:reward').length), shows);
    await page.reload();
    await game.locator('.game-phone-trigger').waitFor();
    const saved = await page.frames().find(frame => frame.parentFrame()).evaluate(saveKey =>
      JSON.parse(localStorage.getItem(saveKey)).state, key);
    assert.equal(saved.reviewAllowance.count, 1);
    assert.equal(saved.base.reviews.filter(review => review.excluded).length, 1);
    assert.deepEqual(saved.adPacks, { small: 0, medium: 0, large: 0 });
  }

  await page.setViewportSize({ width: 1280, height: 720 });
  await open('user=1');
  assert.equal(await bank(), 0);
  await watch('small', 'no-fill');
  await watch('small', 'closed');
  await watch('small', 'error');
  assert.equal(await bank(), 0);
  assert.equal(await bid('medium').isEnabled(), allowVkPacks);
  assert.equal(await bid('large').isEnabled(), allowVkPacks);
  if (allowVkPacks) {
    await watch('medium');
    await watch('large');
    assert.equal(await progress('medium'), 1);
    assert.equal(await progress('large'), 1);
    assert.equal(await bank(), 0);
    await page.reload();
    await openShop();
    assert.equal(await progress('medium'), 1);
    assert.equal(await progress('large'), 1);
    await watch('medium');
    assert.equal(await progress('medium'), 2);
    assert.equal(await bank(), 0);
    await watch('medium');
    assert.equal(await bank(), 5000);
    assert.equal(await progress('medium'), 0);
    for (let count = 2; count <= 5; count += 1) {
      await watch('large');
      assert.equal(await bank(), count < 5 ? 5000 : 15000);
      assert.equal(await progress('large'), count % 5);
    }
  }
  const earnedFromCumulative = allowVkPacks ? 15000 : 0;
  await watch('small');
  assert.equal(await bank(), earnedFromCumulative + 1000);
  const mainFrame = page.frames().find(frame => frame.parentFrame());
  const saveInfo = await mainFrame.evaluate(() => {
    const key = 'stage22:vk:140:1:storage-wars.stage2';
    const bytes = new TextEncoder().encode(localStorage.getItem(key)).length;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        Storage.prototype.setItem = setItem;
        throw new Error('QA: simulate a single failed write');
      }
      return setItem.call(this, name, value);
    };
    return bytes;
  });
  await watch('small');
  assert.equal(await bank(), earnedFromCumulative + 1000);
  assert.match(await bid('small').innerText(), /save/i);
  const shownBeforeRetry = await page.evaluate(() => window.calls.filter(call => call === 'VKWebAppShowNativeAds:reward').length);
  await watch('small');
  assert.equal(await bank(), earnedFromCumulative + 2000);
  assert.equal(await page.evaluate(() => window.calls.filter(call => call === 'VKWebAppShowNativeAds:reward').length),
    shownBeforeRetry, 'Saving an already confirmed reward does not open another ad');
  assert.ok(!(await page.evaluate(() => window.calls)).some(call => /OrderBox|GetLaunchParams/.test(call)));
  await shop.locator('[data-shop-focus=close]').click();
  const toAuctions = game.locator('[data-screen-focus=auctions]');
  const toYard = game.getByRole('button', { name: /To the yard|Return home/i });
  if (!(await toAuctions.isVisible()) && await toYard.isVisible()) await toYard.click();
  await toAuctions.click();
  await page.waitForFunction(() => document.querySelector('iframe').getBoundingClientRect().height === innerHeight - 48);
  await toYard.click();
  await page.waitForFunction(() => document.querySelector('iframe').getBoundingClientRect().height === innerHeight);
  await page.clock.setFixedTime(Date.now() + 120_000);
  for (let period = 0; period < 3; period += 1) await game.getByRole('button', { name: /^Wait / }).click();
  await game.locator('[data-screen-focus=rest]').click();
  const wake = game.locator('[data-screen-focus=wake-up]');
  await game.locator('#app[inert]').waitFor();
  await page.waitForFunction(() => typeof window.finishAd === 'function');
  await page.evaluate(() => window.finishAd());
  await wake.click();
  await wake.waitFor({ state: 'detached' });
  await page.clock.setFixedTime(Date.now());

  await page.setViewportSize({ width: 932, height: 430 });
  await open('user=1&ok&client=mobile_android&lang=ru');
  assert.equal(await bank(), 0, 'OK shares no save with VK for identical app and user IDs');
  assert.equal(await bid('medium').isEnabled(), allowOkPacks);
  assert.equal(await bid('large').isEnabled(), allowOkPacks);
  await watch('small');
  assert.equal(await bank(), 0, 'No ad in the first 30 seconds');
  await page.clock.setFixedTime(Date.now() + 31_000);
  await watch('small');
  assert.equal(await bank(), 1000);
  if (allowOkPacks) {
    for (const [id, count] of [['medium', 3], ['large', 5]]) {
      for (let i = 0; i < count; i += 1) await watch(id);
    }
    assert.equal(await bank(), 16000);
  }
  assert.equal(await shop.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
  await reviewsFor('stage22:ok:140:1:storage-wars.stage2', true);
  await open('user=1&ok&client=mobile_iphone');
  assert.equal(await bid('small').isDisabled(), true);
  await page.setViewportSize({ width: 667, height: 375 });
  await open('user=2');
  assert.equal(await bank(), 0, 'Another VK account starts with its own profile');
  assert.equal(await shop.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
  await page.evaluate(() => { window.ad = 'silent'; });
  await bid('small').click();
  await page.waitForFunction(() => typeof window.finishAd === 'function');
  await game.locator('#app[inert]').waitFor();
  await page.clock.fastForward(121_000);
  await game.locator('#app[inert]').waitFor({ state: 'detached' });
  await shop.getByRole('status').filter({ hasText: 'Video unavailable right now.' }).waitFor();
  await page.evaluate(() => window.finishAd());
  assert.equal(await bank(), 0, 'A response after the timeout cannot grant money');
  await watch('small');
  assert.equal(await bank(), 1000);
  await reviewsFor('stage22:vk:140:2:storage-wars.stage2');
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
  console.log(`VK 1280×720 and 667×375, OK 932×430 Android/iOS Bridge fixtures: ad packs, saves, write retry, isolation, banner, night pause and ad timeout passed. Sample save: ${saveInfo} bytes.`);
} finally {
  await browser.close();
}
