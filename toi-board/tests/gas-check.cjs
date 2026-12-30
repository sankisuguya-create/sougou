/* といボード GAS版の 検査：Code.gs を Node で 模擬（スプレッドシート・キャッシュ・ロック）し、
   gas/Index.html を 複数の アカウントで 同時に 開いて 確かめる。
   実行: node tools/build.cjs && NODE_PATH=$(npm root -g) node tests/gas-check.cjs
   模擬で 確かめられないこと（実機で 確かめる）：Session のメールが 別ドメインで 読めるか／同時実行の 上限／遅延。 */
const path = require('path'), fs = require('fs'), vm = require('vm'), crypto = require('crypto');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const FILE = 'file://' + path.join(ROOT, 'gas', 'Index.html');
const SHOTS = path.join(__dirname, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ===== GAS の 模擬 ===== */
function makeGas() {
  const sheets = {}, props = {}, cache = {};
  let user = '';
  /* スプレッドシートと 同じく、文字列の「1-1」は 日付に、数字だけの 文字列は 数に 自動で 変える（書式を 文字（@）に した 列は 変えない） */
  function auto(v, isText) {
    if (isText || typeof v !== 'string') return v;
    let m = v.match(/^(\d{1,2})-(\d{1,2})$/);
    if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) return new Date(2026, +m[1] - 1, +m[2]);
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }
  function Sheet(name) {
    const data = [], textCols = new Set();
    const sh = {
      name, data,
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const row = data[r - 1 + i] || []; const v = row[c - 1 + j]; return v === undefined ? '' : v; })),
        setValues: vals => { vals.forEach((row, i) => { while (data.length < r + i) data.push([]); row.forEach((v, j) => { data[r - 1 + i][c - 1 + j] = (r + i === 1) ? v : auto(v, textCols.has(c + j)); }); }); },
        setNumberFormat: f => { if (f === '@') for (let j = 0; j < nc; j++) textCols.add(c + j); }
      }),
      getMaxRows: () => Math.max(1000, data.length), getMaxColumns: () => 26
    };
    return sh;
  }
  const ss = {
    getName: () => 'といボード（模擬）', getSpreadsheetTimeZone: () => 'Asia/Tokyo',
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = Sheet(n))
  };
  const ctx = {
    SpreadsheetApp: { getActive: () => ss, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, setProperties: o => Object.assign(props, o) }) },
    CacheService: { getScriptCache: () => ({ get: k => (k in cache ? cache[k] : null), getAll: ks => { const o = {}; ks.forEach(k => { if (k in cache) o[k] = cache[k]; }); return o; }, put: (k, v) => { cache[k] = String(v); }, putAll: o => Object.assign(cache, o), remove: k => delete cache[k], removeAll: ks => ks.forEach(k => delete cache[k]) }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => user }) },
    Utilities: { formatDate: (d, tz, f) => f === 'M-d' ? (d.getMonth() + 1) + '-' + d.getDate() : String(d), DigestAlgorithm: { MD5: 'md5' }, computeDigest: (a, s) => Array.from(crypto.createHash('md5').update(s).digest()).map(b => (b > 127 ? b - 256 : b)) },
    HtmlService: {}, Logger: { log: () => {} },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/a/macros/x/s/ID/exec' }) },
    JSON, Date, Number, String, Math, Error, Object
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'gas', 'Code.gs'), 'utf8'), ctx);
  return {
    ctx, sheets, props,
    as(email, fn, args) { user = email; return JSON.parse(JSON.stringify(ctx[fn].apply(null, args || []))); },
    fill(name, rows) { const sh = sheets[name]; sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows); }
  };
}

