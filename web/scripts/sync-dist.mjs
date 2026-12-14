// 把 web/dist 的构建产物拷到 server/web/dist，供 Go go:embed 打进二进制。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const from = path.join(root, 'dist')
const to = path.resolve(root, '..', 'server', 'web', 'dist')

fs.rmSync(to, { recursive: true, force: true })
fs.mkdirSync(to, { recursive: true })
fs.cpSync(from, to, { recursive: true })
console.log('[sync-dist] synced web/dist -> server/web/dist')
