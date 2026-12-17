package api

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/tt22yui/zfook/store"
)

func newTestServer(t *testing.T) (*httptest.Server, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	dist := fstest.MapFS{
		"index.html":  {Data: []byte("<html>zfook</html>")},
		"assets/a.js": {Data: []byte("console.log(1)")},
	}
	srv := httptest.NewServer(New(st, dist))
	t.Cleanup(func() {
		srv.Close()
		st.Close()
	})
	return srv, st
}

func doJSON(t *testing.T, method, url string, body any) (int, map[string]any) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, url, rd)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, url, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return resp.StatusCode, out
}

func TestHealthAndSPA(t *testing.T) {
	srv, _ := newTestServer(t)
	code, out := doJSON(t, "GET", srv.URL+"/api/health", nil)
	if code != 200 || out["ok"] != true || out["version"] != Version {
		t.Fatalf("health = %d %v", code, out)
	}
	// 未知 API 返回 JSON 404
	code, out = doJSON(t, "GET", srv.URL+"/api/nope", nil)
	if code != 404 || out["error"] == nil {
		t.Fatalf("api 404 = %d %v", code, out)
	}
	// 前端路由兜底到 index.html
	resp, err := http.Get(srv.URL + "/some/spa/route")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 || !strings.Contains(string(b), "zfook") {
		t.Fatalf("spa fallback = %d %q", resp.StatusCode, b)
	}
	// 静态资源
	resp2, _ := http.Get(srv.URL + "/assets/a.js")
	b2, _ := io.ReadAll(resp2.Body)
	resp2.Body.Close()
	if resp2.StatusCode != 200 || !strings.Contains(string(b2), "console.log") {
		t.Fatalf("static asset = %d %q", resp2.StatusCode, b2)
	}
}

func TestNotesAPI(t *testing.T) {
	srv, _ := newTestServer(t)

	// 空笔记 400
	code, out := doJSON(t, "POST", srv.URL+"/api/notes", map[string]any{"dir": "inbox", "content": "   "})
	if code != 400 || errCode(out) != "empty_note" {
		t.Fatalf("empty note = %d %v", code, out)
	}

	// 新建 201
	code, out = doJSON(t, "POST", srv.URL+"/api/notes", map[string]any{
		"dir": "notes/技术", "content": "第一篇笔记\n\n正文 降维打击 #测试",
	})
	if code != 201 {
		t.Fatalf("create = %d %v", code, out)
	}
	id, _ := out["id"].(string)
	dir, _ := out["dir"].(string)
	if id == "" || strings.Contains(id, "/") || dir != "notes/技术" {
		t.Fatalf("id = %q dir = %q", id, dir)
	}

	// 读单篇
	code, out = doJSON(t, "GET", srv.URL+"/api/notes/"+id, nil)
	if code != 200 || !strings.Contains(out["content"].(string), "第一篇笔记") {
		t.Fatalf("get = %d %v", code, out)
	}

	// 更新
	code, out = doJSON(t, "PUT", srv.URL+"/api/notes/"+id, map[string]any{"content": "改过\n\n正文 降维打击"})
	if code != 200 || !strings.HasPrefix(out["content"].(string), "改过") {
		t.Fatalf("update = %d %v", code, out)
	}

	// 不存在的笔记 404 / 非法 id 400
	code, out = doJSON(t, "GET", srv.URL+"/api/notes/zzzz9999", nil)
	if code != 404 || errCode(out) != "not_found" {
		t.Fatalf("404 = %d %v", code, out)
	}
	code, out = doJSON(t, "GET", srv.URL+"/api/notes/inbox/none.md", nil)
	if code != 400 || errCode(out) != "invalid_id" {
		t.Fatalf("invalid id = %d %v", code, out)
	}

	// 树
	code, out = doJSON(t, "GET", srv.URL+"/api/tree", nil)
	if code != 200 || out["roots"] == nil {
		t.Fatalf("tree = %d %v", code, out)
	}

	// 搜索
	code, out = doJSON(t, "GET", srv.URL+"/api/search?q=%E9%99%8D%E7%BB%B4%E6%89%93%E5%87%BB", nil)
	items, _ := out["items"].([]any)
	if code != 200 || len(items) != 1 {
		t.Fatalf("search = %d %v", code, out)
	}

	// 标签：正文里的 #测试 在更新时已被删掉，标签随之同步移除
	code, out = doJSON(t, "GET", srv.URL+"/api/tags", nil)
	if code != 200 || len(out["items"].([]any)) != 0 {
		t.Fatalf("tags = %d %v", code, out)
	}

	// 删除 → 回收站 → 恢复 → 再删 → 彻底删除
	code, _ = doJSON(t, "DELETE", srv.URL+"/api/notes/"+id, nil)
	if code != 200 {
		t.Fatalf("delete = %d", code)
	}
	code, out = doJSON(t, "GET", srv.URL+"/api/trash", nil)
	titems := out["items"].([]any)
	if code != 200 || len(titems) != 1 {
		t.Fatalf("trash list = %d %v", code, out)
	}
	if dl := titems[0].(map[string]any)["daysLeft"].(float64); dl != 30 {
		t.Fatalf("daysLeft = %v", dl)
	}
	code, out = doJSON(t, "POST", srv.URL+"/api/trash/restore", map[string]any{"id": id})
	if code != 200 {
		t.Fatalf("restore = %d %v", code, out)
	}
	doJSON(t, "DELETE", srv.URL+"/api/notes/"+id, nil)
	code, out = doJSON(t, "DELETE", srv.URL+"/api/trash/"+id, nil)
	if code != 200 {
		t.Fatalf("destroy = %d %v", code, out)
	}
	code, out = doJSON(t, "DELETE", srv.URL+"/api/trash/"+id, nil)
	if code != 404 {
		t.Fatalf("destroy again = %d %v", code, out)
	}
}

