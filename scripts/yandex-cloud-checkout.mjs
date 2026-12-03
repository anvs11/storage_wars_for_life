import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.STAGE22_PLAYWRIGHT_PATH ?? 'playwright');
const release = process.env.YANDEX_CLOUD_RELEASE === '1';
const dist = resolve(process.env.YANDEX_CLOUD_DIST ?? (release ? 'dist' : 'dist-standalone/yandex-cloud-tst'));
const origin = 'https://yandex-checkout.test';
const profile = new Map();
const pending = new Map();
let failWrite = true;
let sequence = 0;
const consumed = [];
const errors = [];
const cloudCalls = [];
const browser = await chromium.launch({ channel: process.env.STAGE22_BROWSER_CHANNEL ?? 'msedge' });
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' };

async function enter(account, width = 1280, height = 720) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.exposeBinding('fixtureSdk', async (_origin, operation, value) => {
    cloudCalls.push(operation);
    if (operation === 'read') return profile.get(account) ?? {};
    if (operation === 'pending') return pending.get(account) ?? [];
    if (operation === 'write') {
      assert.equal(value.flush, true);
      const snapshot = JSON.parse(Object.values(value.data)[0]);
      if (failWrite && snapshot.state.receipts?.length) {
        failWrite = false;
        throw Error('Simulated offline write');
      }
      profile.set(account, value.data);
      return;
    }
    if (operation === 'buy') {
      assert.notEqual(value.id, 'remove_forced_ads');
      const purchase = { productID: value.id, developerPayload: value.developerPayload, purchaseToken: String(++sequence) };
      pending.set(account, [...(pending.get(account) ?? []), purchase]);
      return purchase;
    }
    if (operation === 'consume') {
      const snapshot = JSON.parse(Object.values(profile.get(account))[0]);
      assert.ok(snapshot.state.receipts.some(receipt => receipt.purchaseToken === value));
      consumed.push(value);
      pending.set(account, pending.get(account).filter(purchase => purchase.purchaseToken !== value));
      return;
    }
    throw Error('Unexpected SDK fixture call');
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/sdk.js') return route.fulfill({ contentType: types.js, body: `
      window.YaGames = { init: async () => ({
        environment: { i18n: { lang: 'en' } },
        adv: { showRewardedVideo: ({ callbacks }) => {
          callbacks.onOpen();
          if (window.reviewAd === 'complete') {
            callbacks.onRewarded();
            callbacks.onRewarded();
          }
          callbacks.onClose(window.reviewAd === 'complete');
        } },
        getPlayer: async () => ({
          isAuthorized: () => true, getUniqueID: () => ${JSON.stringify(account)},
          getData: () => fixtureSdk('read'), setData: (data, flush) => fixtureSdk('write', { data, flush })
        }),
        getPayments: async ({ signed }) => {
          if (signed) throw Error('Expected the unsigned SDK');
          return {
            purchase: item => fixtureSdk('buy', item),
            getPurchases: () => fixtureSdk('pending'),
            consumePurchase: token => fixtureSdk('consume', token),
            getCatalog: async () => Object.entries({coins_25000:49, coins_70000:119, coins_150000:219,
              review_protection_7d:39, remove_forced_ads:89}).map(([id, value]) => ({
                id, price: value + ' TST', priceValue: String(value), priceCurrencyCode: 'TST'
              }))
          };
        }
      }) };
    ` });
    const file = resolve(dist, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(dist + sep)) return route.abort();
    const body = await readFile(file).catch(() => null);
    return body ? route.fulfill({ body, contentType: types[file.split('.').at(-1)] }) : route.fulfill({ status: 404 });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  const menu = page.locator('.game-menu summary');
  await menu.waitFor();
  const skip = page.getByRole('button', { name: /^Skip/ }).first();
  if (await skip.isVisible()) await skip.click();
  await menu.click();
  await page.getByRole('button', { name: 'Coin shop', exact: true }).click();
  const shop = page.locator('dialog.coin-shop');
  await shop.waitFor();
  if (!release) await shop.locator('[data-shop-focus=coins_25000]').waitFor();
  return { shop, page };
}

try {
  if (release) {
    const { shop } = await enter('release-test');
    assert.equal(await shop.locator('[data-shop-focus^=coins_], [data-shop-focus=review_protection_7d]').count(), 0);
    assert.equal(await shop.locator('[data-shop-focus=remove_forced_ads]').count(), 0);
    assert.deepEqual(cloudCalls, []);
    assert.deepEqual(errors, []);
    console.log('Yandex release fixture: no payment or cloud requests and no test catalog on the production build.');
  } else {
  const { shop } = await enter('test-a');
  const bank = shop.locator('.coin-shop__bank');
  await shop.locator('[data-shop-focus=coins_25000]').click();
  await shop.getByText('Cloud save unavailable. Retry syncing.').waitFor();
  assert.equal(consumed.length, 0);
  assert.equal(pending.get('test-a').length, 1);
  assert.match(await bank.innerText(), /0 ₽/);
  await shop.getByRole('button', { name: 'Restore purchases' }).click();
  await bank.filter({ hasText: /25\s000 ₽/ }).waitFor().catch(async error => {
    throw Error(`Retry left ${await bank.innerText()}, status ${await shop.getByRole('status').innerText()}, calls ${cloudCalls.join(', ')}`, { cause: error });
  });
  assert.equal(consumed.length, 1);
  assert.equal(pending.get('test-a').length, 0);
  for (const id of ['coins_70000', 'coins_150000', 'review_protection_7d']) {
    await shop.locator('[data-shop-focus=' + id + ']').click();
    await shop.getByText('Purchase saved.').waitFor();
  }
  assert.equal(await shop.locator('[data-shop-focus=remove_forced_ads]').count(), 0);
  assert.equal(await shop.locator('[data-shop-focus=review_protection_7d]').isDisabled(), true);
  const [key, value] = Object.entries(profile.get('test-a'))[0];
  const earned = JSON.parse(value);
  earned.state.base.reviews = [
    { buyer: 'Иван', item: 'Лампа', stars: 1, text: 'Не работает.' },
    { buyer: 'Лена', item: 'Тиски', stars: 4, text: 'Всё хорошо.' },
  ];
  profile.set('test-a', { [key]: JSON.stringify(earned) });
  const second = await enter('test-a', 932, 430);
  await second.shop.locator('.coin-shop__bank').filter({ hasText: /245\s000 ₽/ }).waitFor();
  assert.equal(await second.shop.locator('[data-shop-focus=review_protection_7d]').isDisabled(), true);
  await second.shop.locator('[data-shop-focus=close]').click();
  await second.page.locator('.game-phone-trigger').click();
  await second.page.locator('[data-phone-key=profile-header]').click();
  const negative = second.page.locator('[data-phone-key=review-0]');
  assert.equal(await second.page.locator('[data-phone-key=review-1]').count(), 0);
  await negative.click();
  await second.page.getByText('Video ended. Your rating stayed the same.').waitFor();
  await second.page.evaluate(() => { window.reviewAd = 'complete'; });
  await negative.click();
  await negative.waitFor({ state: 'detached' });
  const local = await second.page.evaluate(() =>
    JSON.parse(localStorage.getItem('yandex-cloud-tst:test-a:storage-wars.stage2')).state);
  assert.equal(local.reviewAllowance.count, 1);
  assert.equal(local.base.reviews.filter(review => review.excluded).length, 1);
  const { shop: other } = await enter('test-b');
  assert.match(await other.locator('.coin-shop__bank').innerText(), /\b0 ₽/);
  assert.equal(consumed.length, 4);
  assert.deepEqual(errors, []);
  console.log('Yandex TST SDK fixture: four products, failed flush, retry, token consumption, account isolation, a second browser context and rewarded reviews passed.');
  }
} finally {
  await browser.close();
}
