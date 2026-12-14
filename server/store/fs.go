package store

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	TrashDirName       = ".trash"
	AttachmentsDirName = "attachments"
	UIDirName          = ".ui.json"
	IndexFileName      = ".index.db"
	TrashKeepDays      = 30
)

var (
	ErrInvalidID  = errors.New("invalid note id")
	ErrInvalidDir = errors.New("invalid directory")
	ErrNotFound   = errors.New("not found")
	ErrEmptyNote  = errors.New("empty note")
	ErrConflict   = errors.New("already exists")
)

// Store 是数据目录的唯一读写入口。所有磁盘操作都经过它。
type Store struct {
	Root string
	idx  *Index
	mu   sync.Mutex
}

// Open 准备数据目录（inbox / notes / attachments / .trash）并建立索引。
func Open(root string) (*Store, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	root = abs
	for _, d := range []string{"inbox", "notes", AttachmentsDirName, TrashDirName} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			return nil, err
		}
	}
	idx, err := OpenIndex(filepath.Join(root, IndexFileName))
	if err != nil {
		return nil, err
	}
	s := &Store{Root: root, idx: idx}
	if err := s.purgeExpired(); err != nil {
		return nil, err
	}
	if err := s.syncIndex(); err != nil {
		return nil, err
	}
	return s, nil
}

// Close 关闭索引。
func (s *Store) Close() error {
	if s.idx != nil {
		return s.idx.Close()
	}
	return nil
}

/* ---------------- id / path helpers ---------------- */

// CleanID 校验并归一化笔记 id（相对 /data 的路径，如 notes/技术/xxx.md）。
func CleanID(id string) (string, error) {
	id = strings.TrimSpace(strings.ReplaceAll(id, "\\", "/"))
	id = strings.TrimPrefix(id, "/")
	if id == "" || strings.HasSuffix(id, "/") || !strings.HasSuffix(id, ".md") {
		return "", ErrInvalidID
	}
	parts := strings.Split(id, "/")
	if len(parts) < 2 {
		return "", ErrInvalidID
	}
	if parts[0] != "inbox" && parts[0] != "notes" {
		return "", ErrInvalidID
	}
	for _, p := range parts {
		if p == "" || p == "." || p == ".." || strings.HasPrefix(p, ".") {
			return "", ErrInvalidID
		}
	}
	return strings.Join(parts, "/"), nil
}

// CleanDir 校验并归一化目录路径（inbox / notes 或 notes/a/b）。
func CleanDir(dir string) (string, error) {
	dir = strings.TrimSpace(strings.ReplaceAll(dir, "\\", "/"))
	dir = strings.Trim(dir, "/")
	if dir == "" || dir == "." {
		return "", ErrInvalidDir
	}
	parts := strings.Split(dir, "/")
	if parts[0] != "inbox" && parts[0] != "notes" {
		return "", ErrInvalidDir
	}
	for _, p := range parts {
		if p == "" || p == "." || p == ".." || strings.HasPrefix(p, ".") {
			return "", ErrInvalidDir
		}
	}
	return strings.Join(parts, "/"), nil
}

func (s *Store) abs(id string) (string, error) {
	clean, err := CleanID(id)
	if err != nil {
		return "", err
	}
	return filepath.Join(s.Root, filepath.FromSlash(clean)), nil
}

func (s *Store) trashAbs(id string) (string, error) {
	clean, err := CleanID(id)
	if err != nil {
		return "", err
	}
	return filepath.Join(s.Root, TrashDirName, filepath.FromSlash(clean)), nil
}

func dirOf(id string) string {
	if i := strings.LastIndex(id, "/"); i >= 0 {
		return id[:i]
	}
	return ""
}

func baseOf(id string) string {
	if i := strings.LastIndex(id, "/"); i >= 0 {
		return id[i+1:]
	}
	return id
}

/* ---------------- atomic file IO ---------------- */

// writeAtomic 写同目录 .tmp → fsync → rename，避免断电留下半截文件。
func writeAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() {
		tmp.Close()
		os.Remove(tmpName)
	}
	if _, err := tmp.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		os.Remove(tmpName)
		return err
	}
	return nil
}

