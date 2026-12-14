// 把 Vditor 运行时需要的静态资源拷进 public/vditor（离线自托管，禁 CDN）。
// 资源由 Vditor 通过 options.cdn = '/vditor' 加载，路径固定为 /vditor/dist/...。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.join(root, 'node_modules', 'vditor', 'dist')
const dst = path.join(root, 'public', 'vditor', 'dist')

const items = [
  'index.css',
  'css/content-theme',
  'images',
  'js/lute/lute.min.js',
  'js/i18n/zh_CN.js',
  'js/icons/ant.js',
  'js/highlight.js/highlight.min.js',
  'js/highlight.js/styles/github.min.css',
  'js/highlight.js/styles/github-dark.min.css',
  'js/highlight.js/styles/monokai.min.css',
]

fs.rmSync(path.join(root, 'public', 'vditor'), { recursive: true, force: true })
for (const rel of items) {
  const from = path.join(src, rel)
  const to = path.join(dst, rel)
  if (!fs.existsSync(from)) {
    console.warn('[copy-vditor] missing:', rel)
    continue
  }
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true })
}
console.log('[copy-vditor] copied minimal vditor assets -> public/vditor/dist')
