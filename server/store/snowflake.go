package store

import (
	"regexp"
	"strconv"
	"sync"
	"time"
)

// 雪花 ID：41 位毫秒时间戳（自 2026-01-01 UTC）+ 12 位同毫秒序列，base36 编码后作为笔记 ID。
// 单实例单用户场景，不需要 worker id。单调递增且按时间有序。
const snowEpochMillis int64 = 1767225600000 // 2026-01-01T00:00:00Z

var reNoteID = regexp.MustCompile(`^[0-9a-z]{4,16}$`)

type snowGenerator struct {
	mu     sync.Mutex
	lastMs int64
	seq    int64
}

func (g *snowGenerator) next() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now().UnixMilli() - snowEpochMillis
	if now < 0 {
		now = 0
	}
	if now < g.lastMs {
		// 时钟回拨：沿用上次时间戳，避免生成更小的 ID
		now = g.lastMs
	}
	if now == g.lastMs {
		g.seq++
		if g.seq >= 4096 {
			for {
				time.Sleep(200 * time.Microsecond)
				n := time.Now().UnixMilli() - snowEpochMillis
				if n > g.lastMs {
					now = n
					g.seq = 0
					break
				}
			}
		}
	} else {
		g.seq = 0
	}
	g.lastMs = now
	id := (uint64(now) << 12) | uint64(g.seq)
	return strconv.FormatUint(id, 36)
}

// isSnowID 判断字符串是否是合法的雪花 base36 ID（非全零）。
func isSnowID(id string) bool {
	if !reNoteID.MatchString(id) {
		return false
	}
	v, err := strconv.ParseUint(id, 36, 64)
	return err == nil && v > 0
}
