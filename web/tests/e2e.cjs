/*
 * 端到端验收（Playwright，浏览器直接打真实后端 + 真实构建产物）
 *
 * 用法：
 *   1. 起一个用临时数据目录的服务（别指向自己的笔记目录）：
 *        cd server && go build -o /tmp/zfook .
 *        ZFOOK_ADDR=127.0.0.1:8080 ZFOOK_DATA=/tmp/zfook-e2e-data /tmp/zfook
 *   2. 在 web/ 下执行：
 *        CHROME_PATH=/path/to/chrome node tests/e2e.cjs
 *      （ZFOOK_BASE 默认 http://127.0.0.1:8080；CHROME_PATH 缺省用 playwright 自带解析）
 *
 * 覆盖：启动无报错、10 按钮 × 选区三态、选区不丢、撤销、预览态隐藏工具条、
 * 保存三态与顶栏不跳、空稿不落盘、保存后 GET 文本 === 编辑器输出、
 * 粘贴图片上传、图片按钮选文件直接插入（单张 / 多选）、回收站删除/恢复/彻底删除、主题持久化、目录新建/移动、
 * 目录树拖拽排序（笔记重排、跨目录、目录跨父移动）、
 * 命令面板搜索、离开页面时落盘。
 */
const { chromium } = require('playwright-core');

const BASE = process.env.ZFOOK_BASE || 'http://127.0.0.1:8080';
const EXE = process.env.CHROME_PATH || undefined;
const BASE_MD = '第一段文字\n\n第二段文字\n';
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log('  PASS', name);
  } else {
    failed++;
    console.log('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra));
  }
}

const apiGet = (page, url, id) =>
  page.evaluate(
    async ({ url, id }) => {
      const u = id ? url + (url.includes('?') ? '&' : '?') + 'id=' + encodeURIComponent(id) : url;
      const r = await fetch(u);
      return { status: r.status, body: await r.json() };
    },
    { url, id }
  );

async function uiPut(page, prefs) {
  await page.evaluate(
    (p) => fetch('/api/ui', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }),
    prefs
  );
}

async function selectOffsets(page, from, to) {
  return page.evaluate(
    ({ from, to }) => {
      const el = document.querySelector('#edVditor .vditor-ir pre.vditor-reset');
      el.focus();
      const blocks = [...el.children].filter((c) => /^(P|H[1-6]|BLOCKQUOTE|UL|OL|PRE|DIV)$/.test(c.tagName));
      const total = blocks.map((b) => b.textContent).join('\n');
      if (from > total.length || to > total.length) return 'OUT_OF_RANGE ' + JSON.stringify(total);
      const locate = (off) => {
        let pos = 0;
        for (const b of blocks) {
          const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = walker.nextNode())) {
            const len = n.nodeValue.length;
            if (len > 0 && off >= pos && off <= pos + len) return [n, off - pos];
            pos += len;
          }
          if (off === pos) return [b, b.childNodes.length];
          pos += 1;
        }
        return null;
      };
      const a = locate(from);
      const z = locate(to);
      if (!a || !z) return 'LOCATE_FAIL';
      const r = document.createRange();
      r.setStart(a[0], a[1]);
      r.setEnd(z[0], z[1]);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      return 'ok';
    },
    { from, to }
  );
}

async function resetAndOpen(page, id, md) {
  await page.evaluate(
    async ({ id, md }) => {
      await fetch('/api/notes/' + id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: md, tags: [] }),
      });
    },
    { id, md }
  );
  await uiPut(page, { theme: 'dark', autosaveMin: 5, collapsed: {}, selected: id, dir: 'inbox', tag: null });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(450);
}

async function saveAndGet(page, id) {
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(800);
  return page.evaluate(async (id) => (await (await fetch('/api/notes/' + id)).json()).content, id);
}

/** 模拟一次 HTML5 拖放（pos: before / after / into），拖拽状态由组件里的 dragstart/dragover/drop 处理 */
async function synthDrag(page, fromSel, toSel, pos) {
  await page.evaluate(
    ({ fromSel, toSel, pos }) => {
      const from = document.querySelector(fromSel);
      const to = document.querySelector(toSel);
      if (!from || !to) throw new Error('missing drag element ' + fromSel + ' / ' + toSel);
      const dt = new DataTransfer();
      from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const r = to.getBoundingClientRect();
      const y = pos === 'before' ? r.top + 3 : pos === 'after' ? r.bottom - 3 : r.top + r.height / 2;
      to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientY: y, dataTransfer: dt }));
      to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY: y, dataTransfer: dt }));
      from.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { fromSel, toSel, pos }
  );
  await page.waitForTimeout(650);
}