/* ---------------- filename ---------------- */

func randomBase36(n int) string {
	const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		// 极端情况下退化为时间戳，不阻塞写入
		return fmt.Sprintf("%x", time.Now().UnixNano())[:n]
	}
	for i := range buf {
		buf[i] = alphabet[int(buf[i])%len(alphabet)]
	}
	return string(buf)
}

// NewFileName 生成 YYYY-MM-DD-HHMM-xxxx.md（本地时区）。
func NewFileName(now time.Time) string {
	return fmt.Sprintf("%s-%s.md", now.Format("2006-01-02-1504"), randomBase36(4))
}

/* ---------------- parse / render ---------------- */

func parseFile(id string, raw []byte, modTime time.Time) *Note {
	fm, body := splitFrontMatter(string(raw))
	created := fm.Created
	if created.IsZero() {
		created = modTime
	}
	updated := fm.Updated
	if updated.IsZero() {
		updated = modTime
	}
	return &Note{
		ID:        id,
		Content:   body,
		Tags:      ExtractTags(body, fm.Tags),
		Created:   created,
		Updated:   updated,
		DeletedAt: fm.DeletedAt,
	}
}

func renderNote(n *Note) []byte {
	fm := frontMatter{
		Tags:      n.Tags,
		Created:   n.Created,
		Updated:   n.Updated,
		DeletedAt: n.DeletedAt,
	}
	// 只保留显式标签（不含正文里 #tag 派生出来的？为简单起见全部写回，读时再并集去重）
	return []byte(fm.serialize(n.Content))
}

/* ---------------- notes ---------------- */

// ReadNote 读取单篇笔记（正文不含 front matter）。
func (s *Store) ReadNote(id string) (*Note, error) {
	clean, err := CleanID(id)
	if err != nil {
		return nil, err
	}
	p, err := s.abs(clean)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(p)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	return parseFile(clean, raw, info.ModTime()), nil
}

