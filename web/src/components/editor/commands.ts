import type Vditor from 'vditor'

export type MdAction = 'bold' | 'italic' | 'head' | 'quote' | 'ul' | 'ol' | 'code' | 'link' | 'image' | 'table'

const WBR = '<wbr>'

function escHTMLText(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
}

function editorEl(vd: Vditor): HTMLElement {
  return vd.vditor.ir!.element
}

function lute(vd: Vditor) {
  return vd.vditor.lute
}

function currentRange(el: HTMLElement): Range | null {
  const s = window.getSelection()
  if (!s || s.rangeCount === 0) return null
  const r = s.getRangeAt(0)
  if (!el.contains(r.commonAncestorContainer)) return null
  return r
}

/** 选区所在的最外层内容块（vditor-reset 的直接子元素） */
function topBlock(el: HTMLElement, node: Node | null): HTMLElement | null {
  if (!node) return null
  let cur: Node | null = node
  while (cur && cur.parentNode !== el) cur = cur.parentNode
  if (!cur || cur.nodeType !== 1) return null
  const tag = (cur as HTMLElement).tagName
  if (tag === 'WBR' || tag === 'BR') return null
  return cur as HTMLElement
}

function topBlocks(el: HTMLElement): HTMLElement[] {
  return Array.from(el.children).filter((c): c is HTMLElement => {
    if (c.nodeType !== 1) return false
    const tag = (c as HTMLElement).tagName
    return tag !== 'WBR' && tag !== 'BR'
  })
}

function selectedBlocks(el: HTMLElement, r: Range): HTMLElement[] {
  const blocks = topBlocks(el)
  if (!blocks.length) return []
  if (r.collapsed) {
    const b = topBlock(el, r.startContainer)
    if (b) return [b]
    if (r.startContainer === el) {
      const idx = Math.min(Math.max(r.startOffset, 0), blocks.length - 1)
      return [blocks[idx]]
    }
    return [blocks[blocks.length - 1]]
  }
  const sb = topBlock(el, r.startContainer)
  const eb = topBlock(el, r.endContainer)
  let si = sb ? blocks.indexOf(sb) : r.startContainer === el ? r.startOffset : 0
  let ei = eb ? blocks.indexOf(eb) : r.endContainer === el ? r.endOffset - 1 : blocks.length - 1
  if (si < 0) si = 0
  if (ei < 0) ei = 0
  if (ei < si) ei = si
  return blocks.slice(si, Math.min(ei, blocks.length - 1) + 1)
}

function blockMd(vd: Vditor, block: HTMLElement): string {
  return lute(vd)
    .VditorIRDOM2Md(block.outerHTML)
    .replace(/\n+$/, '')
}

/** 块内某边界点之前的纯文本 */
function textBefore(block: HTMLElement, container: Node, offset: number): string {
  const r = document.createRange()
  r.selectNodeContents(block)
  try {
    r.setEnd(container, offset)
  } catch {
    return ''
  }
  return r.toString()
}

/** 块内某边界点之后的纯文本 */
function textAfter(block: HTMLElement, container: Node, offset: number): string {
  const r = document.createRange()
  r.selectNodeContents(block)
  try {
    r.setStart(container, offset)
  } catch {
    return ''
  }
  return r.toString()
}

/** 取某块里被当前选区覆盖到的文本 */
function coveredText(block: HTMLElement, r: Range): string {
  const br = document.createRange()
  br.selectNodeContents(block)
  const out = document.createRange()
  if (r.compareBoundaryPoints(Range.START_TO_START, br) > 0) {
    out.setStart(r.startContainer, r.startOffset)
  } else {
    out.setStart(block, 0)
  }
  if (r.compareBoundaryPoints(Range.END_TO_END, br) < 0) {
    out.setEnd(r.endContainer, r.endOffset)
  } else {
    out.setEnd(block, block.childNodes.length)
  }
  return out.toString()
}

