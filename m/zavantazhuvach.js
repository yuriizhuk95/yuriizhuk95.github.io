// Відкриває модель за посиланням …/m/#КОД-Назва або креслення за …/k/#КОД-Назва. Опис формату: ../../README.md
// Код і назва стоять після #, тому браузер не надсилає їх нікому.
(() => {
  const CFG = window.NALASHTUVANNIA, HERE = document.currentScript.src;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const wait = document.getElementById('wait');
  const DRAWINGS = document.documentElement.dataset.kind === 'drawings';
  const here = (path) => new URL(path, HERE).href;

  class Shown extends Error { constructor(text, retry = false) { super(text); this.retry = retry; } }   // повідомлення для клієнта
  const CLOSED = 'Посилання неповне або доступ до проєкту вже закрито. Попросіть нове посилання.';
  const expired = (d) => `Термін перегляду закінчився ${d.split('-').reverse().join('.')}. Попросіть опублікувати проєкт ще раз: це посилання знову запрацює.`;
  const BUSY = `Не вдалося завантажити ${DRAWINGS ? 'креслення' : 'модель'}. Перевірте інтернет і спробуйте ще раз.`;

  function fail(e) {
    console.error(e);
    wait.textContent = e instanceof Shown ? e.message : BUSY;
    if (e instanceof Shown && !e.retry) return;
    const b = document.createElement('button');
    b.textContent = 'Спробувати ще раз';
    b.onclick = () => location.reload();
    wait.append(b);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // 404 - файла немає (доступ закрито). Решта відмов бувають тимчасові, тому повторюємо.
  // no-cache: сторінка питає сервер, чи файл не змінився, інакше закритий доступ ще 10 хвилин жив би в кеші браузера.
  async function download(url, cache) {
    for (let i = 0; ; i++) {
      let status = 0;
      try {
        const r = await fetch(url, { cache });
        if (r.ok) return await r.arrayBuffer();
        status = r.status;
      } catch (e) { /* немає зв'язку */ }
      if (status === 404) throw new Shown(CLOSED);
      if (i === 3) throw new Shown(BUSY, true);
      await sleep(700 * 2 ** i);
    }
  }

  async function derive(code) {
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
    const master = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('furnipro-online-v1'), iterations: 250000 }, base, 512);
    const id = [...new Uint8Array(master, 0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { id, key: new Uint8Array(master, 32, 32) };
  }

  async function open(buf, rawKey, kind) {
    const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
    return crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(buf, 0, 12), additionalData: enc.encode(kind) }, key, new Uint8Array(buf, 12));
  }

  const inflate = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).text();
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (bytes) => new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => bad(r.error);
    r.readAsDataURL(new Blob([bytes]));
  });
  const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function dataScript(id, type, text) {
    const s = document.createElement('script');
    s.id = id; s.type = type; s.textContent = text;
    document.body.append(s);
  }

  // Креслення - готова сторінка зі своїм скриптом, тому просто стає на місце цієї.
  function showDrawings(html) {
    history.replaceState = () => {};                 // вона пише в адресу номер аркуша й стерла б код
    document.open(); document.write(html); document.close();
    addEventListener('hashchange', () => location.reload());
  }

  async function run() {
    const m = /^#([2-9A-HJ-NP-Za-km-np-z]{12})(?![0-9A-Za-z])/.exec(location.hash);
    if (!m) throw new Shown(CLOSED);
    if (!window.crypto?.subtle || !window.DecompressionStream) throw new Shown('Цей браузер застарий для перегляду. Оновіть його або відкрийте посилання в Chrome чи Safari.');
    const engineFile = DRAWINGS ? Promise.resolve() : download(here('rushii.bin'), 'no-cache');
    engineFile.catch(() => {});                      // помилку покажемо нижче, коли дійде черга
    const { id, key } = await derive(m[1]);
    const record = JSON.parse(dec.decode(await open(await download(here(`z/${id}.bin`), 'no-cache'), key, 'zapys')));
    // Сам файл із Диска видаляється окремо; ця перевірка дає зрозуміле повідомлення й закриває показ день у день.
    if (Date.now() >= Date.parse(record.expires + 'T00:00:00Z')) throw new Shown(expired(record.expires));
    if ((record.kind === 'drawings') !== DRAWINGS) return location.replace(here(DRAWINGS ? './' : '../k/') + location.hash);
    if (DRAWINGS) {
      const file = await download(CFG.model.replace('{id}', encodeURIComponent(record.file)));
      return showDrawings(await open(file, unb64(record.modelKey), 'drawings').then(inflate));
    }
    const [modelFile, engineBuf] = await Promise.all([
      download(CFG.model.replace('{id}', encodeURIComponent(record.file))), engineFile]);
    const [model, engine] = await Promise.all([
      open(modelFile, unb64(record.modelKey), 'model'),
      open(engineBuf, unb64(record.engineKey), 'rushii').then(inflate).then(JSON.parse)]);

    const metaLen = new DataView(model).getUint32(0);
    const meta = await inflate(new Uint8Array(model, 4, metaLen));
    const bin = await toB64(new Uint8Array(model, 4 + metaLen));
    const title = JSON.parse(meta).title;

    document.title = title;
    document.head.querySelector('style').textContent = engine.css;
    document.body.innerHTML = engine.html.replaceAll('{{TITLE}}', () => escape(title));
    if (record.remarks) window.FURNIPRO_REMARKS = { ...record.remarks, key: record.modelKey };
    dataScript('scene-meta', 'application/json', meta);
    dataScript('scene-bin', 'application/octet-stream', bin);
    const s = document.createElement('script');
    s.src = URL.createObjectURL(new Blob([engine.js], { type: 'text/javascript' }));
    s.onload = () => URL.revokeObjectURL(s.src);
    document.body.append(s);
  }

  addEventListener('hashchange', () => location.reload());
  run().catch(fail);
})();