// CreateNote 在指定目录下新建一篇落盘笔记。空内容拒绝落盘。
func (s *Store) CreateNote(dir, content string, tags []string) (*Note, error) {
	dir = strings.Trim(strings.ReplaceAll(dir, "\\", "/"), "/")
	if dir == "" {
		dir = "inbox"
	}
	if dir != "inbox" && dir != "notes" {
		clean, err := CleanDir(dir)
		if err != nil {
			return nil, err
		}
		dir = clean
	}
	if strings.TrimSpace(content) == "" {
		return nil, ErrEmptyNote
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	var id string
	for i := 0; i < 8; i++ {
		id = dir + "/" + NewFileName(now)
		if _, err := os.Stat(filepath.Join(s.Root, filepath.FromSlash(id))); errors.Is(err, fs.ErrNotExist) {
			break
		}
	}
	n := &Note{
		ID:      id,
		Content: strings.ReplaceAll(content, "\r\n", "\n"),
		Tags:    ExtractTags(content, tags),
		Created: now,
		Updated: now,
	}
	p, err := s.abs(id)
	if err != nil {
		return nil, err
	}
	if err := writeAtomic(p, renderNote(n)); err != nil {
		return nil, err
	}
	if err := s.indexNote(n, now); err != nil {
		return nil, err
	}
	return n, nil
}

// UpdateNote 覆盖保存正文与标签；updated 刷新，created 保留。
func (s *Store) UpdateNote(id, content string, tags []string) (*Note, error) {
	clean, err := CleanID(id)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	p, err := s.abs(clean)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(p)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	old := parseFile(clean, raw, info.ModTime())
	now := time.Now()
	if tags == nil {
		tags = old.Tags
	}
	n := &Note{
		ID:      clean,
		Content: strings.ReplaceAll(content, "\r\n", "\n"),
		Tags:    ExtractTags(content, tags),
		Created: old.Created,
		Updated: now,
	}
	if err := writeAtomic(p, renderNote(n)); err != nil {
		return nil, err
	}
	if err := s.indexNote(n, now); err != nil {
		return nil, err
	}
	return n, nil
}

/* ---------------- trash ---------------- */

// DeleteNote 把笔记移进 .trash/<原相对路径> 并在 front matter 记 deleted。
func (s *Store) DeleteNote(id string) (*Note, error) {
	clean, err := CleanID(id)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	src, err := s.abs(clean)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(src)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	raw, err := os.ReadFile(src)
	if err != nil {
		return nil, err
	}
	n := parseFile(clean, raw, info.ModTime())
	now := time.Now()
	n.DeletedAt = &now
	dst, err := s.trashAbs(clean)
	if err != nil {
		return nil, err
	}
	if err := writeAtomic(dst, renderNote(n)); err != nil {
		return nil, err
	}
	if err := os.Remove(src); err != nil {
		return nil, err
	}
	s.idx.remove(clean)
	return n, nil
}

// RestoreTrash 从回收站恢复原路径。
func (s *Store) RestoreTrash(id string) (*Note, error) {
	clean, err := CleanID(id)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	src, err := s.trashAbs(clean)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(src)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	dst, err := s.abs(clean)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(dst); err == nil {
		return nil, ErrConflict
	}
	raw, err := os.ReadFile(src)
	if err != nil {
		return nil, err
	}
	n := parseFile(clean, raw, info.ModTime())
	n.DeletedAt = nil
	n.Updated = time.Now()
	if err := writeAtomic(dst, renderNote(n)); err != nil {
		return nil, err
	}
	os.Remove(src)
	s.removeEmptyParents(filepath.Dir(src))
	_ = s.indexNote(n, info.ModTime())
	return n, nil
}

// DestroyTrash 彻底删除回收站里的一篇（唯一真正删除笔记文件的地方）。
func (s *Store) DestroyTrash(id string) error {
	clean, err := CleanID(id)
	if err != nil {
		return err
	}
	p, err := s.trashAbs(clean)
	if err != nil {
		return err
	}
	if _, err := os.Stat(p); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	if err := os.Remove(p); err != nil {
		return err
	}
	s.removeEmptyParents(filepath.Dir(p))
	return nil
}

// ListTrash 列出回收站里的笔记（按删除时间倒序）。
func (s *Store) ListTrash() ([]NoteMeta, error) {
	out := make([]NoteMeta, 0)
	err := s.walkDir(TrashDirName, func(id, path string, info fs.FileInfo) {
		raw, err := os.ReadFile(path)
		if err != nil {
			return
		}
		// 回收站里的 id 是去掉 .trash/ 前缀的原路径
		origID := strings.TrimPrefix(id, TrashDirName+"/")
		if _, err := CleanID(origID); err != nil {
			return
		}
		n := parseFile(origID, raw, info.ModTime())
		out = append(out, n.Meta())
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(out, func(i, j int) bool {
		var ti, tj time.Time
		if out[i].DeletedAt != nil {
			ti = *out[i].DeletedAt
		}
		if out[j].DeletedAt != nil {
			tj = *out[j].DeletedAt
		}
		return ti.After(tj)
	})
	return out, nil
}

func (s *Store) purgeExpired() error {
	root := filepath.Join(s.Root, TrashDirName)
	now := time.Now()
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if strings.HasPrefix(d.Name(), ".") && path != root {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".md") {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		fm, _ := splitFrontMatter(string(raw))
		if fm.DeletedAt != nil && now.Sub(*fm.DeletedAt) >= TrashKeepDays*24*time.Hour {
			os.Remove(path)
		}
		return nil
	})
}

func (s *Store) removeEmptyParents(dir string) {
	trashRoot := filepath.Join(s.Root, TrashDirName)
	for dir != trashRoot && strings.HasPrefix(dir, trashRoot) {
		if err := os.Remove(dir); err != nil {
			return
		}
		dir = filepath.Dir(dir)
	}
}

// DaysLeft 返回距彻底清理还剩几天。
func DaysLeft(deletedAt *time.Time) int {
	if deletedAt == nil {
		return 0
	}
	used := int(time.Since(*deletedAt).Hours() / 24)
	left := TrashKeepDays - used
	if left < 0 {
		return 0
	}
	return left
}

/* ---------------- dirs / move ---------------- */

// CreateDir 创建目录（支持多级，如 notes/技术/架构）。已存在不算错。
func (s *Store) CreateDir(dir string) (string, error) {
	clean, err := CleanDir(dir)
	if err != nil {
		return "", err
	}
	p := filepath.Join(s.Root, filepath.FromSlash(clean))
	if err := os.MkdirAll(p, 0o755); err != nil {
		return "", err
	}
	return clean, nil
}

// RenameDir 重命名目录（目录下笔记的 id 随之改变）。
func (s *Store) RenameDir(from, to string) (string, error) {
	fromC, err := CleanDir(from)
	if err != nil {
		return "", err
	}
	toC, err := CleanDir(to)
	if err != nil {
		return "", err
	}
	if fromC == "inbox" || fromC == "notes" || toC == "inbox" || toC == "notes" {
		return "", ErrInvalidDir
	}
	oldP := filepath.Join(s.Root, filepath.FromSlash(fromC))
	newP := filepath.Join(s.Root, filepath.FromSlash(toC))
	if _, err := os.Stat(oldP); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", ErrNotFound
		}
		return "", err
	}
	if _, err := os.Stat(newP); err == nil {
		return "", ErrConflict
	}
	if err := os.MkdirAll(filepath.Dir(newP), 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(oldP, newP); err != nil {
		return "", err
	}
	if err := s.syncIndex(); err != nil {
		return "", err
	}
	return toC, nil
}

// MoveNote 把笔记移到另一目录，文件名保持不变（重名时加随机后缀）。
func (s *Store) MoveNote(id, dir string) (*Note, error) {
	clean, err := CleanID(id)
	if err != nil {
		return nil, err
	}
	dirC, err := CleanDir(dir)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	src, err := s.abs(clean)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(src)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if dirOf(clean) == dirC {
		return s.ReadNote(clean)
	}
	newID := dirC + "/" + baseOf(clean)
	if _, err := os.Stat(filepath.Join(s.Root, filepath.FromSlash(newID))); err == nil {
		newID = dirC + "/" + strings.TrimSuffix(baseOf(clean), ".md") + "-" + randomBase36(3) + ".md"
	}
	dst, err := s.abs(newID)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return nil, err
	}
	if err := os.Rename(src, dst); err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(dst)
	if err != nil {
		return nil, err
	}
	n := parseFile(newID, raw, info.ModTime())
	s.idx.remove(clean)
	_ = s.indexNote(n, info.ModTime())
	return n, nil
}