async function toolbarCase(page, noteId, name, { from, to, action, again, type, undo, expect, headLevel = 2, tableSize = [2, 2] }) {
  await resetAndOpen(page, noteId, BASE_MD);
  const selRes = await selectOffsets(page, from === undefined ? 0 : from, to === undefined ? 0 : to);
  if (!selRes.startsWith('ok')) {
    check(name + ' (选区)', false, selRes);
    return;
  }
  if (action === 'head') {
    await page.click('.tb[data-md="head"]');
    await page.waitForTimeout(200);
    await page.click(`#headMenu .md-menu-item[data-level="${headLevel}"]`);
    await page.waitForTimeout(300);
  } else if (action === 'table') {
    await page.click('.tb[data-md="table"]');
    await page.waitForTimeout(200);
    await page.click(`#tableMenu .tcell[data-r="${tableSize[0]}"][data-c="${tableSize[1]}"]`);
    await page.waitForTimeout(300);
  } else if (action) {
    await page.click(`.tb[data-md="${action}"]`);
    await page.waitForTimeout(300);
  }
  const selAction = await page.evaluate(() => getSelection().toString());
  if (again) {
    await page.click(`.tb[data-md="${action}"]`);
    await page.waitForTimeout(300);
  }
  if (type) {
    await page.keyboard.type(type);
    await page.waitForTimeout(300);
  }
  if (undo) {
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(350);
  }
  const saved = await saveAndGet(page, noteId);
  check(name, saved === expect, { got: saved, want: expect, selAction });
  return { selAction, saved };
}

