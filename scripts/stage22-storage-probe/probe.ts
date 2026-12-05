import bridge from '@vkontakte/vk-bridge';

const status = document.querySelector<HTMLParagraphElement>('#status')!;
const report = document.querySelector<HTMLPreElement>('#report')!;
const controls = [...document.querySelectorAll('button')];
const markerKey = 'swfl_qa22_marker';
const sampleKey = 'swfl_qa22_sample';
const chunkKeys = Array.from({ length: 8 }, (_, index) => `swfl_qa22_part_${index}`);
const allKeys = [markerKey, sampleKey, ...chunkKeys];
const sizes = [512, 1024, 2048, 3072, 4096, 8192];
const bytes = (value: string) => new TextEncoder().encode(value).length;
const log = (line: string) => { report.textContent += line + '\n'; };

async function withTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('таймаут Bridge')), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

async function write(key: string, value: string) {
  const result = await withTimeout(bridge.send('VKWebAppStorageSet', { key, value }));
  if (!result.result) throw Error('запись отклонена');
}

async function read(key: string) {
  const response = await withTimeout(bridge.send('VKWebAppStorageGet', { keys: [key] }));
  return response.keys.find(entry => entry.key === key)?.value ?? '';
}

function explain(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'error_type' in error &&
      (error.error_type === 'api_error' || error.error_type === 'client_error')) return error.error_type;
  return 'отказ Bridge';
}

function action(id: string, run: () => Promise<void>) {
  document.querySelector<HTMLButtonElement>(`#${id}`)!.onclick = async () => {
    controls.forEach(button => { button.disabled = true; });
    report.textContent = '';
    status.textContent = 'Идёт проверка…';
    try { await run(); }
    catch (error) { log('Ошибка: ' + explain(error)); }
    finally {
      status.textContent = 'Проверка завершена.';
      controls.forEach(button => { button.disabled = false; });
    }
  };
}

action('sizes', async () => {
  for (const size of sizes) {
    const innerBytes = size - bytes('{"текст":""}');
    const mixed = '{"текст":"' + 'я'.repeat(Math.floor(innerBytes / 2)) + (innerBytes % 2 ? 'x' : '') + '"}';
    for (const [name, sample] of [['ASCII', 'q'.repeat(size - 1) + '!'], ['JSON с кириллицей', mixed]] as const) {
      try {
        await write(sampleKey, sample);
        const restored = await read(sampleKey);
        log(`${name} · ${size} Б → ${bytes(restored)} Б · ${restored === sample ? 'совпало' : 'отличается'}`);
      } catch (error) {
        log(`${name} · ${size} Б · ${explain(error)}`);
      }
    }
  }
  try {
    // Verify every part only after the complete synthetic snapshot has been written.
    const parts = chunkKeys.map((_, index) => String(index).repeat(2047) + '!');
    for (const [index, key] of chunkKeys.entries()) await write(key, parts[index]!);
    let matched = 0;
    for (const [index, key] of chunkKeys.entries()) {
      if (await read(key) === parts[index]) matched += 1;
    }
    log(`16 384 Б в 8 ключах · совпало ${matched}/8`);
  } catch (error) {
    log('16 384 Б в 8 ключах · ' + explain(error));
  }
});

action('write', async () => {
  const marker = crypto.randomUUID().slice(0, 8).toUpperCase();
  await write(markerKey, marker);
  if (await read(markerKey) !== marker) throw Error('маркер изменился при чтении');
  log('Маркер: ' + marker);
  log('Откройте этот же тест под тем же аккаунтом на втором устройстве и прочитайте маркер.');
});

action('read', async () => {
  const marker = await read(markerKey);
  log(/^[A-F0-9]{8}$/.test(marker) ? 'Маркер: ' + marker : 'Сохранённого маркера нет.');
});

action('clear', async () => {
  for (const key of allKeys) {
    await write(key, '');
    if (await read(key) !== '') throw Error('тестовое значение осталось в хранилище');
  }
  log('Тестовые значения очищены.');
});

async function init() {
  if (!bridge.isEmbedded()) throw Error('откройте страницу внутри VK или ОК');
  const result = await withTimeout(bridge.send('VKWebAppInit'));
  if (!result.result) throw Error('инициализация отклонена');
  if (!await withTimeout(bridge.supportsAsync('VKWebAppStorageGet')) ||
      !await withTimeout(bridge.supportsAsync('VKWebAppStorageSet'))) throw Error('клиент не поддерживает чтение и запись');
  const params = new URLSearchParams(location.search);
  status.textContent = params.get('vk_client') === 'ok' ? 'Bridge ОК подключён.' : 'Bridge VK подключён.';
  controls.forEach(button => { button.disabled = false; });
}

void init().catch(error => { status.textContent = 'Проверка недоступна: ' + explain(error); });
