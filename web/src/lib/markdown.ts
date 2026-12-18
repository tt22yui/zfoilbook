import { escHTML } from './utils'

// 迷你 Markdown 渲染器：给打印视图（#printDoc）渲染当前笔记用
// （编辑态由 Vditor IR 渲染，源码模式是纯文本，不再走这里）
function escAttr(s: string): string {
  return escHTML(s).replace(/'/g, '&#39;')
}

export function inlineMD(s: string): string {
  let t = escHTML(s)
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>')
  t = t.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, url) => {
    const u = String(url).trim()
    const isPlaceholder = !u || u === 'attachments/' || u.endsWith('/attachments/')
    if (isPlaceholder) return `<span class="md-img">图片 · ${alt}</span>`
    return `<img class="md-img-real" src="${escAttr(u)}" alt="${escAttr(String(alt))}" loading="lazy">`
  })
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="#" data-link="$2">$1</a>')
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  t = t.replace(
    /(^|[\s(>：:])#([\u4e00-\u9fa5A-Za-z0-9_\-]+)/g,
    '$1<span class="md-tag" data-tag="$2">#$2</span>'
  )
  return t
}

function isBlockStart(line: string): boolean {
  return (
    /^(#{1,6})\s+/.test(line) ||
    /^```/.test(line) ||
    /^>\s?/.test(line) ||
    /^\s*([-*+]|\d+\.)\s+/.test(line) ||
    /^---+$/.test(line) ||
    /^\s*\|.*\|\s*$/.test(line)
  )
}

function splitRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map((c) => c.trim())
}

export function renderMD(src: string): string {
  const lines = String(src || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  let out = ''
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (/^```/.test(line)) {
      i++
      const buf: string[] = []
      while (i < lines.length && !/^```/.test(lines[i])) {
        buf.push(lines[i])
        i++
      }
      i++
      out += '<pre><code>' + escHTML(buf.join('\n')) + '</code></pre>'
      continue
    }
    if (/^\s*$/.test(line)) {
      i++
      continue
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      // 标题最多 5 级（与工具条可选级别一致，6 级按 5 级显示）
      const lv = Math.min(h[1].length, 5)
      out += `<h${lv}>${inlineMD(h[2])}</h${lv}>`
      i++
      continue
    }
    if (/^---+$/.test(line)) {
      out += '<hr>'
      i++
      continue
    }
    if (/^>\s?/.test(line)) {
      const buf: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      out += '<blockquote>' + renderMD(buf.join('\n')) + '</blockquote>'
      continue
    }
    // 表格：| a | b | / | --- | --- |（Lute 会输出 | - | ---- | 这类短分隔线）
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const head = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(splitRow(lines[i]))
        i++
      }
      out +=
        '<table><thead><tr>' +
        head.map((c) => `<th>${inlineMD(c)}</th>`).join('') +
        '</tr></thead><tbody>' +
        rows
          .map((r) => '<tr>' + head.map((_h, idx) => `<td>${inlineMD(r[idx] || '')}</td>`).join('') + '</tr>')
          .join('') +
        '</tbody></table>'
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
        i++
      }
      out += '<ul>' + items.map((x) => '<li>' + inlineMD(x) + '</li>').join('') + '</ul>'
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
        i++
      }
      out += '<ol>' + items.map((x) => '<li>' + inlineMD(x) + '</li>').join('') + '</ol>'
      continue
    }
    const buf: string[] = []
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i])) {
      buf.push(lines[i])
      i++
    }
    // 看起来像块起始、但上一行没满足块条件的行（如缺少分隔行的表格行）：
    // 必须吃掉这一行，否则 i 不前进会死循环
    if (!buf.length) {
      buf.push(lines[i])
      i++
    }
    out += '<p>' + buf.map(inlineMD).join('<br>') + '</p>'
  }
  return out
}

export function renderDoc(src: string): string {
  const s = String(src || '')
  if (!s.trim()) return '<p class="doc-empty">还没有内容。</p>'
  return renderMD(s)
}
