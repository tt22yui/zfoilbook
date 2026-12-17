package store

import (
	"encoding/json"
	"os"
	"path/filepath"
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
		"":                      "无标题",
		"   \n\n  ":             "无标题",
		"**加粗的首行** 和 `code`":    "加粗的首行 和 code",
		"# 标题\n正文":              "标题",
		"> 引用首行":                "引用首行",
		"- 列表首行":                "列表首行",
		"1. 有序首行":               "有序首行",
		"[链接](http://x) 首行":     "链接 首行",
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

func TestSnowID(t *testing.T) {
	var g snowGenerator
	ids := make([]string, 0, 200)
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		id := g.next()
		if !isSnowID(id) {
			t.Fatalf("invalid snow id: %q", id)
		}
		if seen[id] {
			t.Fatalf("duplicate snow id: %q", id)
		}
		seen[id] = true
		if len(ids) > 0 && id < ids[len(ids)-1] {
			t.Fatalf("ids not increasing: %q < %q", id, ids[len(ids)-1])
		}
		ids = append(ids, id)
	}
	for _, bad := range []string{"", "notes/a.md", "abc", "ABCD", "ab/cd", "zzzzzzzzzzzzzzzzzz"} {
		if isSnowID(bad) {
			t.Fatalf("should reject %q", bad)
		}
	}
}