/* ---------------- walk ---------------- */

// walkDir 遍历 inbox / notes / .trash（或指定的顶层目录）下的 .md 文件。
func (s *Store) walkDir(top string, fn func(id, absPath string, info fs.FileInfo)) error {
	root := filepath.Join(s.Root, top)
	if _, err := os.Stat(root); err != nil {
		return nil
	}
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if path != root && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".md") {
			return nil
		}
		rel, err := filepath.Rel(s.Root, path)
		if err != nil {
			return nil
		}
		id := filepath.ToSlash(rel)
		if top == TrashDirName {
			id = strings.TrimPrefix(id, TrashDirName+"/")
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		fn(id, path, info)
		return nil
	})
}

// AllDirs 返回磁盘上 inbox / notes 下的全部目录路径（排序，inbox 在前）。
func (s *Store) AllDirs() []string {
	set := map[string]bool{}
	for _, top := range []string{"inbox", "notes"} {
		root := filepath.Join(s.Root, top)
		filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if path != root && strings.HasPrefix(d.Name(), ".") {
					return filepath.SkipDir
				}
				rel, err := filepath.Rel(s.Root, path)
				if err == nil {
					set[filepath.ToSlash(rel)] = true
				}
			}
			return nil
		})
	}
	out := make([]string, 0, len(set))
	for d := range set {
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i] == "inbox" {
			return true
		}
		if out[j] == "inbox" {
			return false
		}
		return out[i] < out[j]
	})
	return out
}
