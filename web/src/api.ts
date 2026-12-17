import type { Note, NoteMeta, Prefs, SearchHit, TagCount, TrashItem, TreeNode } from './types'

export function encId(id: string): string {
  return id.split('/').map(encodeURIComponent).join('/')
}

async function req<T>(method: string, url: string, body?: unknown, opts?: { keepalive?: boolean }): Promise<T> {
  const init: RequestInit = { method, headers: {} }
  if (opts?.keepalive) init.keepalive = true
  if (body !== undefined) {
    ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    throw new Error('连接不上服务，请确认 zfook 正在运行')
  }
  const text = await res.text()
  let data: any = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const msg = data?.error?.message || `请求失败（${res.status}）`
    throw new Error(msg)
  }
  return data as T
}

export const api = {
  /** 上传单张图片，返回 /attachments/... 地址 */
  async uploadImage(file: File): Promise<string> {
    const fd = new FormData()
    fd.append('file', file, file.name || 'image')
    let res: Response
    try {
      res = await fetch('/api/upload', { method: 'POST', body: fd })
    } catch {
      throw new Error('连接不上服务，请确认 zfook 正在运行')
    }
    const text = await res.text()
    let data: any = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res.ok) throw new Error(data?.error?.message || `上传失败（${res.status}）`)
    if (!data?.url) throw new Error('上传失败')
    return data.url as string
  },
  async health() {
    return req<{ ok: boolean; version: string }>('GET', '/api/health')
  },
  async tree(tag = '', q = '') {
    const qs = new URLSearchParams()
    if (tag) qs.set('tag', tag)
    if (q) qs.set('q', q)
    const suffix = qs.toString() ? `?${qs}` : ''
    const data = await req<{ roots: TreeNode[] }>('GET', `/api/tree${suffix}`)
    return data.roots || []
  },
  async getNote(id: string) {
    return req<Note>('GET', `/api/notes/${encId(id)}`)
  },
  async createNote(dir: string, content: string, tags: string[], keepalive = false) {
    return req<Note>('POST', '/api/notes', { dir, content, tags }, { keepalive })
  },
  async updateNote(id: string, content: string, tags: string[], keepalive = false) {
    return req<Note>('PUT', `/api/notes/${encId(id)}`, { content, tags }, { keepalive })
  },
  async deleteNote(id: string) {
    return req<{ ok: boolean; note: NoteMeta }>('DELETE', `/api/notes/${encId(id)}`)
  },
  async moveNote(id: string, dir: string, index = 0) {
    return req<Note>('POST', '/api/notes/move', { id, dir, index })
  },
  async createDir(path: string) {
    return req<{ path: string }>('POST', '/api/dirs', { path })
  },
  async moveDir(path: string, parent: string, index = 0) {
    return req<{ path: string }>('POST', '/api/dirs/move', { path, parent, index })
  },
  async listNotes(params: { dir?: string; tag?: string; limit?: number } = {}) {
    const qs = new URLSearchParams()
    if (params.dir) qs.set('dir', params.dir)
    if (params.tag) qs.set('tag', params.tag)
    if (params.limit) qs.set('limit', String(params.limit))
    const data = await req<{ items: NoteMeta[]; nextCursor: string }>('GET', `/api/notes?${qs}`)
    return data.items || []
  },
  async trash() {
    const data = await req<{ items: TrashItem[] }>('GET', '/api/trash')
    return data.items || []
  },
  async restore(id: string) {
    return req<Note>('POST', '/api/trash/restore', { id })
  },
  async destroyTrash(id: string) {
    return req<{ ok: boolean }>('DELETE', `/api/trash/${encId(id)}`)
  },
  async search(q: string, limit = 20) {
    const data = await req<{ items: SearchHit[] }>('GET', `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`)
    return data.items || []
  },
  async tags() {
    const data = await req<{ items: TagCount[] }>('GET', '/api/tags')
    return data.items || []
  },
  async getUI() {
    return req<Partial<Prefs> & Record<string, unknown>>('GET', '/api/ui')
  },
  async putUI(prefs: Prefs) {
    return req<{ ok: boolean }>('PUT', '/api/ui', prefs)
  },
  async reindex() {
    return req<{ ok: boolean }>('POST', '/api/reindex')
  },
}