func TestNoteCRUDAndIndex(t *testing.T) {
	s := newTestStore(t)
	n, err := s.CreateNote("notes/技术", "中文搜索测试\n\n正文含关键词：降维打击。 #测试", []string{"demo"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if !isSnowID(n.ID) || n.Dir != "notes/技术" {
		t.Fatalf("id=%q dir=%q", n.ID, n.Dir)
	}
	// 磁盘上只有扁平文件：/data/notes/<id>.md，front matter 不含 title 也不含 folder
	p := filepath.Join(s.Root, NotesDirName, n.ID+".md")
	raw, err := os.ReadFile(p)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if strings.Contains(string(raw), "title:") || strings.Contains(string(raw), "folder") {
		t.Fatalf("front matter must stay clean:\n%s", raw)
	}
	if !strings.Contains(string(raw), "tags: [demo, 测试]") {
		t.Fatalf("front matter tags missing:\n%s", raw)
	}
	// 不应存在真实的目录层级
	if _, err := os.Stat(filepath.Join(s.Root, "notes", "技术")); !os.IsNotExist(err) {
		t.Fatalf("notes/技术 must not be a real dir")
	}

	got, err := s.ReadNote(n.ID)
	if err != nil || got.Content != n.Content || got.Dir != "notes/技术" {
		t.Fatalf("read back: %v %+v", err, got)
	}

	// 空笔记拒绝落盘
	if _, err := s.CreateNote("inbox", "   \n ", nil); err != ErrEmptyNote {
		t.Fatalf("empty note err = %v", err)
	}

	// 更新保留 created 与目录，刷新 updated
	created := got.Created
	upd, err := s.UpdateNote(n.ID, "改过的标题\n\n新的正文 降维打击", nil)
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if !upd.Created.Equal(created) || upd.Dir != "notes/技术" {
		t.Fatalf("created/dir changed: %+v", upd)
	}
	if upd.Updated.Before(created) {
		t.Fatalf("updated not refreshed")
	}
	if !strings.Contains(upd.Content, "新的正文") {
		t.Fatalf("content not saved: %q", upd.Content)
	}

	// FTS 中文检索
	hits, err := s.Search("降维打击", 10)
	if err != nil || len(hits) != 1 || hits[0].ID != n.ID || hits[0].Dir != "notes/技术" {
		t.Fatalf("search hits = %+v, err=%v", hits, err)
	}
	// 短查询走 LIKE 兜底
	hits, err = s.Search("标题", 10)
	if err != nil || len(hits) != 1 {
		t.Fatalf("short search hits = %+v, err=%v", hits, err)
	}

	// 删掉 .index.db 重启后仍能搜到
	if err := s.Reindex(); err != nil {
		t.Fatalf("reindex: %v", err)
	}
	hits, _ = s.Search("降维打击", 10)
	if len(hits) != 1 {
		t.Fatalf("reindex lost note")
	}

	// 树与标签
	roots := s.BuildTree("", "")
	if len(roots) != 2 || roots[0].Path != "inbox" || roots[1].Path != "notes" {
		t.Fatalf("roots = %+v", roots)
	}
	if roots[1].Count != 1 || len(roots[1].Dirs) != 1 || roots[1].Dirs[0].Path != "notes/技术" {
		t.Fatalf("notes tree = %+v", roots[1])
	}
	// 旧正文里的 #测试 在新正文里被删掉了：标签同步移除；手动传的 demo 保留
	if len(upd.Tags) != 1 || upd.Tags[0] != "demo" {
		t.Fatalf("updated tags = %v, want [demo]", upd.Tags)
	}
	tags := s.Tags()
	if len(tags) != 1 || tags[0].Tag != "demo" || tags[0].Count != 1 {
		t.Fatalf("tags = %+v", tags)
	}
}

func TestInlineTagRemovalSyncs(t *testing.T) {
	s := newTestStore(t)

	// 正文里的 #gone #keep + 手动标签 manual
	n, err := s.CreateNote("inbox", "标题 #gone #keep\n正文", []string{"manual"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if strings.Join(n.Tags, ",") != "manual,gone,keep" {
		t.Fatalf("created tags = %v", n.Tags)
	}

	// 模拟前端：删掉正文里的 #gone，但客户端仍把旧标签数组整体传回来
	upd, err := s.UpdateNote(n.ID, "标题 #keep\n正文", []string{"manual", "gone", "keep"})
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if strings.Join(upd.Tags, ",") != "manual,keep" {
		t.Fatalf("tags after removing #gone = %v, want [manual keep]", upd.Tags)
	}
	// front matter 里也同步删掉，不再粘住
	raw, err := os.ReadFile(filepath.Join(s.Root, NotesDirName, n.ID+".md"))
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if strings.Contains(string(raw), "gone") {
		t.Fatalf("front matter still has gone:\n%s", raw)
	}

	// tags == nil（只改正文）时，删掉正文里的 #keep 同样同步移除；manual 保留
	upd, err = s.UpdateNote(n.ID, "标题\n正文", nil)
	if err != nil {
		t.Fatalf("update nil tags: %v", err)
	}
	if strings.Join(upd.Tags, ",") != "manual" {
		t.Fatalf("tags after removing #keep = %v, want [manual]", upd.Tags)
	}

	// 手动标签不受影响：显式传 [] 仍可清空
	upd, err = s.UpdateNote(n.ID, "标题\n正文", []string{})
	if err != nil {
		t.Fatalf("update clear tags: %v", err)
	}
	if len(upd.Tags) != 0 {
		t.Fatalf("tags after clear = %v, want empty", upd.Tags)
	}
}

func TestTrashLifecycle(t *testing.T) {
	s := newTestStore(t)
	if _, err := s.CreateDir("notes/架构"); err != nil {
		t.Fatal(err)
	}
	n, _ := s.CreateNote("notes/架构", "待删除笔记\n正文", nil)

	if _, err := s.DeleteNote(n.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, err := s.ReadNote(n.ID); err != ErrNotFound {
		t.Fatalf("note still readable after delete: %v", err)
	}
	// 原文件进了 .trash/<id>.md 且记了 deleted
	trashFile := filepath.Join(s.Root, TrashDirName, n.ID+".md")
	raw, err := os.ReadFile(trashFile)
	if err != nil || !strings.Contains(string(raw), "deleted:") {
		t.Fatalf("trash file = %s, err=%v", raw, err)
	}
	// 搜索不再命中
	if hits, _ := s.Search("待删除笔记", 10); len(hits) != 0 {
		t.Fatalf("deleted note still searchable")
	}

	list, err := s.ListTrash()
	if err != nil || len(list) != 1 || list[0].ID != n.ID || list[0].Dir != "notes/架构" {
		t.Fatalf("trash list = %+v, err=%v", list, err)
	}
	if DaysLeft(list[0].DeletedAt) != 30 {
		t.Fatalf("daysLeft = %d", DaysLeft(list[0].DeletedAt))
	}

	// 恢复：回到原目录
	restored, err := s.RestoreTrash(n.ID)
	if err != nil || restored.DeletedAt != nil || restored.Dir != "notes/架构" {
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

func TestRestoreToOriginalPosition(t *testing.T) {
	s := newTestStore(t)
	a, _ := s.CreateNote("inbox", "A", nil)
	b, _ := s.CreateNote("inbox", "B", nil)
	// 新笔记在顶部：顺序 [b, a]
	if _, err := s.DeleteNote(a.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestoreTrash(a.ID); err != nil {
		t.Fatal(err)
	}
	tree := s.BuildTree("", "")
	ids := make([]string, 0)
	for _, m := range tree[0].Notes {
		ids = append(ids, m.ID)
	}
	if len(ids) != 2 || ids[0] != b.ID || ids[1] != a.ID {
		t.Fatalf("restore position = %v, want [%s %s]", ids, b.ID, a.ID)
	}
}

func TestPurgeExpiredTrash(t *testing.T) {
	dir := t.TempDir()
	oldID, freshID := "aaaa1111", "bbbb2222"
	if err := os.MkdirAll(filepath.Join(dir, TrashDirName), 0o755); err != nil {
		t.Fatal(err)
	}
	old := time.Now().AddDate(0, 0, -31)
	fm := frontMatter{Tags: []string{}, Created: old, Updated: old, DeletedAt: &old}
	oldFile := filepath.Join(dir, TrashDirName, oldID+".md")
	if err := writeAtomic(oldFile, []byte(fm.serialize("过期笔记"))); err != nil {
		t.Fatal(err)
	}
	fresh := time.Now().AddDate(0, 0, -5)
	fm2 := frontMatter{Tags: []string{}, Created: fresh, Updated: fresh, DeletedAt: &fresh}
	freshFile := filepath.Join(dir, TrashDirName, freshID+".md")
	if err := writeAtomic(freshFile, []byte(fm2.serialize("未过期"))); err != nil {
		t.Fatal(err)
	}

	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := os.Stat(oldFile); !os.IsNotExist(err) {
		t.Fatalf("expired trash file should be removed")
	}
	if _, err := os.Stat(freshFile); err != nil {
		t.Fatalf("fresh trash file should stay")
	}
	list, _ := s.ListTrash()
	if len(list) != 1 || list[0].ID != freshID {
		t.Fatalf("trash list = %+v", list)
	}
}

func TestMoveNoteAndDirs(t *testing.T) {
	s := newTestStore(t)
	if _, err := s.CreateDir("notes/产品/规划"); err != nil {
		t.Fatalf("create dir: %v", err)
	}
	n, _ := s.CreateNote("inbox", "要移动的笔记\n正文", nil)
	moved, err := s.MoveNote(n.ID, "notes/产品/规划", 0)
	if err != nil {
		t.Fatalf("move: %v", err)
	}
	if moved.ID != n.ID || moved.Dir != "notes/产品/规划" {
		t.Fatalf("moved = %+v", moved)
	}
	// 文件仍在扁平目录，移动不改磁盘文件
	if _, err := os.Stat(filepath.Join(s.Root, NotesDirName, n.ID+".md")); err != nil {
		t.Fatalf("flat file should stay in place: %v", err)
	}
	if hits, _ := s.Search("要移动的笔记", 10); len(hits) != 1 || hits[0].Dir != "notes/产品/规划" {
		t.Fatalf("index dir not updated after move: %+v", hits)
	}
	// 非法路径拒绝
	if _, err := s.CreateNote("../evil", "x", nil); err == nil {
		t.Fatalf("path traversal must be rejected")
	}
	if _, err := s.ReadNote("notes/../evil.md"); err == nil {
		t.Fatalf("traversal id must be rejected")
	}
	if _, err := s.ReadNote("note-does-not-exist"); err == nil {
		t.Fatalf("bad id must be rejected")
	}
}

func TestNoteOrderingAndCustomSort(t *testing.T) {
	s := newTestStore(t)
	if _, err := s.CreateDir("notes/d1"); err != nil {
		t.Fatal(err)
	}
	a, _ := s.CreateNote("inbox", "A", nil)
	b, _ := s.CreateNote("inbox", "B", nil)
	c, _ := s.CreateNote("inbox", "C", nil)
	// 新笔记落顶部：[c, b, a]
	idsOf := func(dir string) []string {
		roots := s.BuildTree("", "")
		for _, r := range roots {
			if r.Path == dir {
				out := make([]string, 0, len(r.Notes))
				for _, m := range r.Notes {
					out = append(out, m.ID)
				}
				return out
			}
		}
		return nil
	}
	if got := idsOf("inbox"); strings.Join(got, ",") != strings.Join([]string{c.ID, b.ID, a.ID}, ",") {
		t.Fatalf("inbox order = %v", got)
	}
	// 同目录重排：把 a 拖到顶部
	if _, err := s.MoveNote(a.ID, "inbox", 0); err != nil {
		t.Fatal(err)
	}
	if got := idsOf("inbox"); strings.Join(got, ",") != strings.Join([]string{a.ID, c.ID, b.ID}, ",") {
		t.Fatalf("after reorder inbox = %v", got)
	}
	// 跨目录移动：b 移到 notes/d1 顶部
	if _, err := s.MoveNote(b.ID, "notes/d1", 0); err != nil {
		t.Fatal(err)
	}
	if got := idsOf("inbox"); strings.Join(got, ",") != strings.Join([]string{a.ID, c.ID}, ",") {
		t.Fatalf("after cross move inbox = %v", got)
	}
	// 重建（重启）后顺序保持
	if err := s.saveManifestLocked(); err != nil {
		t.Fatal(err)
	}
	s2, err := Open(s.Root)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	roots := s2.BuildTree("", "")
	var order []string
	for _, m := range roots[0].Notes {
		order = append(order, m.ID)
	}
	if strings.Join(order, ",") != strings.Join([]string{a.ID, c.ID}, ",") {
		t.Fatalf("order lost after reopen: %v", order)
	}
}

func TestDirMoveRenameOrder(t *testing.T) {
	s := newTestStore(t)
	for _, d := range []string{"notes/a", "notes/b", "notes/c"} {
		if _, err := s.CreateDir(d); err != nil {
			t.Fatal(err)
		}
	}
	n, _ := s.CreateNote("notes/c", "C 目录里的笔记", nil)

	// 同父重排：把 c 移到 notes 顶部
	if _, err := s.MoveDir("notes/c", "notes", 0); err != nil {
		t.Fatal(err)
	}
	if got := s.AllDirs(); len(got) < 4 || got[2] != "notes/c" {
		t.Fatalf("dir order = %v", got)
	}
	// 跨父移动：notes/c → notes/a/c，笔记 id 不变、Dir 变为 notes/a/c
	newPath, err := s.MoveDir("notes/c", "notes/a", 0)
	if err != nil {
		t.Fatal(err)
	}
	if newPath != "notes/a/c" {
		t.Fatalf("newPath = %q", newPath)
	}
	got, err := s.ReadNote(n.ID)
	if err != nil || got.Dir != "notes/a/c" {
		t.Fatalf("note dir after dir move = %+v err=%v", got, err)
	}
	// 重命名目录
	renamed, err := s.RenameDir("notes/a", "notes/x")
	if err != nil || renamed != "notes/x" {
		t.Fatalf("rename = %q err=%v", renamed, err)
	}
	got, _ = s.ReadNote(n.ID)
	if got.Dir != "notes/x/c" {
		t.Fatalf("dir after rename = %q", got.Dir)
	}
	// 不能移动到自己的子树
	if _, err := s.MoveDir("notes/x", "notes/x/c", 0); err == nil {
		t.Fatalf("move into own subtree must fail")
	}
	// 清理空目录不误删笔记
	if roots := s.BuildTree("", ""); roots[1].Count != 1 {
		t.Fatalf("tree count = %d", roots[1].Count)
	}
}

func TestMigrationFromLegacyLayout(t *testing.T) {
	dir := t.TempDir()
	writeFile := func(rel, content string) {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		fm := frontMatter{Tags: []string{"old"}, Created: time.Now(), Updated: time.Now()}
		if err := os.WriteFile(p, []byte(fm.serialize(content)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	writeFile("inbox/2026-12-14-1000-aaaa.md", "收件箱里的笔记")
	writeFile("notes/技术/架构/2026-12-14-1001-bbbb.md", "架构笔记\n\n正文 #架构")
	writeFile("notes/2026-12-14-1002-cccc.md", "notes 根下的笔记")
	del := time.Now().AddDate(0, 0, -2)
	fmDel := frontMatter{Tags: []string{}, Created: del, Updated: del, DeletedAt: &del}
	if err := os.MkdirAll(filepath.Join(dir, TrashDirName, "notes", "技术"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, TrashDirName, "notes", "技术", "2026-12-14-1003-dddd.md"),
		[]byte(fmDel.serialize("旧回收站笔记")), 0o644); err != nil {
		t.Fatal(err)
	}

	s, err := Open(dir)
	if err != nil {
		t.Fatalf("open with legacy data: %v", err)
	}
	defer s.Close()

	// dirs.json 生成
	if _, err := os.Stat(filepath.Join(dir, DirsFileName)); err != nil {
		t.Fatalf("dirs.json not created: %v", err)
	}
	// 旧目录清掉
	if _, err := os.Stat(filepath.Join(dir, "inbox")); !os.IsNotExist(err) {
		t.Fatalf("legacy inbox dir should be removed")
	}
	if _, err := os.Stat(filepath.Join(dir, "notes", "技术")); !os.IsNotExist(err) {
		t.Fatalf("legacy notes/技术 dir should be removed")
	}
	// 三篇笔记都变成扁平雪花 ID，且目录归属保留
	all := s.AllNoteMeta()
	if len(all) != 3 {
		t.Fatalf("migrated notes = %d: %+v", len(all), all)
	}
	byTitle := map[string]NoteMeta{}
	for _, m := range all {
		byTitle[m.Title] = m
		if !isSnowID(m.ID) {
			t.Fatalf("bad migrated id %q", m.ID)
		}
		if _, err := os.Stat(filepath.Join(dir, NotesDirName, m.ID+".md")); err != nil {
			t.Fatalf("flat file missing for %s: %v", m.ID, err)
		}
	}
	if byTitle["收件箱里的笔记"].Dir != "inbox" {
		t.Fatalf("inbox note dir = %q", byTitle["收件箱里的笔记"].Dir)
	}
	if byTitle["架构笔记"].Dir != "notes/技术/架构" {
		t.Fatalf("nested note dir = %q", byTitle["架构笔记"].Dir)
	}
	if byTitle["notes 根下的笔记"].Dir != "notes" {
		t.Fatalf("root note dir = %q", byTitle["notes 根下的笔记"].Dir)
	}
	// 树结构
	roots := s.BuildTree("", "")
	if roots[1].Count != 2 || len(roots[1].Dirs) == 0 {
		t.Fatalf("tree after migration = %+v", roots[1])
	}
	// 旧回收站笔记迁移并保留原目录
	trash, err := s.ListTrash()
	if err != nil || len(trash) != 1 || trash[0].Dir != "notes/技术" {
		t.Fatalf("trash after migration = %+v err=%v", trash, err)
	}
	// 搜索可命中迁移后的笔记
	if hits, _ := s.Search("架构笔记", 10); len(hits) != 1 {
		t.Fatalf("search after migration = %+v", hits)
	}
}

func TestManifestReconcileSelfHeal(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	n1, _ := s.CreateNote("notes/工作", "要留在工作目录的", nil)
	n2, _ := s.CreateNote("notes/工作", "清单里被弄丢的", nil)
	s.Close()

	// 模拟 dirs.json 错位：把 n2 从目录清单里删掉，同时保留目录本身
	mfPath := filepath.Join(dir, DirsFileName)
	raw, err := os.ReadFile(mfPath)
	if err != nil {
		t.Fatal(err)
	}
	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	m.Folders["notes/工作"].Notes = []string{n1.ID}
	out, _ := json.MarshalIndent(&m, "", "  ")
	if err := os.WriteFile(mfPath, out, 0o644); err != nil {
		t.Fatal(err)
	}

	// 重新打开：孤儿笔记不应消失，回到 inbox 顶部
	s2, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	all := s2.AllNoteMeta()
	if len(all) != 2 {
		t.Fatalf("reconcile lost notes: %+v", all)
	}
	tree := s2.BuildTree("", "")
	if len(tree[0].Notes) != 1 || tree[0].Notes[0].ID != n2.ID {
		t.Fatalf("orphan should be in inbox, got %+v", tree[0].Notes)
	}
	// dirs.json 已被回写修复
	raw, _ = os.ReadFile(mfPath)
	if !strings.Contains(string(raw), n2.ID) {
		t.Fatalf("manifest not repaired")
	}
	// 损坏的 dirs.json 也能按笔记重建
	if err := os.WriteFile(mfPath, []byte("{broken"), 0o644); err != nil {
		t.Fatal(err)
	}
	s2.Close()
	s3, err := Open(dir)
	if err != nil {
		t.Fatalf("open with corrupt manifest: %v", err)
	}
	defer s3.Close()
	if all := s3.AllNoteMeta(); len(all) != 2 {
		t.Fatalf("notes lost after corrupt manifest: %+v", all)
	}
	tree = s3.BuildTree("", "")
	if tree[0].Count != 2 {
		t.Fatalf("rebuilt tree inbox count = %d", tree[0].Count)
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
