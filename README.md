# zfook · 泽波笔记

**简体中文** | [English](README.en.md)

**把复杂笔记，降维成一页纸。**

单用户 · 纯 Markdown 落盘 · 极简速记 · Docker 自托管

## 这是什么

一个只给自己用的笔记工具。没有数据库里的黑盒，没有会员体系，没有云同步绑架 ——
你写的每一篇笔记就是一个 `.md` 文件，躺在你挂载的目录里，随时能 `git` 版本化，
也能直接用 Obsidian 或 VSCode 打开。

## 名字

- **泽波笔记**（zé bō bǐ jì）—— 中文名不变。`z` 落「泽」，`foil` 落「波」，读音能互相喊出来；
  「泽」取浸润、润色的意思 —— 复杂的先被润开，再被压薄。
- **zfook** —— 把 `zfoilbook` 压成五个字母：`z` + `f`（foil）+ `ook`（book）。品牌与代码标识统一用 `zfook`（module、镜像、CLI、环境变量）。

## 特性（v0.1.6）

- [x] 打开即写，每 5 分钟自动保存（可配 1/5/10/30），光标离开编辑器 / 切后台 / `Ctrl+S` 即存
- [x] 可点击的保存按钮：显示已保存 / 保存 / 保存中 / 空笔记状态，兼顾手机端手动保存
- [x] **第一行就是标题**，没有单独的标题输入框（标题 = 正文首个非空行剥掉 Markdown 标记）
- [x] 左侧分级目录树，支持拖动排序与跨目录整理（笔记、目录都能拖）
- [x] 笔记右键菜单：复制（当前目录生成带 ` - 复制` 后缀的副本）、删除（直接进回收站）
- [x] 空笔记不落盘（切走即丢）
- [x] 删除进回收站，保留 30 天可恢复
- [x] `#标签` 自动解析与筛选
- [x] 全文搜索（Ctrl/Cmd + K）
- [x] 工具条二级菜单：标题可选 1~5 级，表格以 8×8 网格菜单选择行列（悬停预览、拖动松手、常用尺寸预设）
- [x] 图片工具按钮可直接从相册 / 文件选择器选图插入（自动另起一行），粘贴截图同样自动落 `attachments/`
- [x] 深色 / 浅色 / 自动（跟随系统）主题
- [x] 右上角打印按钮，按打印版式输出当前笔记
- [x] 单容器，一条 docker 命令起来

## 快速开始

```bash
docker run -d --name zfook -p 8080:8080 \
  -v /path/to/notes:/data \
  -e TZ=Asia/Shanghai \
  zfook:0.1.6
```

浏览器打开 http://localhost:8080 。

> 镜像由发版流水线推送到 GHCR（`ghcr.io/tt22yui/zfook`）和阿里云 ACR
> （`crpi-9sbtevs7seg2xgt4.cn-shanghai.personal.cr.aliyuncs.com/nologin/zfook`）。
> 国内网络拉不动 ghcr.io 时，把上面的镜像名换成 ACR 地址即可（标签同样支持 `latest` / `0.1` / 完整版本号）。

> ⚠️ **没有登录页，默认谁都能访问。** 只在自己内网 / 本机跑没问题；
> 要暴露到公网，必须先在反代上加 Basic Auth（Caddy `basicauth` / Nginx `auth_basic`），
> 否则等于把笔记目录公开。

## 本地开发

```bash
# 后端（Go module 在 server/）
cd server && go run .          # 默认 :8080，数据目录 ./data

# 前端（另开终端；Vite 代理 /api、/attachments 到 :8080）
cd web && npm install && npm run dev
```

构建：`cd web && npm run build`（会把产物同步到 `server/web/dist` 供 `go:embed`）。

> 新鲜 clone 里没有 `server/web/dist`，此时 `go vet` / `go test` 会报
> `pattern all:web/dist: no matching files found`。先跑一次前端构建即可（CI 里用占位文件绕过）。

端到端验收：先起一个指向临时数据目录的服务，再 `cd web && npm run test:e2e`（见 `web/tests/e2e.cjs` 头部说明）。

## 数据目录

```
/data
├── notes/          所有笔记，扁平存放：<雪花ID>.md
├── dirs.json       目录树、目录/笔记顺序、回收站归属的清单
├── attachments/    图片
├── .trash/         回收站（<雪花ID>.md），30 天后自动清
└── .index.db       FTS5 索引，可删可重建
```

## 状态

**v0.1.6 已实现**：Go 后端（`server/`，SQLite FTS5 索引）+ Vue3 / Vditor IR 前端（`web/`）+
多阶段 `Dockerfile` / `docker-compose.yml`。

> 编辑器回写会经 Lute 规范化（连续空行折叠、表格重排、末尾补换行、尾空格硬换行会丢），
> 需要分段请空一行。每篇笔记的正文都是纯 Markdown `.md` 文件；目录树与自定义顺序记在
> `dirs.json`（缺失或损坏时启动会按笔记自动重建）。

## License

[Apache License 2.0](LICENSE)