func TestDirsMoveUIUpload(t *testing.T) {
	srv, _ := newTestServer(t)

	// 建目录
	code, out := doJSON(t, "POST", srv.URL+"/api/dirs", map[string]any{"path": "notes/产品/规划"})
	if code != 201 || out["path"] != "notes/产品/规划" {
		t.Fatalf("dir = %d %v", code, out)
	}
	// 非法目录
	code, _ = doJSON(t, "POST", srv.URL+"/api/dirs", map[string]any{"path": "../evil"})
	if code != 400 {
		t.Fatalf("bad dir = %d", code)
	}

	// 新建笔记并移动（id 不变，dir 改变，可指定 index）
	_, out = doJSON(t, "POST", srv.URL+"/api/notes", map[string]any{"dir": "inbox", "content": "移动测试\n正文"})
	id := out["id"].(string)
	code, out = doJSON(t, "POST", srv.URL+"/api/notes/move", map[string]any{"id": id, "dir": "notes/产品/规划", "index": 0})
	if code != 200 || out["id"].(string) != id || out["dir"].(string) != "notes/产品/规划" {
		t.Fatalf("move = %d %v", code, out)
	}
	// 目录移动 / 重排
	code, _ = doJSON(t, "POST", srv.URL+"/api/dirs", map[string]any{"path": "notes/产品/路线"})
	if code != 201 {
		t.Fatalf("create second dir = %d", code)
	}
	// 把子目录提到 notes 顶层（跨父移动）
	code, out = doJSON(t, "POST", srv.URL+"/api/dirs/move", map[string]any{"path": "notes/产品/路线", "parent": "notes", "index": 0})
	if code != 200 || out["path"] != "notes/路线" {
		t.Fatalf("dir cross-parent move = %d %v", code, out)
	}
	// 再移动到 notes/产品/规划 下
	code, out = doJSON(t, "POST", srv.URL+"/api/dirs/move", map[string]any{"path": "notes/路线", "parent": "notes/产品/规划", "index": 0})
	if code != 200 || out["path"] != "notes/产品/规划/路线" {
		t.Fatalf("dir move = %d %v", code, out)
	}
	// 目录重命名
	code, out = doJSON(t, "PUT", srv.URL+"/api/dirs/notes/产品/规划", map[string]any{"to": "notes/产品/计划"})
	if code != 200 || out["path"] != "notes/产品/计划" {
		t.Fatalf("dir rename = %d %v", code, out)
	}
	// 笔记跟随目录改名
	code, out = doJSON(t, "GET", srv.URL+"/api/notes/"+id, nil)
	if code != 200 || out["dir"] != "notes/产品/计划" {
		t.Fatalf("note dir after rename = %d %v", code, out)
	}

	// UI 偏好
	code, _ = doJSON(t, "PUT", srv.URL+"/api/ui", map[string]any{"theme": "light", "autosaveMin": 10})
	if code != 200 {
		t.Fatalf("put ui = %d", code)
	}
	code, out = doJSON(t, "GET", srv.URL+"/api/ui", nil)
	if code != 200 || out["theme"] != "light" {
		t.Fatalf("get ui = %d %v", code, out)
	}

	// 上传图片（multipart）
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", "shot.png")
	fw.Write([]byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0})
	mw.Close()
	resp, err := http.Post(srv.URL+"/api/upload", mw.FormDataContentType(), &buf)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var up map[string]any
	_ = json.Unmarshal(raw, &up)
	if resp.StatusCode != 200 || up["code"].(float64) != 0 {
		t.Fatalf("upload = %d %s", resp.StatusCode, raw)
	}
	url, _ := up["url"].(string)
	if !strings.HasPrefix(url, "/attachments/") {
		t.Fatalf("upload url = %q", url)
	}
	// 上传的文件可访问
	resp2, err := http.Get(srv.URL + url)
	if err != nil {
		t.Fatal(err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != 200 {
		t.Fatalf("attachment fetch = %d", resp2.StatusCode)
	}

	// 重建索引
	code, _ = doJSON(t, "POST", srv.URL+"/api/reindex", nil)
	if code != 200 {
		t.Fatalf("reindex = %d", code)
	}
}

func errCode(out map[string]any) string {
	e, _ := out["error"].(map[string]any)
	if e == nil {
		return ""
	}
	s, _ := e["code"].(string)
	return s
}
