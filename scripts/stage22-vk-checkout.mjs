import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.STAGE22_PLAYWRIGHT_PATH ?? 'playwright');
const work = mkdtempSync(join(tmpdir(), 'stage22-browser-payment-'));
const origin = 'https://stage22.test',
  backendSource = 'dist-backend/server.js';
const secret = randomBytes(32).toString('hex'),
  app = '1504',
  tester = '15';
const catalog = ['coins_25000', 'coins_70000', 'coins_150000'].map((id, i) => ({
  id,
  item: 'qa-' + i,
  itemId: i + 1,
  amount: i + 1,
  currency: 'VOTE',
}));
const dist = join(work, 'dist');
const services = [];
async function startBackend(provider) {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((done) => listener.close(done));
  const base = 'http://127.0.0.1:' + port;
  services.push(spawn(process.execPath, [backendSource], {
    env: {
      ...process.env,
      MONETIZATION_PROVIDER: provider,
      MONETIZATION_REALM: 'tst',
      MONETIZATION_HOST: '127.0.0.1',
      MONETIZATION_PORT: String(port),
      MONETIZATION_DB_PATH: join(work, provider + '.sqlite'),
      MONETIZATION_ALLOWED_ORIGINS: origin,
      VK_TST_CHECKOUT: '1',
      VK_TST_PLAYER_IDS: tester,
      VK_TST_CATALOG: JSON.stringify(catalog),
      [provider.toUpperCase() + '_APP_ID']: app,
      [provider.toUpperCase() + '_SIGNING_SECRET']: secret,
    },
    stdio: 'ignore',
  }));
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await fetch(base + '/health').then((response) => response.ok).catch(() => false)) return base;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw Error(`Backend ${provider} did not reach /health`);
}
function launch(user, provider) {
  const params = new URLSearchParams({
    vk_app_id: app,
    vk_user_id: user,
    vk_ts: String(Math.floor(Date.now() / 1000)),
    vk_language: 'en',
    vk_platform: 'desktop_web',
  });
  if (provider === 'ok') params.set('vk_client', 'ok');
  params.sort();
  params.set('sign', createHmac('sha256', secret).update(params.toString()).digest('base64url'));
  return params.toString();
}
async function callback(backend, item, order) {
  const product = catalog.find((row) => row.item === item);
  assert.ok(product);
  const params = new URLSearchParams({
    app_id: app,
    user_id: tester,
    receiver_id: tester,
    notification_type: 'order_status_change_test',
    status: 'chargeable',
    order_id: order,
    item,
    item_id: String(product.itemId),
    item_price: String(product.amount),
  });
  params.sort();
  params.set(
    'sig',
    createHash('md5')
      .update([...params].map(([key, value]) => key + '=' + value).join('') + secret)
      .digest('hex'),
  );
  const result = await fetch(backend + '/callbacks/vk', { method: 'POST', body: params });
  assert.ok((await result.json()).response, 'signed callback acknowledged');
}
const build = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'build', '--mode', 'vk-payments', '--outDir', dist, '--logLevel', 'error'],
  { env: { ...process.env, VITE_VK_PROFILE_API: origin + '/api/vk', VITE_OK_PROFILE_API: origin + '/api/ok' },
    stdio: 'inherit' },
);
let browser;
try {
  const [code] = await once(build, 'exit');
  assert.equal(code, 0);
  const backends = { vk: await startBackend('vk'), ok: await startBackend('ok') };
  browser = await chromium.launch({ channel: process.env.STAGE22_BROWSER_CHANNEL ?? 'msedge' });
  let order = 900,
    mode = 'cancel',
    seen = [],
    errors = [];
  let video = 'no-fill';
  const shownAds = [];
  let finishInterstitial;
  const bannerCalls = [];
  function shell(user, provider) {
    return `<!doctype html><body style="margin:0"><iframe style="display:block;width:100vw;height:100vh;border:0"
      src="/?${launch(user, provider)}"></iframe><script>
   addEventListener('message',async e=>{
    if(e.origin!==location.origin || !e.data?.handler)return;
    const {handler,params}=e.data;
    let data = {result:true};
    if (handler === 'SetSupportedHandlers') data = {supportedHandlers:[
      'VKWebAppShowOrderBox', 'VKWebAppCheckNativeAds', 'VKWebAppShowNativeAds',
      'VKWebAppShowBannerAd', 'VKWebAppHideBannerAd'
    ]};
    if (handler === 'VKWebAppShowOrderBox') data = await checkoutFixture(params.item);
    if (handler === 'VKWebAppCheckNativeAds' || handler === 'VKWebAppShowNativeAds')
      data = await adFixture(handler, params.ad_format);
    if (handler === 'VKWebAppShowBannerAd' || handler === 'VKWebAppHideBannerAd') {
      await bannerFixture(handler, params.layout_type);
      document.querySelector('iframe').style.height = handler === 'VKWebAppShowBannerAd'
        ? 'calc(100vh - 48px)' : '100vh';
    }
    const message = {type:handler==='SetSupportedHandlers'?handler:handler+'Result',data:{...data,request_id:params.request_id}};
    e.source.postMessage(message,e.origin);
    if (handler === 'VKWebAppShowNativeAds') e.source.postMessage(message,e.origin);
   });
  </script>`;
  }
  async function open(user, width = 1280, height = 720, provider = 'vk') {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000 });
    await context.exposeBinding('checkoutFixture', async (_source, item) => {
      seen.push(item);
      if (mode === 'cancel') return { status: 'cancel' };
      const id = String(++order);
      if (mode === 'success') await callback(backends.vk, item, id);
      return { status: 'success', order_id: id };
    });
    await context.exposeBinding('adFixture', (_source, method, format) => {
      if (format === 'interstitial') {
        if (method === 'VKWebAppCheckNativeAds') return { result: true };
        shownAds.push(format);
        return new Promise((done) => { finishInterstitial = () => done({ result: true }); });
      }
      assert.equal(format, 'reward');
      if (method === 'VKWebAppCheckNativeAds') return { result: video !== 'no-fill' };
      shownAds.push(format);
      return { result: video === 'completed' };
    });
    await context.exposeBinding('bannerFixture', (_source, method, layout) => {
      if (method === 'VKWebAppShowBannerAd') assert.equal(layout, 'resize');
      bannerCalls.push({ provider, method });
    });
    await context.route(origin + '/**', async (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname;
      if (path === '/shell')
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: shell(user, provider) });
      const api = path.match(/^\/api\/(vk|ok)(\/.*)$/);
      if (api) {
        const upstream = await fetch(backends[api[1]] + api[2], {
          method: route.request().method(),
          headers: { ...route.request().headers(), origin },
          ...(route.request().postData() ? { body: route.request().postData() } : {}),
        });
        return route.fulfill({
          status: upstream.status,
          body: Buffer.from(await upstream.arrayBuffer()),
          contentType: 'application/json',
        });
      }
      return route.fulfill({ path: resolve(dist, path === '/' ? 'index.html' : '.' + path) });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    const login = page.waitForResponse((r) => r.url().endsWith(`/api/${provider}/auth/${provider}`) && r.status() === 200);
    await page.goto(origin + '/shell');
    await login;
    const frame = page.frameLocator('iframe');
    page.setDefaultTimeout(7500);
    await frame.locator('.game-menu summary').waitFor();
    return { page, frame, context };
  }
  async function shop(frame) {
    await frame.locator('.game-menu summary').click();
    await frame.getByRole('button', { name: 'Coin shop', exact: true }).click();
    return frame.locator('dialog.coin-shop');
  }
  const first = await open(tester);
  await first.frame.getByRole('button', { name: /Skip/i }).first().click();
  const storefront = await shop(first.frame);
  const action = storefront.locator('[data-shop-focus=coins_25000]');
  await action.waitFor();
  assert.equal(await action.textContent(), '1 VOTE');
  await action.click();
  await storefront.getByText(/Checkout closed/i).waitFor();
  assert.equal(seen.length, 1);
  mode = 'unsigned';
  await action.click();
  await storefront.getByText(/pending verification/i).waitFor();
  assert.match(await storefront.locator('.coin-shop__bank').innerText(), /\b0 ₽/);
  await callback(backends.vk, 'qa-0', String(order));
  await storefront.getByText(/Purchase saved/i).waitFor({ timeout: 10000 });
  assert.match(await storefront.locator('.coin-shop__bank').innerText(), /25\s000 ₽/);
  mode = 'success';
  await storefront.locator('[data-shop-focus=coins_70000]').click();
  await storefront.getByText(/Purchase saved/i).waitFor();
  await storefront.locator('[data-shop-focus=coins_150000]').click();
  await storefront.getByText(/Purchase saved/i).waitFor();
  assert.match(await storefront.locator('.coin-shop__bank').innerText(), /245\s000 ₽/);
  await first.context.close();
  const restored = await open(tester, 932, 430);
  const recovered = await shop(restored.frame);
  assert.match(await recovered.locator('.coin-shop__bank').innerText(), /245\s000 ₽/);
  assert.deepEqual(errors, []);
  await restored.context.close();
  const guest = await open('29');
  await guest.frame.getByRole('button', { name: /Skip/i }).first().click();
  const guestShop = await shop(guest.frame);
  await guestShop.getByText('Coin packs are currently unavailable here.').waitFor();
  assert.equal(await guestShop.locator('[data-shop-focus^=coins_]').count(), 0);
  assert.equal(seen.length, 4);
  const reward = guestShop.locator('[data-shop-focus=bonus]');
  await reward.click();
  await guestShop.getByRole('status').getByText('Video unavailable right now.').waitFor();
  assert.equal(shownAds.length, 0);
  video = 'closed';
  await reward.click();
  await guestShop.getByText('The video ended without a reward.').waitFor();
  assert.match(await guestShop.locator('.coin-shop__bank').innerText(), /\b0 ₽/);
  video = 'completed';
  await reward.click();
  await guestShop.getByText('₽1,000 added to your balance.').waitFor();
  assert.match(await guestShop.locator('.coin-shop__bank').innerText(), /\b1\s000 ₽/);
  assert.equal(shownAds.length, 2);
  await guest.context.close();
  const adRestored = await open('29');
  const adShop = await shop(adRestored.frame);
  assert.match(await adShop.locator('.coin-shop__bank').innerText(), /\b1\s000 ₽/);
  await adShop.locator('[data-shop-focus=close]').click();
  const toAuctions = adRestored.frame.locator('[data-screen-focus=auctions]');
  const toYard = adRestored.frame.getByRole('button', { name: /To the yard|Return home/i });
  if (!(await toAuctions.isVisible()) && await toYard.isVisible()) await toYard.click();
  await toAuctions.click();
  await adRestored.page.waitForFunction(() =>
    document.querySelector('iframe').getBoundingClientRect().height === innerHeight - 48).catch(async (error) => {
    const title = await adRestored.frame.locator('h1').first().textContent();
    throw Error(`Banner resize not observed in ${title}: ${JSON.stringify(bannerCalls)}`, { cause: error });
  });
  await toYard.click();
  await adRestored.page.waitForFunction(() =>
    document.querySelector('iframe').getBoundingClientRect().height === innerHeight);
  assert.ok(bannerCalls.some(({ method }) => method === 'VKWebAppShowBannerAd'));
  assert.ok(bannerCalls.some(({ method }) => method === 'VKWebAppHideBannerAd'));
  await adRestored.page.clock.setFixedTime(Date.now() + 120_000);
  for (let period = 0; period < 3; period++)
    await adRestored.frame.getByRole('button', { name: /^Wait / }).click();
  await adRestored.frame.locator('[data-screen-focus=rest]').click();
  const wake = adRestored.frame.locator('[data-screen-focus=wake-up]');
  await adRestored.frame.locator('#app[inert]').waitFor();
  assert.equal(await wake.count(), 1);
  for (let attempt = 0; attempt < 30 && !finishInterstitial; attempt++)
    await new Promise((done) => setTimeout(done, 50));
  assert.equal(shownAds.at(-1), 'interstitial');
  assert.ok(finishInterstitial, 'interstitial mock is waiting to close');
  finishInterstitial();
  await wake.click();
  await wake.waitFor({ state: 'detached' });
  await adRestored.context.close();

  for (const [audience, credential] of [['vk', 'ok'], ['ok', 'vk']]) {
    const wrongNetwork = await fetch(backends[audience] + '/auth/' + audience, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ signature: launch(tester, credential) }),
    });
    assert.equal(wrongNetwork.status, 403);
  }
  const ok = await open(tester, 932, 430, 'ok');
  await ok.frame.getByRole('button', { name: /Skip/i }).first().click();
  const okShop = await shop(ok.frame);
  await okShop.getByText('Coin packs are currently unavailable here.').waitFor();
  assert.equal(await okShop.locator('[data-shop-focus^=coins_]').count(), 0);
  assert.match(await okShop.locator('.coin-shop__bank').innerText(), /\b0 ₽/);
  await ok.context.close();
  const okRestored = await open(tester, 932, 430, 'ok');
  const okRecovered = await shop(okRestored.frame);
  assert.match(await okRecovered.locator('.coin-shop__bank').innerText(), /\b0 ₽/);
  assert.equal(seen.length, 4);
  assert.ok(bannerCalls.every(({ provider }) => provider === 'vk'));
  assert.deepEqual(errors, []);
  await okRestored.context.close();
  console.log(
    'VK end to end: cancel, client-only success, delayed callback, three packages, 245000 restored on second browser context at 932×430; zero runtime errors',
  );
  console.log('OK end to end: signed sign-in, progress reload, zero paid balance, no checkout, cross-network identity rejected');
  console.log('VK rewarded end to end: no fill and closure paid nothing; duplicate SDK response credited 1,000 once and survived login');
  console.log('VK banner and interstitial end to end: iframe resize and restore; game paused until night ad closed');
} finally {
  await browser?.close();
  await Promise.all(services.map(async (service) => {
    if (service.exitCode !== null || service.signalCode !== null) return;
    const exited = once(service, 'exit');
    service.kill();
    await exited;
  }));
  if (dirname(work) === resolve(tmpdir()) && basename(work).startsWith('stage22-browser-payment-'))
    rmSync(work, { recursive: true, force: true });
}