async function main() {
  const browser = await chromium.launch({ executablePath: EXE });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url());
  });

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  console.log('\n[1] 启动');
  check('Vditor IR 已挂载', await page.evaluate(() => !!document.querySelector('#edVditor.vditor .vditor-ir pre.vditor-reset')));
  check(
    '目录树顶层是 inbox / notes',
    await page.evaluate(() => {
      const t = document.querySelector('#tree').innerText;
      return t.includes('inbox') && t.includes('notes');
    })
  );

  const noteId = await page.evaluate(
    async (md) =>
      (
        await (
          await fetch('/api/notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dir: 'inbox', content: md, tags: [] }),
          })
        ).json()
      ).id,
    BASE_MD
  );

  console.log('\n[2] 工具条 10 按钮 × 选区三态');
  let r;
  r = await toolbarCase(page, noteId, '加粗：有选中包裹并保选区', {
    from: 0,
    to: 5,
    action: 'bold',
    expect: '**第一段文字**\n\n第二段文字\n',
  });
  check('加粗后仍选中原文', r && r.selAction === '第一段文字', r);
  await toolbarCase(page, noteId, '加粗：无选中插占位并选中占位', {
    from: 5,
    to: 5,
    action: 'bold',
    type: 'X',
    expect: '第一段文字**X**\n\n第二段文字\n',
  });
  r = await toolbarCase(page, noteId, '斜体', {
    from: 0,
    to: 5,
    action: 'italic',
    expect: '*第一段文字*\n\n第二段文字\n',
  });
  await toolbarCase(page, noteId, '标题：二级菜单选 H2', { from: 2, to: 2, action: 'head', headLevel: 2, expect: '## 第一段文字\n\n第二段文字\n' });
  await toolbarCase(page, noteId, '标题：二级菜单选 H5', { from: 2, to: 2, action: 'head', headLevel: 5, expect: '##### 第一段文字\n\n第二段文字\n' });
  await toolbarCase(page, noteId, '引用', { from: 0, to: 0, action: 'quote', expect: '> 第一段文字\n\n第二段文字\n' });
  await toolbarCase(page, noteId, '无序列表', { from: 0, to: 0, action: 'ul', expect: '- 第一段文字\n\n第二段文字\n' });
  await toolbarCase(page, noteId, '有序列表', { from: 0, to: 0, action: 'ol', expect: '1. 第一段文字\n\n第二段文字\n' });
  await toolbarCase(page, noteId, '行内代码', {
    from: 5,
    to: 5,
    action: 'code',
    type: 'X',
    expect: '第一段文字`X`\n\n第二段文字\n',
  });
  // 跨块选区 → 代码块（前后残余文字保留）
  await resetAndOpen(page, noteId, BASE_MD);
  await selectOffsets(page, 1, 10);
  await page.click('.tb[data-md="code"]');
  await page.waitForTimeout(300);
  const selBlock = await page.evaluate(() => getSelection().toString());
  const savedBlock = await saveAndGet(page, noteId);
  check(
    '跨行代码块：残余文字不丢且选中代码内容',
    savedBlock === '第\n\n```\n一段文字\n第二段文\n```\n\n字\n' && selBlock === '一段文字\n第二段文',
    { savedBlock, selBlock }
  );
  // 标题菜单选「正文」清除标题
  await toolbarCase(page, noteId, '标题菜单选正文清除标题', {
    from: 2,
    to: 2,
    action: 'head',
    headLevel: 0,
    expect: '第一段文字\n\n第二段文字\n',
  });
  await toolbarCase(page, noteId, '引用再点一次取消', {
    from: 0,
    to: 0,
    action: 'quote',
    again: true,
    expect: '第一段文字\n\n第二段文字\n',
  });
  await toolbarCase(page, noteId, '链接：有选中→选 URL 占位', {
    from: 0,
    to: 5,
    action: 'link',
    type: 'example.com',
    expect: '[第一段文字](example.com)\n\n第二段文字\n',
  });
  r = await toolbarCase(page, noteId, '链接：无选中→选文字占位', {
    from: 5,
    to: 5,
    action: 'link',
    type: '链接',
    expect: '第一段文字[链接](https://)\n\n第二段文字\n',
  });
  // 图片按钮：直接唤系统文件选择器，选完即上传并插入（不再插 attachments/ 占位）
  await resetAndOpen(page, noteId, BASE_MD);
  await selectOffsets(page, 5, 5);
  const [fc1] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.click('.tb[data-md="image"]'),
  ]);
  await fc1.setFiles({ name: 'pick.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') });
  await page.waitForTimeout(1200);
  const imgSaved = await saveAndGet(page, noteId);
  const im = imgSaved.match(/^第一段文字\n\n!\[pick\]\((\/attachments\/\d{4}\/\d{2}\/[^)]+\.png)\)\n\n第二段文字\n$/);
  check('图片按钮：选图后另起一行插入', !!im, imgSaved);
  if (im) {
    const st = await page.evaluate(async (u) => (await fetch(u)).status, im[1]);
    check('选图插入的图片可访问', st === 200, st);
  }
  // 多选：按选择顺序依次插入
  await resetAndOpen(page, noteId, BASE_MD);
  await selectOffsets(page, 5, 5);
  const [fc2] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.click('.tb[data-md="image"]'),
  ]);
  await fc2.setFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') },
    { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') },
  ]);
  await page.waitForTimeout(1800);
  const multiImg = await saveAndGet(page, noteId);
  const ia = multiImg.indexOf('\n\n![a](/attachments/');
  const ib = multiImg.indexOf('\n\n![b](/attachments/');
  check(
    '图片按钮：多选按序各占一行插入',
    ia >= 0 && ib > ia && multiImg.startsWith('第一段文字\n\n') && multiImg.endsWith('\n\n第二段文字\n'),
    multiImg
  );
  r = await toolbarCase(page, noteId, '表格：二级菜单选 2×2，光标落第一个表头格', {
    from: 5,
    to: 5,
    action: 'table',
    tableSize: [2, 2],
    type: 'A',
    expect: '第一段文字\n\n\n| A | 列 2 |\n| - | ---- |\n|   |      |\n\n第二段文字\n',
  });
  // 表格二级菜单（方案 B）：8×8 网格 + 常用尺寸预设
  await resetAndOpen(page, noteId, BASE_MD);
  await selectOffsets(page, 5, 5);
  await page.click('.tb[data-md="table"]');
  await page.waitForTimeout(250);
  const tmenu = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('#tableMenu .tcell')];
    return {
      open: !!document.querySelector('#tableMenu'),
      cells: cells.length,
      maxR: Math.max(...cells.map((e) => +e.dataset.r)),
      maxC: Math.max(...cells.map((e) => +e.dataset.c)),
      presets: [...document.querySelectorAll('#tableMenu .tchip')].map((e) => e.dataset.preset),
    };
  });
  check(
    '表格菜单：8×8 网格与常用尺寸预设',
    tmenu.open && tmenu.cells === 64 && tmenu.maxR === 8 && tmenu.maxC === 8 && tmenu.presets.join(',') === '2,2,3,3,4,4,6,4',
    tmenu
  );
  // 悬停预览尺寸
  await page.hover('#tableMenu .tcell[data-r="3"][data-c="4"]');
  await page.waitForTimeout(120);
  const thover = await page.evaluate(() => ({
    big: document.querySelector('#tableMenu .tbig-dim').textContent.trim(),
    foot: document.querySelector('#tableMenu .tfoot').textContent.trim(),
    on: document.querySelectorAll('#tableMenu .tcell.on').length,
  }));
  check('表格菜单：悬停预览 3 × 4 行列数', thover.big === '3 × 4' && thover.foot.includes('3 行 × 4 列') && thover.on === 12, thover);
  // 拖动选择 5 行 × 3 列后松手插入
  const c11 = await page.locator('#tableMenu .tcell[data-r="1"][data-c="1"]').boundingBox();
  const c53 = await page.locator('#tableMenu .tcell[data-r="5"][data-c="3"]').boundingBox();
  await page.mouse.move(c11.x + c11.width / 2, c11.y + c11.height / 2);
  await page.mouse.down();
  await page.mouse.move(c53.x + c53.width / 2, c53.y + c53.height / 2, { steps: 6 });
  await page.waitForTimeout(120);
  const dragDim = await page.evaluate(() => document.querySelector('#tableMenu .tbig-dim')?.textContent.trim());
  await page.mouse.up();
  await page.waitForTimeout(300);
  const dragSaved = await saveAndGet(page, noteId);
  const dragLines = dragSaved.split('\n').filter((l) => l.startsWith('|'));
  check(
    '表格菜单：拖动 5 行 3 列松手插入，菜单关闭',
    dragDim === '5 × 3' && dragLines.length === 6 && dragLines[0].includes('列 3') && !(await page.evaluate(() => !!document.querySelector('#tableMenu'))),
    { dragDim, dragLines }
  );
  // 常用尺寸预设 4×4 一键插入
  await resetAndOpen(page, noteId, BASE_MD);
  await selectOffsets(page, 5, 5);
  await page.click('.tb[data-md="table"]');
  await page.waitForTimeout(200);
  await page.click('#tableMenu .tchip[data-preset="4,4"]');
  await page.waitForTimeout(300);
  const presetSaved = await saveAndGet(page, noteId);
  const presetLines = presetSaved.split('\n').filter((l) => l.startsWith('|'));
  check(
    '表格菜单：预设 4×4 插入 4 列 4 行表格',
    presetSaved.startsWith('第一段文字\n\n') && presetLines.length === 5 && presetLines[0].includes('列 4'),
    { presetLines }
  );
  // Esc 关闭菜单，不插入表格
  await resetAndOpen(page, noteId, BASE_MD);
  await selectOffsets(page, 5, 5);
  await page.click('.tb[data-md="table"]');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('表格菜单：Esc 关闭', !(await page.evaluate(() => !!document.querySelector('#tableMenu'))));

  console.log('\n[3] 撤销回到原文');
  await toolbarCase(page, noteId, '加粗后 Ctrl+Z', {
    from: 0,
    to: 5,
    action: 'bold',
    undo: true,
    expect: '第一段文字\n\n第二段文字\n',
  });

  console.log('\n[3b] 撤销不多退一步（输入后立刻 Ctrl+Z）');
  await resetAndOpen(page, noteId, '撤销基线\n');
  await page.locator('#edVditor .vditor-ir pre.vditor-reset').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('AAA');
  await page.waitForTimeout(1100); // 等这一次编辑进入撤销栈
  await page.keyboard.type('BBB');
  await page.waitForTimeout(80); // 不等 undoDelay(800ms) 快照，立刻撤销
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);
  const undoMd = await saveAndGet(page, noteId);
  check(
    'Ctrl+Z 只回退最后一次编辑，不多退一步',
    undoMd.startsWith('撤销基线') && undoMd.includes('AAA') && !undoMd.includes('BBB'),
    { got: undoMd }
  );

  console.log('\n[4] 保存按钮：三态与手动保存');
  await resetAndOpen(page, noteId, BASE_MD);
  const toolsLeft0 = await page.evaluate(() => document.querySelector('#mdTools').getBoundingClientRect().left);
  const saveBtn0 = await page.evaluate(() => {
    const b = document.querySelector('#saveState');
    return { tag: b.tagName, state: b.dataset.state, text: document.querySelector('#saveText').textContent, w: b.getBoundingClientRect().width };
  });
  check('保存状态是可点击按钮且初始为「已保存」', saveBtn0.tag === 'BUTTON' && saveBtn0.state === 'saved' && saveBtn0.text === '已保存', saveBtn0);
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.locator('#edVditor .vditor-ir pre.vditor-reset').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('X');
  await page.waitForTimeout(900);
  const dirty = await page.evaluate(() => ({
    state: document.querySelector('#saveState').dataset.state,
    text: document.querySelector('#saveText').textContent,
    left: document.querySelector('#mdTools').getBoundingClientRect().left,
    w: document.querySelector('#saveState').getBoundingClientRect().width,
  }));
  check('输入后按钮变金色「保存」', dirty.state === 'dirty' && dirty.text === '保存', dirty);
  // 手动点击保存按钮（手机端没有 Ctrl+S，全靠它）
  await page.click('#saveState');
  await page.waitForTimeout(800);
  const saved = await page.evaluate(async (id) => ({
    state: document.querySelector('#saveState').dataset.state,
    text: document.querySelector('#saveText').textContent,
    left: document.querySelector('#mdTools').getBoundingClientRect().left,
    w: document.querySelector('#saveState').getBoundingClientRect().width,
    content: (await (await fetch('/api/notes/' + id)).json()).content,
  }), noteId);
  check('点保存按钮后落盘并回到描边「已保存」', saved.state === 'saved' && saved.text === '已保存' && saved.content.trimEnd().endsWith('X'), saved);
  check('保存按钮宽度固定，工具条不随状态跳动', saveBtn0.w === dirty.w && dirty.w === saved.w && dirty.left === toolsLeft0 && saved.left === toolsLeft0, {
    saveBtn0: saveBtn0.w,
    dirty: dirty.w,
    saved: saved.w,
    toolsLeft0,
    dirtyLeft: dirty.left,
    savedLeft: saved.left,
  });

  console.log('\n[5] 空稿不落盘');
  const before = (await apiGet(page, '/api/notes?limit=200')).body.items.length;
  await page.click('#newBtn');
  await page.waitForTimeout(300);
  const emptyState = await page.evaluate(() => ({
    state: document.querySelector('#saveState').dataset.state,
    text: document.querySelector('#saveText').textContent,
  }));
  await page.click('#newBtn');
  await page.waitForTimeout(400);
  const after = (await apiGet(page, '/api/notes?limit=200')).body.items.length;
  check('空稿状态文案', emptyState.state === 'empty' && emptyState.text === '空笔记', emptyState);
  check('空稿切走不产生文件', before === after, { before, after });

  console.log('\n[6] 预览');
  await resetAndOpen(page, noteId, '# 我的标题\n\n正文段落 #工作 结束\n');
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(600);
  const pv = await page.evaluate(() => ({
    previewHidden: document.querySelector('#preview').hidden,
    toolsHidden: document.querySelector('#mdTools').hidden,
    edHidden: document.querySelector('#edWrap').hidden,
    h: document.querySelector('#preview h1')?.textContent,
    tag: document.querySelector('#preview .md-tag')?.dataset.tag,
    img: document.querySelector('#preview img') ? true : false,
  }));
  check('预览显示、工具条隐藏、编辑区隐藏', !pv.previewHidden && pv.toolsHidden && pv.edHidden, pv);
  check('预览渲染标题与 #标签', pv.h === '我的标题' && pv.tag === '工作', pv);
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(400);

  console.log('\n[7] 粘贴图片上传');
  await resetAndOpen(page, noteId, '图片\n');
  await page.locator('#edVditor .vditor-ir pre.vditor-reset').click();
  await page.keyboard.press('Control+End');
  await page.waitForTimeout(150);
  await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const file = new File([arr], 'shot.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const el = document.querySelector('#edVditor .vditor-ir pre.vditor-reset');
    el.focus();
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG_1X1);
  await page.waitForTimeout(1400);
  const afterPaste = await saveAndGet(page, noteId);
  const m = afterPaste.match(/!\[[^\]]*\]\((\/attachments\/[^)]+)\)/);
  check('正文写入了 attachments 路径', !!m, afterPaste);
  if (m) {
    const st = await page.evaluate(async (u) => (await fetch(u)).status, m[1]);
    check('上传的图片可访问', st === 200, st);
  }
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(600);
  const imgOk = await page.evaluate(() => {
    const img = document.querySelector('#preview img');
    return img ? { complete: img.complete, w: img.naturalWidth, src: img.getAttribute('src') } : null;
  });
  check('预览里图片能加载', !!imgOk && imgOk.complete && imgOk.w > 0, imgOk);
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(400);

  console.log('\n[8] 回收站：删除 / 恢复 / 彻底删除');
  await resetAndOpen(page, noteId, '回收测试\n');
  await page.click('#deleteBtn');
  await page.waitForTimeout(800);
  let trash = (await apiGet(page, '/api/trash')).body.items;
  check('删除后进回收站', trash.some((t) => t.id === noteId), trash);
  await page.click('#setBtn');
  await page.waitForTimeout(200);
  await page.click('#setTrash');
  await page.waitForTimeout(600);
  const tv = await page.evaluate(() => ({
    viewTrash: document.body.classList.contains('view-trash'),
    text: document.querySelector('#trashView').innerText,
  }));
  check('回收站视图显示条目与剩余天数', tv.viewTrash && tv.text.includes('剩 30 天'), tv.text.slice(0, 120));
  await page.click('.trash-row [data-act="restore"]');
  await page.waitForTimeout(700);
  trash = (await apiGet(page, '/api/trash')).body.items;
  check('恢复后回收站为空', trash.length === 0, trash);
  await page.click('#trashBack');
  await page.waitForTimeout(300);

  // 彻底删除：另建一篇删掉，再在回收站视图里彻底删除（带二次确认）
  const note2 = await page.evaluate(async () => {
    const n = await (
      await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: 'inbox', content: '待彻底删除\n', tags: [] }),
      })
    ).json();
    await fetch('/api/notes/' + n.id, { method: 'DELETE' });
    return n.id;
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await page.click('#setBtn');
  await page.waitForTimeout(200);
  await page.click('#setTrash');
  await page.waitForTimeout(500);
  await page.click('.trash-row [data-act="destroy"]');
  await page.waitForTimeout(350);
  const confirmShown = await page.evaluate(() => document.querySelector('#confirm').classList.contains('open'));
  await page.click('#confirmYes');
  await page.waitForTimeout(700);
  trash = (await apiGet(page, '/api/trash')).body.items;
  const stDestroyed = await page.evaluate(async (id) => (await fetch('/api/notes/' + id)).status, note2);
  check('彻底删除需二次确认并生效', confirmShown && trash.length === 0 && stDestroyed === 404, {
    confirmShown,
    trash,
    stDestroyed,
  });
  errors.length = 0; // 上面故意探测了已彻底删除笔记的 404
  await page.click('#trashBack');
  await page.waitForTimeout(300);

  console.log('\n[8b] 删除当前笔记后自动打开同目录相邻笔记');
  const delDir = 'inbox';
  const delNotes = await page.evaluate(async (dir) => {
    const out = [];
    for (const t of ['邻居A', '邻居B', '邻居C']) {
      const r = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir, content: t + '\n', tags: [] }),
      });
      out.push((await r.json()).id);
    }
    return out;
  }, delDir);
  const neighbor = await page.evaluate(async (dir) => {
    const roots = (await (await fetch('/api/tree')).json()).roots;
    const find = (list) => {
      for (const n of list) {
        if (n.path === dir) return n;
        const hit = find(n.dirs);
        if (hit) return hit;
      }
      return null;
    };
    const node = find(roots);
    const ids = node ? node.notes.map((n) => n.id) : [];
    const i = 1;
    return { ids, cur: ids[i], expect: ids[i + 1] || ids[i - 1] || null };
  }, delDir);
  await uiPut(page, { theme: 'dark', autosaveMin: 5, collapsed: {}, selected: neighbor.cur, dir: delDir, tag: null });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.click('#deleteBtn');
  await page.waitForTimeout(900);
  const afterDel = await page.evaluate(() => ({
    cur: document.querySelector('.tree-note[aria-current="true"]')?.dataset.id || null,
    noteShown: !document.querySelector('#editorWrap')?.hidden,
  }));
  check(
    '删除当前笔记后打开同目录相邻笔记',
    !!neighbor.expect && afterDel.cur === neighbor.expect && afterDel.noteShown,
    { neighbor, afterDel, delNotes }
  );

  console.log('\n[9] 主题切换与会话偏好');
  await page.click('#setBtn');
  await page.waitForTimeout(200);
  await page.click('#setPop .seg-btn[data-theme-val="light"]');
  await page.waitForTimeout(600);
  const light = await page.evaluate(async () => ({
    html: document.documentElement.dataset.theme,
    vdDark: document.querySelector('#edVditor').classList.contains('vditor--dark'),
    href: document.querySelector('#vditorContentTheme')?.getAttribute('href'),
    ui: await (await fetch('/api/ui')).json(),
  }));
  check(
    '浅色主题：Vditor 同步换肤并写入 /api/ui',
    light.html === 'light' && !light.vdDark && light.href.includes('light.css') && light.ui.theme === 'light',
    light
  );
  await page.click('#setPop .seg-btn[data-theme-val="dark"]');
  await page.waitForTimeout(400);
  // 外观「自动」跟随系统深浅色
  await page.emulateMedia({ colorScheme: 'light' });
  await page.click('#setPop .seg-btn[data-theme-val="auto"]');
  await page.waitForTimeout(500);
  const autoLight = await page.evaluate(async () => ({
    html: document.documentElement.dataset.theme,
    vdDark: document.querySelector('#edVditor').classList.contains('vditor--dark'),
    ui: (await (await fetch('/api/ui')).json()).theme,
  }));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(450);
  const autoDark = await page.evaluate(() => ({
    html: document.documentElement.dataset.theme,
    vdDark: document.querySelector('#edVditor').classList.contains('vditor--dark'),
  }));
  check(
    '外观自动：跟随系统浅色 / 深色并写入 /api/ui',
    autoLight.html === 'light' && !autoLight.vdDark && autoLight.ui === 'auto' && autoDark.html === 'dark' && autoDark.vdDark,
    { autoLight, autoDark }
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.click('#setPop .seg-btn[data-theme-val="dark"]');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  console.log('\n[10] 目录新建与移动');
  await page.click('#newDirBtn');
  await page.waitForTimeout(200);
  await page.fill('#newDirInput', '测试目录/子');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const dirShown = await page.evaluate(() => document.querySelector('#tree').innerText.includes('测试目录'));
  check('新建分级目录', dirShown);
  await resetAndOpen(page, noteId, '移动测试\n');
  await page.click('#dirPick');
  await page.waitForTimeout(300);
  await page.click('#dirPop .pop-item[data-dir="inbox/测试目录/子"]');
  await page.waitForTimeout(800);
  const stSame = await page.evaluate(async (id) => (await fetch('/api/notes/' + id)).status, noteId);
  const movedNote = await page.evaluate(async (id) => (await fetch('/api/notes/' + id)).json(), noteId);
  check(
    '移动笔记后 id 不变、dir 跟随目录',
    stSame === 200 && movedNote.dir === 'inbox/测试目录/子',
    { stSame, dir: movedNote.dir }
  );
  await page.evaluate(
    (id) =>
      fetch('/api/notes/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, dir: 'inbox', index: 0 }),
      }),
    noteId
  );
  await page.evaluate(async (id) => fetch('/api/notes/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '第一段文字\n\n第二段文字\n', tags: [] }) }), noteId);

  console.log('\n[10b] 目录树拖拽排序');
  const dragIds = await page.evaluate(async () => {
    const mk = async (content) => {
      const r = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir: 'inbox', content, tags: [] }),
      });
      return (await r.json()).id;
    };
    return { a: await mk('拖拽甲\n'), b: await mk('拖拽乙\n') };
  });
  // 新笔记落顶部：顺序 [乙, 甲]
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const inboxIds = () =>
    page.evaluate(async () => {
      const roots = (await (await fetch('/api/tree')).json()).roots;
      return roots.find((r) => r.path === 'inbox').notes.map((n) => n.id);
    });
  let order = await inboxIds();
  check('新笔记落在目录顶部', order[0] === dragIds.b && order[1] === dragIds.a, order);
  // 把「甲」拖到「乙」上半部分 → 甲排到乙前面
  await synthDrag(page, `.tree-note[data-id="${dragIds.a}"]`, `.tree-note[data-id="${dragIds.b}"]`, 'before');
  order = await inboxIds();
  check('拖拽笔记同目录重排', order[0] === dragIds.a && order[1] === dragIds.b, order);
  // 把「甲」拖进 测试目录/子（拖到目录行中部）
  await synthDrag(page, `.tree-note[data-id="${dragIds.a}"]`, `.tree-dir[data-dir="inbox/测试目录/子"]`, 'into');
  const afterDrop = await page.evaluate(async (id) => (await fetch('/api/notes/' + id)).json(), dragIds.a);
  check('拖拽笔记跨目录移动', afterDrop.dir === 'inbox/测试目录/子', afterDrop.dir);
  // 把子目录拖到 notes 顶层（跨父移动）
  await synthDrag(page, `.tree-dir[data-dir="inbox/测试目录/子"]`, `.tree-dir[data-dir="notes"]`, 'into');
  const dirMoved = await page.evaluate(async () => {
    const roots = (await (await fetch('/api/tree')).json()).roots;
    const notesRoot = roots.find((r) => r.path === 'notes');
    return notesRoot.dirs.map((d) => d.path);
  });
  check('拖拽目录跨父移动', dirMoved.includes('notes/子'), dirMoved);
  // 清理拖拽测试数据，不影响后续用例
  await page.evaluate(
    async ({ a, b }) => {
      await fetch('/api/notes/' + a, { method: 'DELETE' });
      await fetch('/api/notes/' + b, { method: 'DELETE' });
    },
    dragIds
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  console.log('\n[11] 命令面板');
  await resetAndOpen(page, noteId, '# 搜索关键词ZZ\n\n正文\n');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(350);
  await page.keyboard.type('关键词ZZ');
  await page.waitForTimeout(600);
  const pal = await page.evaluate(() => ({
    open: document.querySelector('#palette').classList.contains('open'),
    items: [...document.querySelectorAll('.palette-item')].map((e) => e.innerText.replace(/\n/g, ' / ')),
    marks: [...document.querySelectorAll('.palette-item mark')].map((e) => e.textContent),
  }));
  check('搜索命中并高亮', pal.open && pal.items.some((x) => x.includes('搜索关键词ZZ')) && pal.marks.includes('关键词ZZ'), pal);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  check('回车打开命中笔记', await page.evaluate(() => !document.querySelector('#editorWrap').hidden));

  console.log('\n[11b] 失焦即保存 / 打印 / 笔记右键菜单');
  await resetAndOpen(page, noteId, '失焦前\n');
  await page.locator('#edVditor .vditor-ir pre.vditor-reset').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('BLUR');
  await page.waitForTimeout(100);
  await page.click('.meta-row');
  await page.waitForTimeout(500);
  const blurSaved = await page.evaluate(async (id) => (await (await fetch('/api/notes/' + id)).json()).content, noteId);
  check('光标离开编辑器即保存（不等切窗口/自动间隔）', blurSaved.includes('BLUR'), blurSaved);

  await resetAndOpen(page, noteId, '# 打印标题\n\n正文\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
  await page.evaluate(() => {
    window.print = () => {
      window.__printed = true;
    };
  });
  await page.click('#printBtn');
  await page.waitForTimeout(300);
  const printInfo = await page.evaluate(() => ({
    printed: window.__printed,
    h1: document.querySelector('#printDoc h1')?.textContent,
    table: !!document.querySelector('#printDoc table'),
    th: [...document.querySelectorAll('#printDoc th')].map((e) => e.textContent),
  }));
  check(
    '打印按钮生成含标题与表格的打印文档并调用 window.print',
    printInfo.printed && printInfo.h1 === '打印标题' && printInfo.table && printInfo.th.join(',') === 'A,B',
    printInfo
  );

  const ctxNote = await page.evaluate(async () => {
    const r = await fetch('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: 'inbox', content: '右键原笔记\n\n正文\n', tags: [] }),
    });
    return r.json();
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await page.click(`.tree-note[data-id="${ctxNote.id}"]`, { button: 'right' });
  await page.waitForTimeout(250);
  const ctxMenu = await page.evaluate(() => ({
    show: !!document.querySelector('#noteCtx'),
    acts: [...document.querySelectorAll('#noteCtx .ctx-item')].map((e) => e.dataset.act),
  }));
  check('右键笔记出现复制 / 删除菜单', ctxMenu.show && ctxMenu.acts.join(',') === 'copy,delete', ctxMenu);
  await page.click('#noteCtx [data-act="copy"]');
  await page.waitForTimeout(700);
  const copied = await page.evaluate(async (srcId) => {
    const roots = (await (await fetch('/api/tree')).json()).roots;
    const inbox = roots.find((r) => r.path === 'inbox');
    const hit = inbox.notes.find((n) => n.id !== srcId && n.title.startsWith('右键原笔记') && n.title.endsWith('- 复制'));
    if (!hit) return null;
    const body = await (await fetch('/api/notes/' + hit.id)).json();
    return { id: hit.id, dir: hit.dir, title: hit.title, content: body.content };
  }, ctxNote.id);
  check(
    '复制：同目录生成标题带“- 复制”后缀的笔记',
    !!copied && copied.dir === 'inbox' && copied.title === '右键原笔记 - 复制' && copied.content.startsWith('右键原笔记 - 复制\n\n正文'),
    copied
  );
  if (copied) {
    await page.click(`.tree-note[data-id="${copied.id}"]`, { button: 'right' });
    await page.waitForTimeout(200);
    await page.click('#noteCtx [data-act="delete"]');
    await page.waitForTimeout(700);
    const del = await page.evaluate(async (cid) => ({
      confirmOpen: document.querySelector('#confirm').classList.contains('open'),
      inTrash: (await (await fetch('/api/trash')).json()).items.some((t) => t.id === cid),
      inTree: !!document.querySelector(`.tree-note[data-id="${cid}"]`),
      ctxOpen: !!document.querySelector('#noteCtx'),
    }), copied.id);
    check('删除：不弹确认框直接进回收站', !del.confirmOpen && del.inTrash && !del.inTree && !del.ctxOpen, del);
  }
  await page.evaluate(async (id) => fetch('/api/notes/' + id, { method: 'DELETE' }), ctxNote.id);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  console.log('\n[12] 离开页面时落盘');
  await resetAndOpen(page, noteId, '离开前\n');
  await page.locator('#edVditor .vditor-ir pre.vditor-reset').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('LEAVE');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const leaveSaved = await page.evaluate(async (id) => (await (await fetch('/api/notes/' + id)).json()).content, noteId);
  check('未等防抖直接刷新，内容已落盘', leaveSaved.includes('LEAVE'), leaveSaved);

  check('全程无控制台错误 / 4xx / 5xx', errors.length === 0, [...new Set(errors)].slice(0, 8));

  console.log(`\n结果：${passed} 通过，${failed} 失败`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