(async () => {
  const openF = async pg => { if (await pg.isVisible('[data-act=fopen][aria-expanded=false]')) await pg.click('[data-act=fopen]'); };
  const G = makeGas();
  G.ctx.setup();
  const D = '@kyoiku.edu.nishi.or.jp';
  G.fill('名簿', [
    ['a01' + D, 'A', 1, 1], ['a02' + D, 'A', 1, 2], ['a05' + D, 'A', 2, 5], ['a06' + D, 'A', 2, 6], ['b01' + D, 'B', 1, 1], ['b05' + D, 'B', 2, 5]
  ]);
  G.fill('先生', [['ta@edu.nishi.or.jp', 'A']]);
  G.fill('スポット', [['A', 1, '阪急西宮北口'], ['A', 2, '甲山'], ['B', 1, '甲子園球場'], ['B', 2, '西宮神社']]);

  // 名簿に ない人・メールが 空
  let threw = ''; try { G.as('x99' + D, 'boot'); } catch (e) { threw = String(e.message); }
  ok(/NOT_IN_ROSTER/.test(threw), '名簿に ない 児童は 開けない');
  threw = ''; try { G.as('', 'boot'); } catch (e) { threw = String(e.message); }
  ok(/NO_EMAIL/.test(threw), 'メールが 読めない時は 理由を 出す');
  ok(G.as('tb@edu.nishi.or.jp', 'boot').me.role === 'teacher', '先生ドメインは 先生として 開ける');
  const reload = async p => { await p.reload(); await p.waitForSelector('.head, .teacher, .gal'); };

  const browser = await chromium.launch();
  const calls = {}; let failBoot = 0, failApply = 0, bootErr = '';
  const errors = [];
  async function open(email, w = 1366) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 768 } });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'assert') errors.push(email + ': ' + m.text()); });
    page.on('pageerror', e => errors.push(email + ': ' + e));
    await page.exposeFunction('__gas', (fn, args) => { calls[fn] = (calls[fn] || 0) + 1; if (fn === 'apply' && failApply > 0) { failApply--; return { ng: 'Exception: Service Spreadsheets timed out' }; } if (fn === 'boot' && failBoot > 0) { failBoot--; return { ng: 'Service invoked too many times for one user per minute' }; } if (fn === 'boot' && bootErr) { return { ng: bootErr }; } try { return { ok: G.as(email, fn, args) }; } catch (e) { return { ng: String(e.message) }; } });
    await page.addInitScript(() => {
      window.TOI_POLL_MS = 400; window.TOI_POLL_JIT = 0;
      const mk = (okf, ngf) => new Proxy({}, { get: (t, k) => {
        if (k === 'withSuccessHandler') return f => mk(f, ngf);
        if (k === 'withFailureHandler') return f => mk(okf, f);
        return (...a) => { window.__gas(k, a).then(r => setTimeout(() => (r.ng ? ngf && ngf(new Error(r.ng)) : okf && okf(r.ok)), 0)); };
      } });
      window.google = { script: { run: mk(null, null) } };
    });
    await page.goto(FILE);
    await page.waitForFunction(() => document.querySelector('.head, .teacher, .gal') || (document.getElementById('app') || {}).textContent.includes('ひらけません'));
    return page;
  }
  const write = async (p, t) => { await p.click('[data-act=add]'); await p.fill('#w-text', t); await p.press('#w-text', 'Enter'); };
  const settle = () => sleep(1300);

  const a01 = await open('a01' + D), a02 = await open('a02' + D), b01 = await open('b01' + D), ta = await open('ta@edu.nishi.or.jp');
  ok(!(await a01.isVisible('#who')), '本番では 見本の 切り替えが 出ない');
  ok(await a01.isVisible('h1:has-text("阪急西宮北口")'), 'アカウントから 自分の班の スポットが 出る');

  await write(a01, 'どうして 北口なの？');
  await a01.click('.face[data-face=back]'); await write(a01, 'うらの 問い');
  await a01.click('.face[data-face=front]');
  await settle();
  ok(await a02.isVisible('#board .note:has-text("どうして 北口なの？")'), '同じ班の 別の端末に 届く');
  ok(G.sheets.items.data.length === 3, 'スプレッドシートに 1まい 1行で 書かれる');

  // 同じ班で 2人が 別々の付箋を ほぼ同時に 動かしても 両方 残る
  await write(a02, 'いつ できたの？');
  await settle();
  const ids = await a01.evaluate(() => S.items.filter(x => x.face === 'front').map(x => x.id));
  G.as('a01' + D, 'orgClaim');  // 動かすのは 整理役（a01）
  await a01.evaluate(id => commit(() => { item(id).x = 20; }), ids[0]);
  await a02.evaluate(id => commit(() => { item(id).text = 'a02 が 直した'; }), ids[1]);
  await settle();
  const xs = await a01.evaluate(ids => [item(ids[0]).x, item(ids[1]).text], ids);
  ok(xs[0] === 20 && xs[1] === 'a02 が 直した', '同じ班の 2人の 変更が 両方 のこる（整理役が 動かし、ほかの 子が 文を 直す）');

  // B組：モードが 切なら ほかの班は 見えない。サーバーも 送らない
  ok(!(await b01.isVisible('[data-act=look]')), 'モードが 切なら ほかの班の ボタンは 出ない');
  let r = G.as('b01' + D, 'poll', [{ teams: { 'B-1': 0, 'A-1': 0 } }]);
  ok(!r.items.some(x => x.team === 'A-1'), 'モードが 切なら サーバーは ほかの班の 付箋を 送らない');

  // 先生：A組だけ 学年で 共同閲覧 → B組の 児童には まだ 届かない（モードは 見る側の 組で 決まる）
  await ta.selectOption('select[data-chg=view]', 'grade');
  ok(await ta.isVisible('text=10秒ほどで 届きます（ページの 更新は いりません）'), 'モードを 変えると 先生に「10秒ほどで 届く」と 出る');
  await settle();
  ok(!(await b01.isVisible('[data-act=teams]')), 'A組の モードは B組の 児童に 効かない');
  await ta.click('[data-act=tcls][data-c=B]');
  await ta.selectOption('select[data-chg=view]', 'grade');
  await ta.selectOption('select[data-chg=propose]', 'grade');
  await settle();
  const bootsBefore = calls.boot;
  ok(await b01.isVisible('[data-act=teams]') && calls.boot === bootsBefore, 'モードは ページを 開き直さなくても ふだんの 確認で 届く（「ほかの組」が 出る）');
  await b01.click('[data-act=teams]'); await b01.click('[data-act=look][data-t="A-1"]');
  // 模擬の サーバーは すぐ 返すので、まだ 読みこみ中なら「よみこんでいます」、もう 届いていれば 付箋が 出ていれば よい
  ok(await b01.isVisible('text=よみこんでいます') || await b01.isVisible('#board .note'), 'ほかの班を 開くと 取りに行く間は「よみこんでいます」（届けば 付箋）');
  await settle();
  ok(await b01.isVisible('#board .note:has-text("どうして 北口なの？")'), 'ほかの組の 班の 表がわを 見られる');
  r = G.as('b01' + D, 'poll', [{ teams: { 'B-1': 0, 'A-1': 0 } }]);
  ok(!r.items.some(x => x.face === 'back' && x.team === 'A-1') && r.items.every(x => !x.author), 'サーバーは ほかの班の うらがわ と 書いた人を 送らない');

  // アイデア提案：B組1はん → A組1はんの いただきもの
  await b01.click('.face[data-face=gift]');
  await b01.click('[data-act=add]'); await b01.fill('#w-text', 'ホームは いくつ あるの？'); await b01.click('[data-act=w-save]');
  await settle();
  await a01.click('.face[data-face=gift]');
  ok(await a01.isVisible('text=B組1はんから'), 'いただきものに ほかの組の 班名だけ 出る');
  await a01.screenshot({ path: SHOTS + '/g1-gift.png' });

  // サーバーは 権限の ない 書き込みを はねる
  r = G.as('b01' + D, 'apply', [{ up: [{ id: 'evil', kind: 'note', team: 'A-1', face: 'front', x: 1, y: 1, text: 'x' }], del: [ids[0]], star: [], modes: { cls: 'A', m: { view: 'off' } } }]);
  ok(r.rejected.includes('evil') && r.rejected.includes(ids[0]) && r.rejected.includes('modes') && !G.sheets.items.data.some(x => x[0] === 'evil'), 'ほかの班への 書き込み・消去・モード変更は はねられる');

  // シール：A組1はんが 1まいを「見てほしい」に。A組の 見合い会を はじめる → 2はんの a05 は 1はんに 貼る 画面
  await a01.click('.face[data-face=front]');
  await a01.evaluate(id => commit(() => { item(id).showcase = true; }), ids[0]);
  await ta.click('[data-act=ttab][data-k=mode]'); await ta.click('[data-act=tcls][data-c=A]');
  await ta.selectOption('select[data-chg=view]', 'off');
  await ta.click('[data-act=mode][data-k=starOut][data-v=class]');
  const a05p = await open('a05' + D);
  await settle(); await reload(a05p);
  ok(await a05p.isVisible('.gal.wait'), 'シール（班の外）を 入れると 待ち画面に なる');
  await a05p.waitForTimeout(1200); await ta.click('[data-act=ttab][data-k=mode]');
  ok(await ta.isVisible('text=ひらいた 児童') && /[1-4]／4人/.test(await ta.textContent('.facil')), '先生に 開いた 児童の 数が 出る（A組 3人中 1人）');
  G.as('a01' + D, 'apply', [{ up: ['az1', 'az2'].map((id, i) => ({ id, kind: 'note', team: 'A-1', face: 'front', x: 30 + i * 8, y: 1, text: 'もう1まい' + i })), del: [], star: [] }]);
  await ta.click('[data-act=rot][data-v=start]');
  await settle(); await sleep(600);
  ok(await a05p.isVisible('.book') && await a05p.isVisible('.rothead:has-text("1はん")'), '「はじめる」で 1はんの 番に なり、右に シール帳が 出る');
  ok(await a01.isVisible('.stage') && !(await a01.isVisible('#board')), '1はんの 児童は 見るだけの 画面に なる');
  const bigs = await a05p.$$eval('.big', els => els.map(e => e.dataset.id));
  ok(bigs.length === 1 && bigs[0] === ids[0], '今の 班の「見てほしい付箋」だけが 届く（共同閲覧が 切でも）');
  const bb = await a05p.locator(`.big[data-id="${ids[0]}"]`).boundingBox();
  await a05p.mouse.click(bb.x + 60, bb.y + 60);
  await a05p.click('[data-act=kind][data-k=shoot]');
  await a05p.mouse.click(bb.x + 150, bb.y + 90);
  ok(await a05p.locator('.book .page[data-kind=star] .slot.used').count() === 1 && await a05p.locator('.book .page[data-kind=shoot] .slot.used').count() === 1, 'シール帳から 貼った 分が へる');
  G.as('a06' + D, 'apply', [{ up: [], del: [], star: [{ noteId: ids[0], k: 'star', on: true, x: 20, y: 20, r: 3 }] }]);
  await sleep(1600); await settle();  // シールは 1.5秒 ためて 送る
  ok(await a01.locator(`.stnote[data-id="${ids[0]}"] .s`).count() === 3, '見られている 班には シールが 実際の まい数だけ ふえて いく');
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]);
  ok(r.stars.length === 3 && r.stars.every(s => /^o[0-9a-f]+$/.test(s.viewer) && s.x === undefined), '貼った人は 記号に なり、場所は 本人にしか 届かない');
  await reload(a05p);
  ok(await a05p.locator(`.big[data-id="${ids[0]}"] .seal`).count() === 2, '開き直しても 自分の シールは 貼った 場所に のこる');
  r = G.as('a05' + D, 'poll', [{ teams: { 'A-2': 0, 'A-1': 0 } }]);
  ok(r.stars.length === 2 && r.stars.every(s => s.viewer === 'a05' + D), 'ほかの班の 付箋は 自分の シールだけ 届く');
  await ta.click('[data-act=ttab][data-k=mode]');
  ok(await ta.locator(`.rotnow .stnote[data-id="${ids[0]}"] .s`).count() === 3, '先生は 今の 班と 同じ 画面を 見られる');
  await a05p.screenshot({ path: SHOTS + '/g3-gallery.png' });

  // 持ち分（サーバー）：1つの班に 種類ごとに 2まいまで

  const aNotes = G.as('ta@edu.nishi.or.jp', 'poll', [{ all: 0 }]).items.filter(x => x.team === 'A-1' && x.kind === 'note' && x.face === 'front').map(x => x.id);
  r = G.as('a06' + D, 'apply', [{ up: [], del: [], star: aNotes.slice(0, 3).map(id => ({ noteId: id, k: 'wow', on: true })) }]);
  ok(aNotes.length >= 3 && r.rejected.length === 1 && r.rejected[0] === '*' + aNotes[2] + '|wow', 'サーバーも 同じ班への 同じ種類の 3まい目を はねる');
  r = G.as('a02' + D, 'apply', [{ up: [], del: [], star: [] }]);
  { const rq = G.as('a06' + D, 'apply', [{ up: [], del: [], star: aNotes.slice(0, 2).map(id => ({ noteId: id, k: 'shoot', on: true })) }]);
    ok(rq.rejected.length === 1 && rq.rejected[0] === '*' + aNotes[1] + '|shoot', '流れ星は 1つの 班に 1まいまで（サーバーでも）'); }
  r = G.as('a06' + D, 'apply', [{ up: [], del: [], star: [{ noteId: aNotes[0], k: 'wow', on: false }, { noteId: aNotes[2], k: 'wow', on: true }] }]);
  ok(r.rejected.length === 0, 'はがせば また 貼れる');

  // コメント（サーバー）：シール（班の外）が 届く 班の 付箋にだけ。相手の 班には だれが 書いたか 届かない
  r = G.as('a06' + D, 'apply', [{ up: [], del: [], star: [], cmt: [{ noteId: ids[0], text: 'ホームは いくつ？', on: true }] }]);
  ok(r.rejected.length === 0, 'ほかの班の 付箋に コメントを 書ける');
  r = G.as('a02' + D, 'apply', [{ up: [], del: [], star: [], cmt: [{ noteId: ids[0], text: '自分の 班', on: true }] }]);
  ok(r.rejected.length >= 1, '自分の班の 付箋には 書けない（見られている 間は 見るだけ）');
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]);
  ok(r.comments.length === 1 && r.comments[0].text === 'ホームは いくつ？' && /^o[0-9a-f]+$/.test(r.comments[0].viewer), '書かれた 班には コメントが 届き、書いた人は 記号');
  { const setCN = v => G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, JSON.parse((G.sheets.modes.data.find(r => r[0] === 'A') || [0, '{}'])[1]), { cmtNo: v }) } }]);
    setCN('on'); const on = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]).comments[0];
    ok(on && on.no === 6 && on.cls === 'A' && /^o[0-9a-f]+$/.test(on.viewer) && !JSON.stringify(on).includes('@'), '「コメントに 出席番号を 出す」入：児童にも 番号（と 組）だけ 届く（メールは 届かない）');
    setCN('off'); const off = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]).comments[0];
    ok(off && off.no === undefined, '切：児童には 番号が 届かない'); }
  await sleep(600); await settle();
  ok(await a01.isVisible(`.stnote[data-id="${ids[0]}"] .cm`) && (await a01.textContent(`.stnote[data-id="${ids[0]}"] .cm .tip`)).includes('ホームは いくつ？'), '見られている 班に コメントが 届く（💬 に 指を のせると 読める）');
  r = G.as('a06' + D, 'apply', [{ up: [], del: [], star: [], cmt: [{ noteId: ids[0], on: false }] }]);
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]);
  ok(r.comments.every(c => !c.on), 'コメントを けせる');

  // 回（サーバー）：B組の 回を 2に すると、A組の 付箋への シールは A組の 回（1）、持ち分は 回ごと
  G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, JSON.parse((G.sheets.modes.data.find(r => r[0] === 'A') || [0, '{}'])[1]), { round: 2 }) } }]);
  r = G.as('a06' + D, 'apply', [{ up: [], del: [], star: aNotes.slice(0, 2).map(id => ({ noteId: id, k: 'wow', on: true })) }]);
  ok(r.rejected.length === 0, '回が 進むと 同じ班に また 2まい 貼れる（持ち分が もどる）');
  r = G.as('a06' + D, 'poll', [{ teams: { 'A-2': 0, 'A-1': 0 } }]);
  ok(r.stars.filter(s => s.k === 'wow' && s.rd === 2).length === 2 && r.stars.some(s => s.k === 'wow' && s.rd === 1), 'シールは 回ごとに 分けて 記録される');

  ok(G.as('ta@edu.nishi.or.jp', 'boot').trialUrl.endsWith('/exec?trial=1') && (await ta.click('[data-act=ttab][data-k=more]'), await ta.isVisible('a[href$="/exec?trial=1"]')) && (await ta.click('[data-act=ttab][data-k=mode]'), true), '先生画面の「体験する」は 本番の URL に ?trial=1 を つけて ひらく');

  // 班の中の いいね（サーバー）：自分の班の 付箋だけ、持ち分・回に 関係なく
  await ta.click('[data-act=ttab][data-k=mode]'); await ta.click('[data-act=rot][data-v=stop]'); await ta.click('[data-act=rot][data-v=stop]'); await settle();
  r = G.as('a02' + D, 'apply', [{ up: [], del: [], star: [{ noteId: ids[0], k: 'thumb', rd: 0, on: true }] }]);
  ok(r.rejected.length === 0, '自分の班の 付箋に いいねを つけられる');
  r = G.as('b01' + D, 'apply', [{ up: [], del: [], star: [{ noteId: ids[0], k: 'thumb', rd: 0, on: true }] }]);
  ok(r.rejected.length === 1, 'ほかの班の 付箋には いいねは つけられない');
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]);
  ok(r.stars.some(s => s.k === 'thumb' && s.rd === 0), 'いいねは 回に 関係ない（rd=0）');
  ok(r.stars.some(s => s.k === 'thumb' && s.slot === 1) && JSON.stringify(G.as('a01' + D, 'boot').me.mates.map(m => [m.slot, m.no])) === '[[0,1],[1,2]]', 'いいねには 班の 中の 番号順（色・形）が つき、メンバーの 番号が 届く（メールは 届かない）');
  ok(!JSON.stringify(G.as('a01' + D, 'boot').me.mates).includes('a02'), 'ほかの メンバーの メールは 届かない');

  // 90人の 同時アクセスへの そなえ
  // ① 開くのに 失敗（混雑）しても、間を おいて 自動で やり直す
  failBoot = 2;
  const busy = await open('a05' + D);
  ok(await busy.isVisible('.head, .gal') && failBoot === 0, '開くのに 2回 失敗しても 自動で やり直して 開ける');
  // ② シールの 書きこみは 1.5秒 ためて まとめて 送る
  await ta.click('[data-act=tcls][data-c=A]'); await ta.click('[data-act=mode][data-k=starOut][data-v=class]'); await ta.click('[data-act=rot][data-v=start]');
  await sleep(1500);
  ok(await busy.isVisible('.book'), '見合い会も ページの 開き直し なしで 切りかわる');
  G.as('a05' + D, 'apply', [{ up: [], del: [], star: ['star', 'shoot'].map(k => ({ noteId: ids[0], k, on: false })) }]); await reload(busy); await sleep(600);
  const ap0 = calls.apply || 0;
  const bigs2 = await busy.$$eval('.big', els => els.map(e => e.dataset.id));
  for (const [i, kk] of [['star', 0], ['shoot', 1]].map((x, j) => [j, x[0]])) {
    await busy.click(`[data-act=kind][data-k=${kk}]`);
    const bb = await busy.locator(`.big[data-id="${bigs2[0]}"]`).boundingBox(); await busy.mouse.click(bb.x + 40 + i * 40, bb.y + 60);
  }
  await sleep(2600);
  ok((calls.apply || 0) - ap0 === 1, 'シールを つづけて 貼っても 書きこみは 1回に まとまる');
  const ap1 = calls.apply || 0;
  await busy.click(`.big[data-id="${bigs2[0]}"] .seal[data-key$="|star"]`); await busy.click('[data-act=peel]');
  await busy.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await sleep(300);
  ok((calls.apply || 0) - ap1 === 1, 'ためている 間に 画面を はなれても すぐ 送る（消えない）');
  // ③ シールだけの 書きこみでは 付箋の シートを 読まない（キャッシュで 班を 引く）
  let itemReads = 0; const orig2 = G.ctx.rows_; G.ctx.rows_ = n => { if (n === 'items') itemReads++; return orig2(n); };
  G.as('a05' + D, 'apply', [{ up: [], del: [], star: [{ noteId: bigs2[0], k: 'bulb', on: true }] }]);
  G.ctx.rows_ = orig2;
  ok(itemReads === 0, 'シールだけの 書きこみでは 付箋の シートを 読まない');
  await (async () => { if (await ta.isVisible('[data-act=fullset]:has-text("くわしい")')) await ta.click('[data-act=fullset]'); })(); await ta.click('[data-act=mode][data-k=starOut][data-v=off]'); await sleep(800);
  await busy.close();

  // データが 勝手に 消えない（サーバー）
  {
  // ① setup を もう一度 実行しても 版は もどらない
  const vBefore = G.props.ver;
  G.ctx.setup();
  ok(G.props.ver === vBefore && Number(vBefore) > 0, 'setup を もう一度 実行しても 版が 0 に もどらない');
  // ② 同じ班の 2人が 同じ 付箋の 別の 項目を ほぼ同時に 変えても 両方 のこる
  const nid2 = 'safe1';
  G.as('a01' + D, 'apply', [{ up: [{ id: nid2, kind: 'note', team: 'A-1', face: 'front', x: 2, y: 30, text: 'もとの 文' }], del: [], star: [] }]);
  G.as('a02' + D, 'apply', [{ up: [{ id: nid2, team: 'A-1', p: { text: 'B が 直した 文' }, u: [] }], del: [], star: [] }]);
  G.as('a01' + D, 'orgClaim');
  G.as('a01' + D, 'apply', [{ up: [{ id: nid2, team: 'A-1', p: { x: 9 }, u: [] }], del: [], star: [] }]);  // A は 古い 画面のまま 動かした
  const got1 = JSON.parse(G.sheets.items.data.find(r => r[0] === nid2)[3]);
  ok(got1.text === 'B が 直した 文' && got1.x === 9, '同じ 付箋を 2人が 別々に 変えても 両方 のこる（文は 消えない）');
  r = G.as('b01' + D, 'apply', [{ up: [{ id: nid2, team: 'A-1', p: { text: 'x' }, u: [] }], del: [], star: [] }]);
  ok(r.rejected.includes(nid2) && JSON.parse(G.sheets.items.data.find(x => x[0] === nid2)[3]).text === 'B が 直した 文', 'ほかの班は 変えられない');
  r = G.as('a01' + D, 'apply', [{ up: [{ id: nid2, team: 'A-1', p: { team: 'B-1', author: 'x' }, u: ['text'] }], del: [], star: [] }]);
  const got2 = JSON.parse(G.sheets.items.data.find(x => x[0] === nid2)[3]);
  ok(got2.team === 'A-1' && got2.author === 'a01' + D && got2.text === undefined, '班・書いた人は 変えられない（文を 消すのは 自分の 班なら できる）');
  // ④ 消した 付箋を 同じ班なら もどせる（やり直し）
  G.as('a01' + D, 'apply', [{ up: [], del: [nid2], star: [] }]);
  r = G.as('a01' + D, 'apply', [{ up: [{ id: nid2, kind: 'note', team: 'A-1', face: 'front', x: 9, y: 30, text: 'もどした 文' }], del: [], star: [] }]);
  ok(r.rejected.length === 0 && !G.sheets.items.data.find(x => x[0] === nid2)[5], '消した 付箋を 同じ班なら もどせる');
  r = G.as('b01' + D, 'apply', [{ up: [{ id: nid2, kind: 'note', team: 'A-1', face: 'gift', x: 1, y: 1, text: 'x' }], del: [], star: [] }]);
  ok(JSON.parse(G.sheets.items.data.find(x => x[0] === nid2)[3]).text === 'もどした 文', 'ほかの班は その 付箋を 書きかえられない');
  // ⑦ 先生の 完全削除：中身を 消し、重なりは 単独に、矢印・シール・コメントも 消す。児童は もどせない
  G.as('a01' + D, 'apply', [{ up: [{ id: 'kid1', kind: 'note', team: 'A-1', face: 'front', x: 9, y: 30, text: '下の 付箋', stackOf: nid2 }, { id: 'arw1', kind: 'arrow', team: 'A-1', face: 'front', from: nid2, to: ids[0] }], del: [], star: [] }]);
  G.as('a02' + D, 'apply', [{ up: [], del: [], star: [{ noteId: nid2, k: 'thumb', rd: 0, on: true }] }]);
  r = G.as('a01' + D, 'apply', [{ up: [], del: [], star: [], purge: [nid2] }]);
  ok(r.rejected.length === 1, '児童は 完全削除できない');
  const vp = G.props.ver;
  { const te = G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [{ id: nid2, team: 'A-1', p: { text: '先生が なおした', x: 9, y: 7 }, u: [] }], del: [], star: [] }]);
    const trow = G.sheets.items.data.find(x => x[0] === nid2), tj = JSON.parse(trow[3]);
    ok(te.rejected.length === 0 && tj.text === '先生が なおした' && tj.x === 9 && tj.y === 7 && tj.author, '先生は 児童の 付箋の 文も 位置も 直せる（書いた人は のこる）'); }
  { const tn = 'tnew' + Date.now(), te = G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [{ id: tn, kind: 'note', team: 'A-2', face: 'front', x: 1, y: 1, text: '先生が 書いた' }], del: [], star: [] }]);
    const row = G.sheets.items.data.find(x => x[0] === tn);
    ok(te.rejected.length === 0 && row && row[1] === 'A-2', '先生は どの 班にも 付箋を 書ける');
    const mv = G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [{ id: tn, kind: 'note', team: 'A-1', face: 'front', x: 1, y: 1, text: '先生が 書いた' }], del: [], star: [] }]);
    ok(mv.rejected.includes(tn), '先生でも ほかの 班へ 移すことは できない');
    const dl = G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [], del: [tn], star: [] }]);
    ok(dl.rejected.length === 0 && G.sheets.items.data.find(x => x[0] === tn)[5] === true, '先生は 付箋を 消せる（ゴミばこ扱いの 削除）'); }
  r = G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [], del: [], star: [], purge: [nid2] }]);
  const prow = G.sheets.items.data.find(x => x[0] === nid2), kid = JSON.parse(G.sheets.items.data.find(x => x[0] === 'kid1')[3]);
  ok(r.rejected.length === 0 && prow[5] === true && !prow[3].includes('もどした') && JSON.parse(prow[3]).purged && kid.stackOf === undefined && G.sheets.items.data.find(x => x[0] === 'arw1')[5] === true, '先生は 付箋を 完全に 消せる（文は のこらない・重なりは 単独に・矢印も 消える）');
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': Number(vp) } }]);
  ok(r.items.some(x => x.id === nid2 && x.del) && !r.stars.some(s => s.noteId === nid2 && s.on), '完全削除は 児童の 画面に「消えた」と 届き、シールも 消える');
  r = G.as('a01' + D, 'apply', [{ up: [{ id: nid2, kind: 'note', team: 'A-1', face: 'front', x: 1, y: 1, text: 'もどす' }], del: [], star: [] }]);
  ok(r.rejected.includes(nid2), '先生が 完全に 消した 付箋は 児童が もどせない');
  }

  // データが 勝手に 消えない（画面から）
  {
  // ② 古い 画面の 子が 動かしても、別の 子が 直した 文は のこる
  await a01.click('.face[data-face=front]'); await a02.click('.face[data-face=front]');
  const sid = await a01.evaluate(() => { const id = nid(); commit(() => { S.items.push({ id, kind: 'note', team: 'A-1', face: 'front', x: 30, y: 2, text: 'はじめ', author: me }); }); return id; });
  await settle();
  await a02.evaluate(id => commit(() => { item(id).text = 'B が 直した'; }), sid);
  G.as('a01' + D, 'orgClaim');
  await a01.evaluate(id => commit(() => { item(id).x = 33; }), sid);   // a01 は まだ「はじめ」の 画面
  await settle(); await settle();
  const sv = JSON.parse(G.sheets.items.data.find(r => r[0] === sid)[3]);
  ok(sv.text === 'B が 直した' && sv.x === 33 && (await a01.evaluate(id => item(id).text, sid)) === 'B が 直した', '古い 画面の 子が 動かしても、別の 子が 直した 文は 消えない（画面にも 届く）');
  // ③ もとに もどす（Ctrl+Z）は 自分が 変えた 項目だけ
  await a01.evaluate(id => commit(() => { item(id).y = 9; }), sid);
  await settle();
  await a02.evaluate(id => commit(() => { item(id).text = 'B が もう一度 直した'; }), sid);
  await settle(); await settle();
  await a01.evaluate(() => undo());
  await settle(); await settle();
  const sv2 = JSON.parse(G.sheets.items.data.find(r => r[0] === sid)[3]);
  ok(sv2.y === 2 && sv2.text === 'B が もう一度 直した', 'もとに もどす は 自分が 変えた 項目だけ（ほかの 子の 文は のこる）');
  // ④ 書いて → もどす（消える）→ やり直す で 付箋が もどる
  const rid = await a01.evaluate(() => { const id = nid(); commit(() => { S.items.push({ id, kind: 'note', team: 'A-1', face: 'front', x: 30, y: 8, text: 'やり直しの 付箋', author: me }); }); return id; });
  await settle();
  await a01.evaluate(() => undo()); await settle();
  await a01.evaluate(() => redo()); await settle(); await settle();
  const rr = G.sheets.items.data.find(r => r[0] === rid);
  ok(rr && rr[5] === false && JSON.parse(rr[3]).text === 'やり直しの 付箋', '書いて → もどす → やり直す で 付箋が もどる');
  // ⑤ 通信が 切れている 間に 書いて 閉じても、次に 開いた 時に 送る
  const lost = await open('a02' + D);
  failApply = 50;
  const lid = await lost.evaluate(() => { const id = nid(); commit(() => { S.items.push({ id, kind: 'note', team: 'A-1', face: 'front', x: 40, y: 2, text: '切れている 間の 付箋', author: me }); }); return id; });
  await sleep(800);
  ok(!G.sheets.items.data.some(r => r[0] === lid), '（準備）通信が 切れていて まだ 届いていない');
  const ctxL = lost.context(); const again2 = await ctxL.newPage();
  await lost.close();
  failApply = 0;
  await again2.exposeFunction('__gas', (fn, args) => { calls[fn] = (calls[fn] || 0) + 1; try { return { ok: G.as('a02' + D, fn, args) }; } catch (e) { return { ng: String(e.message) }; } });
  await again2.addInitScript(() => { window.TOI_POLL_MS = 400; window.TOI_POLL_JIT = 0; const mk = (okf, ngf) => new Proxy({}, { get: (t, k) => { if (k === 'withSuccessHandler') return f => mk(f, ngf); if (k === 'withFailureHandler') return f => mk(okf, f); return (...a) => { window.__gas(k, a).then(r => setTimeout(() => (r.ng ? ngf && ngf(new Error(r.ng)) : okf && okf(r.ok)), 0)); }; } }); window.google = { script: { run: mk(null, null) } }; });
  await again2.goto(FILE); await again2.waitForSelector('.head, .gal');
  await sleep(1500);
  ok(G.sheets.items.data.some(r => r[0] === lid && JSON.parse(r[3]).text === '切れている 間の 付箋'), '通信が 切れている 間に 書いて 閉じても、次に 開いた 時に 送られる');
  await again2.close();
  }

  // 学習が 止まらない（サーバー）
  {
  // 1つの 変な 書きこみで ほかの 書きこみが 止まらない
  const big = 'あ'.repeat(6000);
  r = G.as('a01' + D, 'apply', [{ up: [
    { id: 'bad1', kind: 'note', team: 'A-1', face: 'front', x: 1, y: 40, text: 'ふつう', junk: { deep: big } },
    { id: 'ok1', kind: 'note', team: 'A-1', face: 'front', x: 9, y: 40, text: 'い'.repeat(500) }
  ], del: [], star: [] }]);
  const okRow = G.sheets.items.data.find(x => x[0] === 'ok1');
  ok(r.rejected.includes('bad1') && okRow && JSON.parse(okRow[3]).text.length === 200, '大きすぎる 付箋は その1まいだけ はねて、ほかは 保存（長い 文は 200字まで）');
  // 見てほしい付箋は 1つの 班で 今の 回に 8まいまで
  const sh = ['sh1', 'sh2', 'sh3', 'sh4', 'sh5', 'sh6', 'sh7', 'sh8', 'sh9'];
  r = G.as('a02' + D, 'apply', [{ up: sh.map((id, i) => ({ id, kind: 'note', team: 'A-1', face: 'front', x: 1 + (i % 6) * 8, y: 46 + Math.floor(i / 6) * 7, text: '見て' + i })), del: [], star: [] }]);
  const rdA = JSON.parse(G.sheets.modes.data.find(x => x[0] === 'A')[1]).round || 1;
  const already = G.sheets.items.data.filter(x => x[1] === 'A-1' && !x[5] && (o => o.face === 'front' && (o.showcase === true ? 1 : +o.showcase || 0) === rdA)(JSON.parse(x[3]))).length;
  r = G.as('a02' + D, 'apply', [{ up: sh.map(id => ({ id, team: 'A-1', p: { showcase: rdA }, u: [] })), del: [], star: [] }]);
  const nowShown = G.sheets.items.data.filter(x => x[1] === 'A-1' && !x[5] && (o => o.face === 'front' && (o.showcase === true ? 1 : +o.showcase || 0) === rdA)(JSON.parse(x[3]))).length;
  ok(nowShown === Math.max(8, already) && r.rejected.length === sh.length - Math.max(0, 8 - already), '見てほしい付箋は 1つの 班で 今の 回に 8まいまで（サーバーでも）');
  // 先生は コメントを 1つずつ 消せる、児童は 消せない
  G.fill('comments', [[ids[0] + '|b01' + D, ids[0], 'A-1', 'b01' + D, 'ふさわしくない ことば', true, 1]]);
  r = G.as('a01' + D, 'apply', [{ up: [], del: [], star: [], cmtDel: [{ noteId: ids[0], viewer: 'b01' + D }] }]);
  ok(r.rejected.includes('cmtDel'), '児童は ほかの 子の コメントを 消せない');
  G.as('ta@edu.nishi.or.jp', 'apply', [{ up: [], del: [], star: [], cmtDel: [{ noteId: ids[0], viewer: 'b01' + D }] }]);
  const crow = G.sheets.comments.data.find(x => x[1] === ids[0] && x[3] === 'b01' + D);
  ok(crow && crow[5] === false && crow[4] === '', '先生は コメントを 1つずつ 消せる（文も のこらない）');
  }

  // 開けない 時は 理由を 出す／シートが 足りなくても 開ける
  {
  delete G.sheets.comments;
  const okb = G.as('a01' + D, 'boot');
  ok(okb.me && G.sheets.comments && G.sheets.comments.data[0][0] === 'key', 'シートが 足りなくても 開ける（その場で 作る）');
  bootErr = "TypeError: Cannot read properties of null (reading 'getLastRow')";
  const bc0 = calls.boot || 0, t0 = Date.now();
  const e1 = await open('a05' + D);
  ok(await e1.isVisible('text=ひらけません') && await e1.isVisible("text=getLastRow") && await e1.isVisible('text=selfCheck') && (calls.boot - bc0) === 1 && Date.now() - t0 < 3000, '設定の まちがいの エラーは やり直さず すぐ 理由と 調べ方を 出す');
  await e1.close();
  bootErr = '';
  ok(/スプレッドシートに つながっているか：はい/.test(G.as('ta@edu.nishi.or.jp', 'selfCheck')), 'selfCheck で 原因を しらべられる');
  }

  // 整理役：班に 1人・先着・5分。2人には ならない。動かす・枠は 整理役だけ
  {
  const O = makeGas(); O.ctx.setup();
  O.fill('名簿', [['p1' + D, 'A', 1, 1], ['p2' + D, 'A', 1, 2], ['p3' + D, 'A', 2, 3]]);
  O.fill('先生', [['tt@edu.nishi.or.jp', 'A']]);
  O.fill('スポット', [['A', 1, '甲山'], ['A', 2, '夙川']]);
  O.as('p1' + D, 'apply', [{ up: [{ id: 'q1', kind: 'note', team: 'A-1', face: 'front', x: 1, y: 1, text: 'うごかす 付箋' }], del: [], star: [] }]);
  let ro = O.as('p2' + D, 'apply', [{ up: [{ id: 'q1', team: 'A-1', p: { x: 9 }, u: [] }, { id: 'fr1', kind: 'frame', team: 'A-1', face: 'front', x: 1, y: 1, w: 8, h: 6, text: '' }], del: [], star: [] }]);
  ok(ro.rejected.includes('q1') && ro.rejected.includes('fr1'), '整理役が いない 時は だれも 付箋を 動かせない・枠を 置けない');
  const c1 = O.as('p1' + D, 'orgClaim'), c2 = O.as('p2' + D, 'orgClaim');
  ok(c1.ok && c1.org['A-1'].mine && !c2.ok && c2.org['A-1'].no === 1 && !c2.org['A-1'].mine, '「整理する」は 先着1人（2人目は ことわられ、だれが 整理中か 知らされる）');
  ok(O.as('p3' + D, 'orgClaim').ok, 'ほかの班の 整理役は べつ');
  ro = O.as('p2' + D, 'apply', [{ up: [{ id: 'q1', team: 'A-1', p: { x: 9 }, u: [] }], del: [], star: [] }]);
  ok(ro.rejected.includes('q1'), '整理役で ない 子は 動かせない（サーバーでも）');
  ro = O.as('p2' + D, 'apply', [{ up: [{ id: 'q1', team: 'A-1', p: { text: '文は 直せる' }, u: [] }], del: [], star: [] }]);
  ok(ro.rejected.length === 0, '整理役で なくても 文は 直せる');
  ro = O.as('p1' + D, 'apply', [{ up: [{ id: 'q1', team: 'A-1', p: { x: 9 }, u: [] }, { id: 'fr1', kind: 'frame', team: 'A-1', face: 'front', x: 1, y: 1, w: 8, h: 6, text: '' }], del: [], star: [] }]);
  ok(ro.rejected.length === 0, '整理役は 動かせて 枠も 置ける');
  const pv = O.as('p2' + D, 'poll', [{ teams: { 'A-1': 999999 } }]);
  ok(pv.org && pv.org['A-1'] && pv.org['A-1'].no === 1 && pv.org['A-1'].left > 290000 && !JSON.stringify(pv.org).includes('@'), 'ふだんの 確認で 整理役（番号・のこり時間）が 届く（メールは 届かない）');
  // 5分で 切れる
  const realNow = Date.now; O.ctx.Date = Object.assign(function(...a){ return new Date(...a); }, { now: () => realNow() + 5 * 60 * 1000 + 1000 });
  O.ctx.Date.prototype = Date.prototype;
  const c3 = O.as('p2' + D, 'orgClaim');
  O.ctx.Date = Date;
  ok(c3.ok, '5分たつと 整理役は 自動で はずれ、ほかの 子が なれる');
  // 先生が 決める・はずす
  O.as('tt@edu.nishi.or.jp', 'orgSet', ['A-1', 1]);
  ok(O.as('p1' + D, 'poll', [{ teams: { 'A-1': 999999 } }]).org['A-1'].mine && !O.as('p2' + D, 'orgClaim').ok, '先生が 整理役を 決められる（ほかの 子は なれない）');
  O.as('tt@edu.nishi.or.jp', 'orgSet', ['A-1', 0]);
  ok(!O.as('p1' + D, 'poll', [{ teams: { 'A-1': 999999 } }]).org['A-1'], '先生が 整理役を はずせる');
  // 先生が 時間を 決める（組ごと）
  O.as('tt@edu.nishi.or.jp', 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: { view: 'off', propose: 'off', starIn: false, starOut: 'off', round: 1, orgMin: 10 } } }]);
  const c4 = O.as('p2' + D, 'orgClaim');
  ok(c4.ok && c4.org['A-1'].left > 9 * 60 * 1000 && c4.org['A-1'].left <= 10 * 60 * 1000, '先生が 決めた 時間（10分）で 整理役に なる');
  O.as('p2' + D, 'orgRelease');
  O.as('tt@edu.nishi.or.jp', 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: { view: 'off', propose: 'off', starIn: false, starOut: 'off', round: 1, orgMin: 999 } } }]);
  ok(O.as('p2' + D, 'orgClaim').org['A-1'].left <= 5 * 60 * 1000, 'きめられた 選択肢 以外の 時間は 5分に もどす');
  O.as('p2' + D, 'orgRelease');
  // 見合い会の 順番：先生が はじめると 1はん→3はんを 決まった 時間ずつ。今の 班だけに 貼れ、今の 班の 児童は 見るだけ
  O.fill('名簿', [['p1' + D, 'A', 1, 1], ['p2' + D, 'A', 1, 2], ['p3' + D, 'A', 2, 3], ['p4' + D, 'A', 3, 4]]);
  O.fill('スポット', [['A', 1, '甲山'], ['A', 2, '夙川'], ['A', 3, '北口']]);
  O.ctx.clearWhoCache();
  O.as('p1' + D, 'apply', [{ up: [{ id: 's1', kind: 'note', team: 'A-1', face: 'front', x: 9, y: 9, text: '1はんの 問い', showcase: 1 }], del: [], star: [] }]);
  O.as('p3' + D, 'apply', [{ up: [{ id: 's2', kind: 'note', team: 'A-2', face: 'front', x: 1, y: 1, text: '2はんの 問い', showcase: 1 }], del: [], star: [] }]);
  // 本命（サーバー）：自分の班の 付箋だけ、1人 1まい
  { O.as('p1' + D, 'apply', [{ up: [{ id: 'h2', kind: 'note', team: 'A-1', face: 'front', x: 1, y: 5, text: '1はんの 2つめ' }], del: [], star: [] }]); const hA = 's1', hB = 'h2';
    let rh = O.as('p1' + D, 'apply', [{ up: [], del: [], star: [{ noteId: hA, k: 'hm', on: true }] }]);
    ok(rh.rejected.length === 0, '自分の班の 付箋を 本命に できる');
    rh = O.as('p1' + D, 'apply', [{ up: [], del: [], star: [{ noteId: hB, k: 'hm', on: true }] }]);
    const onRows = O.sheets.stars.data.filter(r => r[3] === 'p1' + D && r[6] === 'hm' && r[4]);
    ok(rh.rejected.length === 0 && onRows.length === 1 && onRows[0][1] === hB, '別の 付箋を 本命に すると 前の 本命は 外れる（サーバーでも 1人 1まい）');
    rh = O.as('p2' + D, 'apply', [{ up: [], del: [], star: [{ noteId: hB, k: 'hm', on: true }] }]);
    ok(rh.rejected.length === 1 && O.sheets.stars.data.filter(r => r[1] === hB && r[6] === 'hm' && r[4]).length === 1, '1まいの 付箋は 1人しか 本命に できない（先に えらんだ 人が 優先）');
    rh = O.as('p3' + D, 'apply', [{ up: [], del: [], star: [{ noteId: hA, k: 'hm', on: true }] }]);
    ok(rh.rejected.length === 1, 'ほかの班の 付箋は 本命に できない');
    O.as('p1' + D, 'apply', [{ up: [], del: [], star: [{ noteId: hB, k: 'hm', on: false }] }]);
    for (const [n, f] of [['stars', r => r[6] === 'hm'], ['items', r => r[0] === 'h2']]) { const d = O.sheets[n].data; for (let i = d.length - 1; i >= 0; i--) if (f(d[i])) d.splice(i, 1); } }
  O.as('p4' + D, 'apply', [{ up: [{ id: 's3', kind: 'note', team: 'A-3', face: 'front', x: 1, y: 1, text: '3はんの 問い', showcase: 1 }], del: [], star: [] }]);
  const T = 'tt@edu.nishi.or.jp', M0 = { view: 'off', propose: 'off', starIn: false, starOut: 'class', round: 1, orgMin: 5, rotMin: 2 };
  const setMode = m => O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, m) } }]);
  const realNow0 = Date.now; let off = 0;
  O.ctx.Date = Object.assign(function (...a) { return new Date(...a); }, { now: () => realNow0() + off }); O.ctx.Date.prototype = Date.prototype;
  const star = (who, id, k = 'star') => O.as(who + D, 'apply', [{ up: [], del: [], star: [{ noteId: id, on: true, k }] }]).rejected;
  setMode({});
  ok(star('p3', 's1').length === 1, '「はじめる」前（待ち画面）は だれも 貼れない');
  setMode({ rotAct: 'start' });
  const rot0 = JSON.parse(O.sheets.modes.data.find(r => r[0] === 'A')[1]).rot;
  ok(rot0 && rot0.min === 2 && Math.abs(rot0.start - Date.now()) < 5000 && rot0.paused === null, '「はじめる」で サーバーが 時刻を 決める');
  ok(star('p3', 's1').length === 0 && star('p4', 's2').length === 1, '今の 班（1はん）にだけ 貼れる');
  ro = O.as('p1' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { text: 'かえる' }, u: [] }], del: [], star: [{ noteId: 's2', on: true, k: 'pick' }] }]);
  ok(ro.rejected.includes('stage') && O.sheets.items.data.find(r => r[0] === 's1')[3].includes('1はんの 問い'), '今の 班の 児童は 書きこめない（見るだけ）');
  ok(O.as('p1' + D, 'poll', [{ teams: { 'A-1': 0 } }]).stars.filter(x => x.noteId === 's1').length === 1, '今の 班の 児童に 貼られた シールが 届く');
  off = 2 * 60000 + 1000;
  ok(star('p1', 's2').length === 0 && star('p4', 's1', 'pick').length === 1 && O.as('p3' + D, 'apply', [{ up: [], del: [], star: [] }]).rejected.includes('stage'), '時間が たつと 自動で つぎの 班（2はん）に なる');
  setMode({ rotAct: 'next' });
  ok(star('p1', 's3').length === 0 && star('p1', 's2', 'pick').length === 1, '「つぎの 班へ」で 3はんに 進む');
  setMode({ rotAct: 'pause' }); off += 10 * 60000;
  ok(star('p2', 's3').length === 0, '一時停止の 間は 時間が 進まない（3はんの まま）');
  setMode({ rotAct: 'resume' }); setMode({ rotAct: 'next' });
  ok(star('p1', 's3', 'wow').length === 1 && O.as('p4' + D, 'apply', [{ up: [{ id: 's3', team: 'A-3', p: { text: '3はんの 問い（なおした）' }, u: [] }], del: [], star: [] }]).rejected.length === 0, '最後の 班が おわると だれも 貼れず、全員 ボードに もどる（書ける）');
  O.as('p1' + D, 'poll', [{ teams: { 'A-1': 0 }, here: 1 }]);
  const hr = O.as(T, 'poll', [{ all: 0, here: 1 }]).here;
  ok(hr && hr['p1' + D] != null && hr['p1' + D] < 5000 && hr['p3' + D] == null, '先生に 開いている 児童が 届く');
  setMode({ rotAct: 'stop' });
  const mStop = JSON.parse(O.sheets.modes.data.find(r => r[0] === 'A')[1]);
  ok(mStop.rot === null && mStop.starOut === 'off', '「やめる」で シール（班の外）も 切に なる');
  O.ctx.Date = Date;
  // 調べモード：組ごとに 保存。うらの 文（ans）は 同じ 班の 児童が 書け、ほかの 項目と 別に のこる
  O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, { starOut: 'off', research: 'on' }) } }]);
  ok(JSON.parse(O.sheets.modes.data.find(r => r[0] === 'A')[1]).research === 'on', '調べモードが 組ごとに 保存される');
  ro = O.as('p2' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { ans: 'しらべた こと' }, u: [] }], del: [], star: [] }]);
  const sa = JSON.parse(O.sheets.items.data.find(r => r[0] === 's1')[3]);
  ok(ro.rejected.length === 0 && sa.ans === 'しらべた こと' && sa.text.includes('1はんの 問い'), '付箋の うらに 書いた ことが 保存され、おもての 文は そのまま');
  ok(O.as('p3' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { ans: 'x' }, u: [] }], del: [], star: [] }]).rejected.length === 1, 'ほかの 班の 付箋の うらには 書けない');
  ok(O.as(T, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { ans: '先生が なおした' }, u: [] }], del: [], star: [] }]).rejected.length === 0 && JSON.parse(O.sheets.items.data.find(r => r[0] === 's1')[3]).ans === '先生が なおした', '先生は 付箋の うらも 直せる');
  // 整理モード：切の 組では 整理役で なくても 動かせる（組ごと）
  O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, { starOut: 'off', research: 'on', orgMode: 'off' }) } }]);
  ok(JSON.parse(O.sheets.modes.data.find(r => r[0] === 'A')[1]).orgMode === 'off' && O.as('p2' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { x: 20 }, u: [] }], del: [], star: [] }]).rejected.length === 0, '整理モードを 切に すると 整理役で なくても 動かせる');
  O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, { starOut: 'off', orgMode: 'on' }) } }]);
  ok(O.as('p2' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { x: 25 }, u: [] }], del: [], star: [] }]).rejected.length === 1, '整理モードを 入に もどすと また 整理役だけ');
  // 知っててほしい：整理役で なくても 青に できる（山へ 動く）。見合い会では ほかの 班にも 届く
  O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, { starOut: 'off', orgMode: 'on' }) } }]);
  ok(O.as('p2' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { kb: true, kbAt: 1, x: 30, y: 2 }, u: [] }], del: [], star: [] }]).rejected.length === 0, '整理役で なくても 知っててほしい に できる（山の 位置へ 動く）');
  ok(O.as('p2' + D, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { x: 40 }, u: [] }], del: [], star: [] }]).rejected.length === 1, 'ただの 移動は これまで どおり 整理役だけ');
  O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, { rotAct: 'start' }) } }]);
  ok(O.as('p3' + D, 'poll', [{ teams: { 'A-1': 0 } }]).items.some(x => x.id === 's1' && x.kb), '見合い会では ほかの 班の 子にも 知っててほしい 付箋が 届く');
  O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign({}, M0, { rotAct: 'stop' }) } }]);
  // 所見の 記号（共通基盤 §8）：先生だけ、乱数で 1人1つ、2回目も 同じ。名前は 先生にだけ 届く
  const k1 = O.as(T, 'kigou'), k2 = O.as(T, 'kigou');
  ok(k1['p1' + D] && /^[a-z0-9]{2}$/.test(k1['p1' + D]) && k1['p1' + D] === k2['p1' + D] && new Set(Object.values(k1)).size === Object.keys(k1).length, '記号は 1人1つ（重ならず、何度 呼んでも 同じ）');
  let kt = ''; try { O.as('p1' + D, 'kigou'); } catch (e) { kt = e.message; }
  ok(/NOT_TEACHER/.test(kt), '児童は 記号表を 見られない');
  O.fill('名簿', [['p9' + D, 'A', 3, 9, '架空 たろう', 'かくう たろう']]); O.ctx.clearWhoCache();
  ok(O.as(T, 'boot').roster.some(c => c.name === '架空 たろう') && !JSON.stringify(O.as('p9' + D, 'boot')).includes('架空'), '名前は 先生にだけ 届く（児童には 届かない）');
  let thr = ''; try { O.as('p1' + D, 'orgSet', ['A-1', 1]); } catch (e) { thr = e.message; }
  ok(/NOT_TEACHER/.test(thr), '児童は 先生の 決め方を つかえない');
  // 所見：登録した 先生だけ。送った 項目だけ 重ねる
  { let r = O.as(T, 'shokenPut', [[{ id: 'p1' + D, memo: '聞き取りに 行った' }, { id: 'nobody' + D, memo: 'x' }]]);
    ok(r.ok && r.rejected.length === 1, '所見：名簿に いない 人は はねる');
    O.as(T, 'shokenPut', [[{ id: 'p1' + D, kan: 3, text: '=1+1' }, { id: 'p2' + D, fix: true }]]);
    let g = O.as(T, 'shokenGet').rows;
    ok(g['p1' + D].memo === '聞き取りに 行った' && g['p1' + D].kan === 3 && g['p1' + D].text === '　=1+1' && O.sheets['所見'].data.filter(x => x[0] === 'p1' + D).length === 1, '所見：別の 項目を 書いても 消えず 1人1行。「=」で 始まる 文は 数式に しない');
    ok(g['p2' + D].fix === false, '所見：観点と 文が ない ものは 確定に ならない');
    O.as(T, 'shokenPut', [[{ id: 'p1' + D, text: 'あ'.repeat(500), kan: 99 }]]); g = O.as(T, 'shokenGet').rows;
    ok(g['p1' + D].text.length === 400 && g['p1' + D].kan === 0, '所見：長すぎる 文・ない 観点は 直して のこす');
    const er = []; for (const w of ['p1' + D, 'zz@edu.nishi.or.jp']) for (const f of ['shokenGet', 'shokenPut']) { try { O.as(w, f, [[{ id: 'p1' + D, memo: 'いたずら' }]]); er.push('通った'); } catch (e) { er.push(e.message); } }
    ok(/NOT_TEACHER/.test(er[0]) && /NOT_TEACHER/.test(er[1]) && /READ_ONLY/.test(er[2]) && /READ_ONLY/.test(er[3]) && O.as(T, 'shokenGet').rows['p1' + D].memo === '聞き取りに 行った', '所見：児童・見るだけの 先生は 読めず 書けない');
    ok(!JSON.stringify([O.as('p1' + D, 'boot'), O.as('p1' + D, 'poll', [{ teams: { 'A-1': 0 } }]), O.as(T, 'boot')]).includes('聞き取りに'), '所見：児童の 画面へ 送る ものに 所見は 入らない'); }
  // 所見：根拠と「手で 直した」も のこる
  { O.as(T, 'shokenPut', [[{ id: 'p2' + D, kan: 3, text: '文', quote: '〔ab〕さん', hand: true, fix: true }]]); const g = O.as(T, 'shokenGet').rows['p2' + D]; ok(g.quote === '〔ab〕さん' && g.hand === true && g.fix === true, '所見：根拠・手直し・確定が シートに のこる'); }
  // ふりかえりアンケート
  { const P1 = 'p1' + D, P2 = 'p2' + D, F = { kan: 5, why: 'したこと', how: [2, 9, 2], learn: '=1+1', craft: 'く'.repeat(300), after: '' };
    const cur = () => JSON.parse(O.sheets.modes.data.find(r => r[0] === 'A')[1]), setF = v => O.as(T, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign(cur(), { furi: v }) } }]);
    ok(O.as(P1, 'furiPut', [F]).why === 'closed', 'アンケート：先生が ひらくまで 出せない（サーバーでも）');
    O.as(P1, 'apply', [{ up: [], del: [], star: [], modes: { cls: 'A', m: Object.assign(cur(), { furi: 'on' }) } }]); ok(cur().furi !== 'on', 'アンケート：児童は ひらけない');
    setF('on'); ok(O.as(P1, 'poll', [{ teams: { 'A-1': 0 }, mv: '' }]).modes.A.furi === 'on', 'アンケート：ひらいた ことが 児童に 届く');
    ok(O.as(P1, 'furiPut', [{ kan: 5, why: ' ' }]).why === 'empty' && O.as(P1, 'furiPut', [{ kan: 9, why: 'x' }]).why === 'empty', 'アンケート：番号と わけが ないと 出せない');
    ok(O.as(P1, 'furiPut', [Object.assign({ id: P2 }, F)]).ok, 'アンケート：出せる'); O.as(P1, 'furiPut', [Object.assign({}, F, { kan: 4 })]);
    let g = O.as(T, 'shokenGet').furi; ok(g[P1].kan === 4 && !g[P2] && g[P1].how.join() === '2' && g[P1].learn === '　=1+1' && g[P1].craft.length === 200 && O.sheets['ふりかえり'].data.filter(r => r[0] === P1).length === 1, 'アンケート：1人1行。ほかの 子の 分は 書けず、長さ・数式は 直して のこす');
    const m1 = O.as(P1, 'furiGet'), m2 = O.as(P2, 'furiGet'); ok(m1.mine.kan === 4 && m1.notes.includes('1はんの 問い') && m2.mine === null && !JSON.stringify(m2).includes('したこと') && !JSON.stringify(m1).includes('@'), 'アンケート：児童に 届くのは 自分の 回答と 自分の 付箋だけ');
    ok(!JSON.stringify([O.as(P2, 'boot'), O.as(P2, 'poll', [{ teams: { 'A-1': 0 } }])]).includes('したこと'), 'アンケート：班の 友だちの 画面に 回答は 入らない');
    ok(O.as(T, 'furiPut', [Object.assign({ id: P1 }, F)]).why === 'own' && O.as(T, 'furiPut', [{ id: P2, kan: 8, why: '' }]).ok && O.as(T, 'shokenGet').furi[P2].by === '先生' && O.as(T, 'furiPut', [{ id: 'x' + D, kan: 8 }]).why === 'who', 'アンケート：先生は 紙の 分を 入れられ、本人が 出した ものは 書きかえない');
    ok(O.as(P2, 'furiPut', [F]).ok && O.as(T, 'shokenGet').furi[P2].by === '本人', 'アンケート：あとから 本人が 出せば 本人の ものに なる');
    const er = []; for (const f of ['furiGet', 'furiPut']) { try { O.as('zz@edu.nishi.or.jp', f, [Object.assign({ id: P1 }, F)]); er.push('通った'); } catch (e) { er.push(e.message); } } ok(/NOT_CHILD/.test(er[0]) && /READ_ONLY/.test(er[1]), 'アンケート：見るだけの 先生は 読めず 書けない');
    setF('off'); }
  // 「先生」シートに ない 先生の メール：見るだけ
  { const V = 'zz@edu.nishi.or.jp', bv = O.as(V, 'boot');
    ok(bv.me.role === 'teacher' && bv.me.ro === true && bv.items.length > 0, '登録の ない 先生は 見られる（見るだけ）');
    ok(!JSON.stringify(bv).includes('架空'), '見るだけの 先生には 名前を 送らない');
    ok(O.as(T, 'boot').me.ro === undefined, '登録した 先生は 見るだけに ならない');
    const n0 = JSON.stringify(O.sheets.items.data), m0 = JSON.stringify(O.sheets.modes.data);
    const rv = O.as(V, 'apply', [{ up: [{ id: 's1', team: 'A-1', p: { text: '見るだけの 先生' }, u: [] }], del: [], star: [], modes: { cls: 'A', m: { view: 'grade' } } }]);
    ok(rv.rejected.includes('readonly') && JSON.stringify(O.sheets.items.data) === n0 && JSON.stringify(O.sheets.modes.data) === m0, '見るだけの 先生は 付箋も 設定も 変えられない（サーバーで はねる）');
    let e1 = '', e2 = ''; try { O.as(V, 'orgSet', ['A-1', 1]); } catch (e) { e1 = e.message; } try { O.as(V, 'kigou'); } catch (e) { e2 = e.message; }
    ok(/READ_ONLY/.test(e1) && /READ_ONLY/.test(e2), '見るだけの 先生は 整理役・記号表を 変えられない'); }
  }

  // 所見：GAS の 通り道で 読み・保存・開き直し
  await ta.click('[data-act=ttab][data-k=shoken]'); await ta.click('[data-act=skopen]'); await ta.click('.skn[data-n="2"]'); await ta.waitForSelector('#skm-0'); await ta.fill('#skm-0', '発表の 声が よく 届いた'); await ta.waitForFunction(() => document.getElementById('sk-stat').textContent === '保存ずみ', null, { timeout: 8000 });
  ok(G.sheets['所見'].data.some(r => r[1] === '発表の 声が よく 届いた'), '所見：書いた 一言が スプレッドシートに のこる');
  await ta.click('[data-act=ttab][data-k=mode]'); await ta.click('[data-act=ttab][data-k=shoken]'); await ta.click('[data-act=skopen]'); await ta.click('.skn[data-n="2"]'); await ta.waitForSelector('#skm-0');
  ok(await ta.inputValue('#skm-0') === '発表の 声が よく 届いた', '所見：タブを 開き直すと シートから 読む');
  // 先生の 一覧
  await ta.click('[data-act=ttab][data-k=list]');
  await openF(ta); await ta.click('[data-act=fface][data-f=all]');
  const tsv = await ta.evaluate(() => opinionTSV());
  ok(tsv.includes('A組\t1はん\t阪急西宮北口\t表がわ\tどうして 北口なの？') && !tsv.includes('@'), '先生の 一覧に ずらりと 出て、メールは 入らない');
  await ta.screenshot({ path: SHOTS + '/g2-teacher.png', fullPage: true });

  // 版の 確認：自分の班に 変化が なければ シートを 読まない（ほかの班の 書き込みでは 読まない）
  const tvA = G.as('a01' + D, 'poll', [{ teams: { 'A-1': 0 } }]).tv['A-1'];
  G.as('b05' + D, 'apply', [{ up: [{ id: 'bx', kind: 'note', team: 'B-2', face: 'front', x: 1, y: 1, text: 'B組の 問い' }], del: [], star: [] }]);
  let reads = 0; const orig = G.ctx.rows_; G.ctx.rows_ = n => { reads++; return orig(n); };
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': tvA } }]);
  G.ctx.rows_ = orig;
  ok(r.same === true && reads === 0, 'ほかの班が 書いても 自分の班に 変化が なければ シートを 読まない');
  G.as('a02' + D, 'apply', [{ up: [{ id: 'ax', kind: 'note', team: 'A-1', face: 'front', x: 9, y: 9, text: 'A組の 問い' }], del: [], star: [] }]);
  r = G.as('a01' + D, 'poll', [{ teams: { 'A-1': tvA } }]);
  ok(!r.same && r.items.length === 1 && r.items[0].id === 'ax', '自分の班に 変化が あれば 差分だけ 届く');

  // 児童の 端末幅（CZ1104 は 1366x768 だが タブレット縦も 確かめる）
  const small = await open('a05' + D, 800);
  ok(await small.isVisible('[data-act=add]'), '幅 800 でも 付箋を 書ける');

  // 組を 数字（1・2）で 書いた 学校：班の 名前「1-1」が 日付に 変わっても、班の 付箋が 見えて 消えない
  {
  const N = makeGas(); N.ctx.setup();
  N.fill('名簿', [['n1' + D, 1, 1, 1], ['n2' + D, 1, 1, 2], ['n3' + D, 1, 2, 3]]);
  N.fill('スポット', [[1, 1, '甲山'], [1, 2, '夙川']]);
  N.as('n1' + D, 'apply', [{ up: [{ id: 'm1', kind: 'note', team: '1-1', face: 'front', x: 1, y: 1, text: 'n1 の 付箋' }], del: [], star: [] }]);
  N.as('n2' + D, 'apply', [{ up: [{ id: 'm2', kind: 'note', team: '1-1', face: 'front', x: 9, y: 1, text: 'n2 の 付箋' }], del: [], star: [] }]);
  const b2 = N.as('n2' + D, 'boot');
  ok(b2.me.team === '1-1' && ['m1', 'm2'].every(id => b2.items.some(x => x.id === id)), '組が 数字でも、同じ班の 子の 付箋が 見える（n2 に n1 の 付箋が 届く）');
  N.as('n2' + D, 'orgClaim');
  const r2 = N.as('n2' + D, 'apply', [{ up: [{ id: 'm1', team: '1-1', p: { x: 20 }, u: [] }], del: [], star: [] }]);
  ok(r2.rejected.length === 0 && JSON.parse(N.sheets.items.data.find(x => x[0] === 'm1')[3]).x === 20, '組が 数字でも、同じ班の 付箋を 動かせる（はねられない）');
  const b3 = N.as('n3' + D, 'boot');
  ok(!b3.items.some(x => x.id === 'm1'), '組が 数字でも、ほかの班には 見えない');
  ok(typeof N.sheets.items.data[1][1] === 'string', 'items の 班の 列は 文字の まま 残る（日付に ならない）');
  // すでに 日付に 変わって しまった データ（直す 前の 版で 書いた 分）も 読める
  N.sheets.items.data.push(['old1', new Date(2026, 0, 1), 'front', JSON.stringify({ id: 'old1', kind: 'note', team: '1-1', face: 'front', x: 1, y: 9, text: '前の 版で 書いた 付箋' }), 1, false, 'n1' + D, new Date()]);
  const b4 = N.as('n2' + D, 'boot');
  ok(b4.items.some(x => x.id === 'old1'), 'すでに 日付に 変わった 班の 値も「1-1」と して 読める（前に 書いた 付箋も 見える）');
  }
  ok(errors.length === 0, 'コンソールに エラー・アサートが無い' + (errors.length ? '：' + errors.join(' / ') : ''));
  await browser.close();
  console.log(failed ? `\n${failed} 件 失敗` : '\nすべて合格');
  process.exit(failed ? 1 : 0);
})();