/** Vditor 在 input 之后只消费掉第一个 wbr；剩下的那个是“选区终点” */
function selectBetweenWbrs(el: HTMLElement): void {
  const s = window.getSelection()
  if (!s || s.rangeCount === 0) return
  const live = s.getRangeAt(0)
  const scope = topBlock(el, live.startContainer) || el
  const wbr = scope.querySelector('wbr') || el.querySelector('wbr')
  if (!wbr) return
  const r = document.createRange()
  try {
    r.setStart(live.startContainer, live.startOffset)
    r.setEndBefore(wbr)
  } catch {
    return
  }
  wbr.remove()
  s.removeAllRanges()
  s.addRange(r)
}

/** 让 Vditor 重新解析当前块（和用户输入走同一条 input 管线，自然进 undo 栈） */
function reparse(vd: Vditor): void {
  const el = editorEl(vd)
  el.focus()
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
}

/** 用一段「带 <wbr> 的 Markdown 原文」替换掉这些块，再交给 Lute 重新渲染 */
function replaceBlocks(vd: Vditor, blocks: HTMLElement[], rawMdWithWbr: string, keepSelection: boolean): void {
  if (!blocks.length) return
  const el = editorEl(vd)
  const p = document.createElement('p')
  p.setAttribute('data-block', '0')
  p.innerHTML = rawMdWithWbr
    .split(WBR)
    .map(escHTMLText)
    .join(WBR)
  if (!p.querySelector('wbr')) p.insertAdjacentHTML('beforeend', WBR)
  blocks[0].parentNode!.insertBefore(p, blocks[0])
  blocks.forEach((b) => b.remove())

  const s = window.getSelection()!
  const r = document.createRange()
  r.setStart(p, 0)
  r.collapse(true)
  s.removeAllRanges()
  s.addRange(r)
  reparse(vd)
  if (keepSelection) selectBetweenWbrs(el)
}

/** 行内插入：execCommand 会触发原生 input，Vditor 监听后重渲染当前块 */
function insertInline(el: HTMLElement, html: string): boolean {
  el.focus()
  return document.execCommand('insertHTML', false, html)
}

/** 选中某个 IR 标记（链接/图片的 URL 占位）里的文本 */
function selectMarker(block: HTMLElement, live: Range, selector: string, text: string): boolean {
  const cands = Array.from(block.querySelectorAll<HTMLElement>(selector)).filter((e) => e.textContent === text)
  if (!cands.length) return false
  let pick = cands[cands.length - 1]
  for (const c of cands) {
    const cr = document.createRange()
    cr.selectNodeContents(c)
    if (cr.compareBoundaryPoints(Range.END_TO_START, live) <= 0) pick = c
  }
  pick.closest('.vditor-ir__node')?.classList.add('vditor-ir__node--expand')
  const r = document.createRange()
  r.selectNodeContents(pick)
  const s = window.getSelection()!
  s.removeAllRanges()
  s.addRange(r)
  return true
}

function wrapInline(vd: Vditor, marker: string, placeholder: string): void {
  const el = editorEl(vd)
  const r = currentRange(el)
  if (!r) return
  const sel = r.toString()
  const body = sel || placeholder
  const html = escHTMLText(marker) + WBR + escHTMLText(body) + WBR + escHTMLText(marker)
  if (!insertInline(el, html)) return
  selectBetweenWbrs(el)
}

function togglePrefix(kind: 'quote' | 'ul' | 'ol', md: string): string {
  const lines = md.split('\n')
  if (kind === 'quote') {
    const p = '> '
    const on = lines.every((l) => !l.trim() || l.startsWith(p))
    return lines
      .map((l) => (!l.trim() ? l : on ? l.slice(p.length) : p + l.replace(/^>\s?/, '')))
      .join('\n')
  }
  if (kind === 'ul') {
    const p = '- '
    const on = lines.every((l) => !l.trim() || l.startsWith(p))
    return lines
      .map((l) => (!l.trim() ? l : on ? l.slice(p.length) : p + l.replace(/^([-*+]|\d+\.)\s+/, '')))
      .join('\n')
  }
  const on = lines.every((l) => !l.trim() || /^\d+\.\s+/.test(l))
  let i = 0
  return lines
    .map((l) => {
      if (!l.trim()) return l
      if (on) return l.replace(/^\d+\.\s+/, '')
      i++
      return i + '. ' + l.replace(/^([-*+]|\d+\.)\s+/, '')
    })
    .join('\n')
}

