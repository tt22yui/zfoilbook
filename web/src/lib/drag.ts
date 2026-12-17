import { reactive } from 'vue'

export type DragKind = 'note' | 'dir'

/** 目录树拖拽的共享状态（递归的 NoteTree 实例共用一份） */
export const drag = reactive({
  kind: null as DragKind | null,
  /** 被拖动项：笔记 id 或目录完整路径 */
  id: '',
  /** 原容器：笔记原目录 / 目录原父目录 */
  from: '',
  /** 在原列表里的下标（用于计算移除后的插入下标） */
  index: -1,
  active: false,
  /** 当前高亮的行 key：'n:<id>' 或 'd:<path>' */
  overKey: '',
  overPos: '' as '' | 'before' | 'after' | 'into',
  /** 目标位置：目标目录（目录拖动时是其新父目录）与插入下标（未按移除调整） */
  target: null as null | { dir: string; index: number },
})

export function resetDrag() {
  drag.kind = null
  drag.id = ''
  drag.from = ''
  drag.index = -1
  drag.active = false
  drag.overKey = ''
  drag.overPos = ''
  drag.target = null
}
