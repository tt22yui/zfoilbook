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

async function toolbarCase(page, noteId, name, { from, to, action, again, type, undo, expect }) {
  await resetAndOpen(page, noteId, BASE_MD);
  const selRes = await selectOffsets(page, from === undefined ? 0 : from, to === undefined ? 0 : to);
  if (!selRes.startsWith('ok')) {
    check(name + ' (选区)', false, selRes);
    return;
  }
  if (action) {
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
  await toolbarCase(page, noteId, '标题', { from: 2, to: 2, action: 'head', expect: '## 第一段文字\n\n第二段文字\n' });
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
  // 再点一次取消（行级前缀开关）
  await toolbarCase(page, noteId, '标题再点一次取消', {
    from: 2,
    to: 2,
    action: 'head',
    again: true,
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
  const im = imgSaved.match(/^第一段文字!\[pick\]\((\/attachments\/\d{4}\/\d{2}\/[^)]+\.png)\)\n\n第二段文字\n$/);
  check('图片按钮：选图后直接插入光标处', !!im, imgSaved);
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
  const ia = multiImg.indexOf('![a](/attachments/');
  const ib = multiImg.indexOf('![b](/attachments/');
  check('图片按钮：多选按序插入两张', ia >= 0 && ib > ia && multiImg.startsWith('第一段文字'), multiImg);
  r = await toolbarCase(page, noteId, '表格：光标落第一个表头格', {
    from: 5,
    to: 5,
    action: 'table',
    type: 'A',
    expect: '第一段文字\n\n\n| A | 列 2 |\n| - | ---- |\n|   |      |\n\n第二段文字\n',
  });

  console.log('\n[3] 撤销回到原文');
  await toolbarCase(page, noteId, '加粗后 Ctrl+Z', {
    from: 0,
    to: 5,
    action: 'bold',
    undo: true,
    expect: '第一段文字\n\n第二段文字\n',
  });

  console.log('\n[4] 保存三态与顶栏不跳');
  await resetAndOpen(page, noteId, BASE_MD);
  const toolsLeft0 = await page.evaluate(() => document.querySelector('#mdTools').getBoundingClientRect().left);
  const saveWidth = await page.evaluate(() => document.querySelector('#saveText').getBoundingClientRect().width);
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.locator('#edVditor .vditor-ir pre.vditor-reset').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('X');
  await page.waitForTimeout(900);
  const dirty = await page.evaluate(() => ({
    state: document.querySelector('#saveState').dataset.state,
    text: document.querySelector('#saveText').textContent,
    left: document.querySelector('#mdTools').getBoundingClientRect().left,
  }));
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(700);
  const saved = await page.evaluate(() => ({
    state: document.querySelector('#saveState').dataset.state,
    text: document.querySelector('#saveText').textContent,
    left: document.querySelector('#mdTools').getBoundingClientRect().left,
  }));
  check('输入后是「未保存」', dirty.state === 'dirty' && dirty.text.startsWith('未保存'), dirty);
  check('保存后是「已保存」', saved.state === 'saved' && saved.text.startsWith('已保存'), saved);
  check('保存文案宽度固定', saveWidth >= 100, saveWidth);
  check('工具条位置不随保存状态变化', dirty.left === toolsLeft0 && saved.left === toolsLeft0, {
    toolsLeft0,
    dirty: dirty.left,
    saved: saved.left,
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
  check('空稿三态文案', emptyState.state === 'empty' && emptyState.text === '空笔记 · 不会保存', emptyState);
  check('空稿切走不产生文件', before === after, { before, after });

  console.log('\n[6] 预览');
  await resetAndOpen(page, noteId, '# 我的标题\n\n正文段落 #工作 结束\n');
  await page.keyboard.press('Control+e');
  await page.waitForTimeout(600);
  const pv = await page.evaluate(() => ({
    previewHidden: document.querySelector('#preview').hidden,
    toolsHidden: document.querySelector('#mdTools').hidden,
    edHidden: document.querySelector('#edWrap').hidden,
    h: document.querySelector('#preview h2')?.textContent,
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