function toggleHead(md: string): string {
  const m = md.match(/^(#{1,6})\s+/)
  return m ? md.slice(m[0].length) : '## ' + md
}

/** 在当前光标处直接插入一张已上传的图片（![alt](url)），走原生 input 管线以进 undo 栈 / 触发保存 */
export function insertImage(vd: Vditor, url: string, alt = '图片'): boolean {
  if (!vd || !vd.vditor || !vd.vditor.ir) return false
  const el = editorEl(vd)
  if (!currentRange(el)) {
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    const s = window.getSelection()
    if (!s) return false
    s.removeAllRanges()
    s.addRange(range)
  }
  const html = '![' + escHTMLText(alt) + '](' + escHTMLText(url) + ')' + WBR
  return insertInline(el, html)
}

export function runAction(vd: Vditor, kind: MdAction): void {
  if (!vd || !vd.vditor || !vd.vditor.ir) return
  const el = editorEl(vd)
  const r = currentRange(el)
  if (!r) return

  switch (kind) {
    case 'bold':
      wrapInline(vd, '**', '粗体')
      return
    case 'italic':
      wrapInline(vd, '*', '斜体')
      return

    case 'head': {
      const blocks = selectedBlocks(el, r)
      if (!blocks.length) return
      const md = blocks.map((b) => toggleHead(blockMd(vd, b))).join('\n')
      replaceBlocks(vd, blocks, md + WBR, false)
      return
    }

    case 'quote':
    case 'ul':
    case 'ol': {
      const blocks = selectedBlocks(el, r)
      if (!blocks.length) return
      const md = togglePrefix(kind, blocks.map((b) => blockMd(vd, b)).join('\n'))
      replaceBlocks(vd, blocks, md + WBR, false)
      return
    }

    case 'code': {
      const blocks = selectedBlocks(el, r)
      const multi = !r.collapsed && (blocks.length > 1 || r.toString().includes('\n'))
      if (!multi) {
        wrapInline(vd, '`', 'code')
        return
      }
      if (!blocks.length) return
      const first = blocks[0]
      const last = blocks[blocks.length - 1]
      const text =
        blocks.length > 1
          ? blocks.map((b) => coveredText(b, r)).join('\n')
          : r.toString()
      // 首块选区之前 / 末块选区之后的残余文字不能丢：拆成前后两段保留
      let prefix = ''
      let suffix = ''
      if (first.contains(r.startContainer)) prefix = textBefore(first, r.startContainer, r.startOffset)
      if (last.contains(r.endContainer)) suffix = textAfter(last, r.endContainer, r.endOffset)
      let raw = ''
      if (prefix.trim()) raw += prefix + '\n\n'
      raw += '```\n' + WBR + text + WBR + '\n```'
      if (suffix.trim()) raw += '\n\n' + suffix
      replaceBlocks(vd, blocks, raw, true)
      return
    }

    case 'link': {
      const sel = r.toString().replace(/\n+/g, ' ')
      if (sel) {
        const html = '[' + escHTMLText(sel) + '](https://)' + WBR
        if (!insertInline(el, html)) return
        const s = window.getSelection()!
        const live = s.getRangeAt(0)
        const block = topBlock(el, live.startContainer)
        if (block) selectMarker(block, live, '.vditor-ir__marker--link', 'https://')
      } else {
        const html = '[' + WBR + '文字' + WBR + '](https://)'
        if (!insertInline(el, html)) return
        selectBetweenWbrs(el)
      }
      return
    }

    case 'image': {
      const sel = r.toString().replace(/\n+/g, ' ').trim()
      const alt = sel || '图片说明'
      const html = '![' + escHTMLText(alt) + '](attachments/)' + WBR
      if (!insertInline(el, html)) return
      const s = window.getSelection()!
      const live = s.getRangeAt(0)
      const block = topBlock(el, live.startContainer)
      if (block) selectMarker(block, live, '.vditor-ir__marker--link', 'attachments/')
      return
    }

    case 'table': {
      // 表后必须留空行：否则 Lute 会把紧随其后的段落吃成表格的一行
      const html = '\n| ' + WBR + '列 1' + WBR + ' | 列 2 |\n| --- | --- |\n|  |  |\n\n'
      if (!insertInline(el, html)) return
      selectBetweenWbrs(el)
      return
    }
  }
}
