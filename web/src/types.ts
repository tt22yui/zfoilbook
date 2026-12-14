export interface NoteMeta {
  id: string
  title: string
  tags: string[]
  created: string
  updated: string
  deletedAt?: string
  words: number
}

export interface Note {
  id: string
  content: string
  tags: string[]
  created: string
  updated: string
  deletedAt?: string
  /** 仅前端本地草稿使用：尚未落盘 */
  draft?: boolean
  /** 草稿的目标目录 */
  dir?: string
}

export interface TreeNode {
  path: string
  name: string
  total: number
  dirs: TreeNode[]
  notes: NoteMeta[]
}

export interface TagCount {
  tag: string
  count: number
}

export interface TrashItem extends NoteMeta {
  daysLeft: number
}

export interface SearchHit {
  id: string
  title: string
  dir: string
  updated: string
  snippet: string
}

export interface Prefs {
  theme: 'dark' | 'light'
  autosaveMin: number
  collapsed: Record<string, boolean>
  selected: string | null
  dir: string
  tag: string | null
}
