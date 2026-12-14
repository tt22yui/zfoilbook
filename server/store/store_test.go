package store

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func newTestStore(t *testing.T) *Store {
	t.Helper()
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestFrontMatterRoundTrip(t *testing.T) {
	fm := frontMatter{
		Tags:    []string{"idea", "docker"},
		Created: time.Date(2026, 12, 14, 14, 41, 0, 0, time.FixedZone("CST", 8*3600)),
		Updated: time.Date(2026, 12, 14, 14, 45, 12, 0, time.FixedZone("CST", 8*3600)),
	}
	body := "第一行是标题\n\n正文 **加粗**。\n"
	raw := fm.serialize(body)
	got, gotBody := splitFrontMatter(raw)
	if !got.HasFM {
		t.Fatal("expected front matter")
	}
	if strings.Join(got.Tags, ",") != "idea,docker" {
		t.Fatalf("tags = %v", got.Tags)
	}
	if !got.Created.Equal(fm.Created) || !got.Updated.Equal(fm.Updated) {
		t.Fatalf("times mismatch: %v %v", got.Created, got.Updated)
	}
	if gotBody != body {
		t.Fatalf("body changed:\n%q\n%q", gotBody, body)
	}
}

func TestSplitFrontMatterTolerant(t *testing.T) {
	// 没有 front matter 的文件也能读
	fm, body := splitFrontMatter("纯正文\n第二行")
	if fm.HasFM || body != "纯正文\n第二行" {
		t.Fatalf("plain file parsed wrong: %+v %q", fm, body)
	}
	// 容忍 deleted 字段
	raw := "---\ntags: [a]\nupdated: 2026-12-14T14:45:12+08:00\ndeleted: 2026-12-10T10:00:00+08:00\n---\n正文"
	fm, body = splitFrontMatter(raw)
	if fm.DeletedAt == nil || body != "正文" {
		t.Fatalf("deleted parse wrong: %+v %q", fm, body)
	}
}

func TestTitleAndTags(t *testing.T) {
	cases := map[string]string{
		"":                    "无标题",
		"   \n\n  ":           "无标题",
		"**加粗的首行** 和 `code`":  "加粗的首行 和 code",
		"# 标题\n正文":            "标题",
		"> 引用首行":              "引用首行",
		"- 列表首行":              "列表首行",
		"1. 有序首行":             "有序首行",
		"[链接](http://x) 首行":   "链接 首行",
		"\n\n  第二行才是标题  \n后面": "第二行才是标题",
	}
	for in, want := range cases {
		if got := TitleOf(in); got != want {
			t.Errorf("TitleOf(%q) = %q, want %q", in, got, want)
		}
	}
	tags := ExtractTags("正文 #go #标签 和 #go\n行尾 #另一个", []string{"fm", "go"})
	want := []string{"fm", "go", "标签", "另一个"}
	if strings.Join(tags, ",") != strings.Join(want, ",") {
		t.Fatalf("tags = %v, want %v", tags, want)
	}
}

func TestNewFileName(t *testing.T) {
	now := time.Date(2026, 12, 14, 16, 7, 30, 0, time.Local)
	re := regexp.MustCompile(`^2026-12-14-1607-[0-9a-z]{4}\.md$`)
	if got := NewFileName(now); !re.MatchString(got) {
		t.Fatalf("filename = %q", got)
	}
}

func TestNoteCRUDAndIndex(t *testing.T) {
	s := newTestStore(t)
	n, err := s.CreateNote("notes/技术", "中文搜索测试\n\n正文含关键词：降维打击。 #测试", []string{"demo"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if !strings.HasPrefix(n.ID, "notes/技术/") || !strings.HasSuffix(n.ID, ".md") {
		t.Fatalf("id = %q", n.ID)
	}
	// 磁盘上是 .md 文件，含 front matter 且不含 title
	p := filepath.Join(s.Root, filepath.FromSlash(n.ID))
	raw, err := os.ReadFile(p)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if strings.Contains(string(raw), "title:") {
		t.Fatalf("front matter must not contain title:\n%s", raw)
	}
	if !strings.Contains(string(raw), "tags: [demo, 测试]") {
		t.Fatalf("front matter tags missing:\n%s", raw)
	}

	got, err := s.ReadNote(n.ID)
	if err != nil || got.Content != n.Content {
		t.Fatalf("read back: %v %q", err, got.Content)
	}

	// 空笔记拒绝落盘
	if _, err := s.CreateNote("inbox", "   \n ", nil); err != ErrEmptyNote {
		t.Fatalf("empty note err = %v", err)
	}

	// 更新保留 created，刷新 updated
	created := got.Created
	upd, err := s.UpdateNote(n.ID, "改过的标题\n\n新的正文 降维打击", nil)
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if !upd.Created.Equal(created) {
		t.Fatalf("created changed")
	}
	if upd.Updated.Before(created) {
		t.Fatalf("updated not refreshed")
	}
	if !strings.Contains(upd.Content, "新的正文") {
		t.Fatalf("content not saved: %q", upd.Content)
	}

	// FTS 中文检索
	hits, err := s.Search("降维打击", 10)
	if err != nil || len(hits) != 1 || hits[0].ID != n.ID {
		t.Fatalf("search hits = %+v, err=%v", hits, err)
	}
	// 短查询走 LIKE 兜底
	hits, err = s.Search("标题", 10)
	if err != nil || len(hits) != 1 {
		t.Fatalf("short search hits = %+v, err=%v", hits, err)
	}

	// 删掉 .index.db 重建后仍能搜到
	if err := s.Reindex(); err != nil {
		t.Fatalf("reindex: %v", err)
	}
	hits, _ = s.Search("降维打击", 10)
	if len(hits) != 1 {
		t.Fatalf("reindex lost note")
	}

	// 树与标签
	roots := s.BuildTree("", "")
	if len(roots) < 2 || roots[0].Path != "inbox" {
		t.Fatalf("roots = %+v", roots)
	}
	tags := s.Tags()
	found := false
	for _, tc := range tags {
		if tc.Tag == "测试" && tc.Count == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("tags = %+v", tags)
	}
}

func TestTrashLifecycle(t *testing.T) {
	s := newTestStore(t)
	n, _ := s.CreateNote("notes/架构", "待删除笔记\n正文", nil)

	if _, err := s.DeleteNote(n.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, err := s.ReadNote(n.ID); err != ErrNotFound {
		t.Fatalf("note still readable after delete: %v", err)
	}
	// 原文件进了 .trash 且记了 deleted
	trashFile := filepath.Join(s.Root, TrashDirName, filepath.FromSlash(n.ID))
	raw, err := os.ReadFile(trashFile)
	if err != nil || !strings.Contains(string(raw), "deleted:") {
		t.Fatalf("trash file = %s, err=%v", raw, err)
	}
	// 搜索不再命中
	if hits, _ := s.Search("待删除笔记", 10); len(hits) != 0 {
		t.Fatalf("deleted note still searchable")
	}

	list, err := s.ListTrash()
	if err != nil || len(list) != 1 || list[0].ID != n.ID {
		t.Fatalf("trash list = %+v, err=%v", list, err)
	}
	if DaysLeft(list[0].DeletedAt) != 30 {
		t.Fatalf("daysLeft = %d", DaysLeft(list[0].DeletedAt))
	}

	// 恢复
	restored, err := s.RestoreTrash(n.ID)
	if err != nil || restored.DeletedAt != nil {
		t.Fatalf("restore: %v %+v", err, restored)
	}
	if _, err := s.ReadNote(n.ID); err != nil {
		t.Fatalf("restored note unreadable: %v", err)
	}
	// 再删并彻底删除
	if _, err := s.DeleteNote(n.ID); err != nil {
		t.Fatalf("delete2: %v", err)
	}
	if err := s.DestroyTrash(n.ID); err != nil {
		t.Fatalf("destroy: %v", err)
	}
	if list, _ := s.ListTrash(); len(list) != 0 {
		t.Fatalf("trash not empty after destroy")
	}
}

func TestPurgeExpiredTrash(t *testing.T) {
	dir := t.TempDir()
	trashFile := filepath.Join(dir, TrashDirName, "inbox", "2026-01-01-1000-aaaa.md")
	if err := os.MkdirAll(filepath.Dir(trashFile), 0o755); err != nil {
		t.Fatal(err)
	}
	old := time.Now().AddDate(0, 0, -31)
	fm := frontMatter{Tags: []string{}, Created: old, Updated: old, DeletedAt: &old}
	if err := writeAtomic(trashFile, []byte(fm.serialize("过期笔记"))); err != nil {
		t.Fatal(err)
	}
	// 另一篇 5 天前删的应保留
	fresh := time.Now().AddDate(0, 0, -5)
	freshFile := filepath.Join(dir, TrashDirName, "inbox", "2026-01-02-1000-bbbb.md")
	fm2 := frontMatter{Tags: []string{}, Created: fresh, Updated: fresh, DeletedAt: &fresh}
	if err := writeAtomic(freshFile, []byte(fm2.serialize("未过期"))); err != nil {
		t.Fatal(err)
	}

	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := os.Stat(trashFile); !os.IsNotExist(err) {
		t.Fatalf("expired trash file should be removed")
	}
	if _, err := os.Stat(freshFile); err != nil {
		t.Fatalf("fresh trash file should stay")
	}
}

func TestMoveNoteAndDirs(t *testing.T) {
	s := newTestStore(t)
	if _, err := s.CreateDir("notes/产品/规划"); err != nil {
		t.Fatalf("create dir: %v", err)
	}
	n, _ := s.CreateNote("inbox", "要移动的笔记\n正文", nil)
	moved, err := s.MoveNote(n.ID, "notes/产品/规划")
	if err != nil {
		t.Fatalf("move: %v", err)
	}
	if !strings.HasPrefix(moved.ID, "notes/产品/规划/") {
		t.Fatalf("moved id = %s", moved.ID)
	}
	if _, err := os.Stat(filepath.Join(s.Root, filepath.FromSlash(n.ID))); !os.IsNotExist(err) {
		t.Fatalf("old file still exists")
	}
	if hits, _ := s.Search("要移动的笔记", 10); len(hits) != 1 || hits[0].ID != moved.ID {
		t.Fatalf("index not updated after move: %+v", hits)
	}
	// 非法路径拒绝
	if _, err := s.CreateNote("../evil", "x", nil); err == nil {
		t.Fatalf("path traversal must be rejected")
	}
	if _, err := s.ReadNote("notes/../evil.md"); err == nil {
		t.Fatalf("traversal id must be rejected")
	}
}

func TestUIAndUpload(t *testing.T) {
	s := newTestStore(t)
	if b, err := s.ReadUI(); err != nil || string(b) != "{}" {
		t.Fatalf("default ui = %q, err=%v", b, err)
	}
	if err := s.WriteUI([]byte(`{"theme":"light","autosaveMin":10}`)); err != nil {
		t.Fatal(err)
	}
	if b, _ := s.ReadUI(); !strings.Contains(string(b), `"light"`) {
		t.Fatalf("ui not persisted: %s", b)
	}
	// 1x1 PNG
	png := []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0}
	url, err := s.SaveUpload("shot.png", png)
	if err != nil || !strings.HasPrefix(url, "/attachments/") || !strings.HasSuffix(url, ".png") {
		t.Fatalf("upload url = %q, err=%v", url, err)
	}
	if _, err := s.SaveUpload("x.exe", []byte("plain text")); err == nil {
		t.Fatalf("non-image upload must be rejected")
	}
}
