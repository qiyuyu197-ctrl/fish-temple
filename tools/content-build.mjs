/**
 * tools/content-build.mjs — 批量写作：Markdown → data/posts.json / data/news.json
 * 用法：node tools/content-build.mjs
 *
 * 内容与元数据分开：正文是 tools/content/*.md（编辑器里能直接预览），
 * 这里只负责补 id / 标题 / 分类 / 标签 / 日期这些结构化字段，
 * 并做一遍基本校验（必填、id 唯一、正文长度）。
 *
 * 为什么需要它：站点自带的写作入口是 CONSOLE（一次一篇，直接落盘），
 * 但**批量重写**内容时一篇篇敲表太慢 —— 把 Markdown 丢进 tools/content/、
 * 改下面两个数组，跑一条命令即可全量重建。
 * 注意：它会**整份覆盖** data/*.json，跑之前先在 CONSOLE 里导出备份
 *（旧版会留在 data/.backup/ 里，但那是服务端写入时的自动备份）。
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'tools', 'content');
const DATA = path.join(ROOT, 'data');
const AUTHOR = 'FISH TEMPLE';

/** 日期刻意排在最近两个月内，读起来像"刚刚写下的" */
const POSTS = [
  {
    id: 'post_anemone', file: 'post_anemone.md',
    title: 'Anemone Echo：Live2D 舞台、桌面壁纸与离线更新是怎么拼起来的',
    summary: '一个 MementoMori 主题桌面的开发记录：原生模块 + Electron、Live2D 特效层的逐帧限速、壁纸满幅下被焊死的纵向位移、歌词串台的延迟回填，以及自己写一个带逐文件校验的离线更新包。',
    category: '技术', tags: ["Live2D","Electron","开发记录"],
    date: '2026-12-09T20:00:00+08:00',
  },
  {
    id: 'post_overview', file: 'post_overview.md',
    title: '鱼灵庙现在的样子：十个入口一页看完',
    summary: '站点现状总览：十个入口、1090 张相册、论坛评论、联机扫雷与像素小鱼、网易云登录（站长）、工具台，以及三条边界。',
    category: '日志', tags: ['总览', '站点', '开始'],
    date: '2026-11-06T09:10:00+08:00', pinned: true,
  },
  {
    id: 'post_architecture', file: 'post_architecture.md',
    title: '零依赖是怎么落地的：从源码到单文件包',
    summary: '原生模块怎么写、发布时为什么打成一个包、视图契约与注册表、文件与 Blobs 双存储，以及无框架的代价。',
    category: '技术', tags: ['架构', '前端', '设计'],
    date: '2026-10-30T14:30:00+08:00',
  },
  {
    id: 'post_music', file: 'post_music.md',
    title: '音乐台：同源直放、歌词与登录后的会员曲目',
    summary: '一个输入框分派四种输入、同源直放与三级回退、估算歌词时钟，以及扫码绑定后的云盘 / 推荐 / 会员曲目开关。',
    category: '技术', tags: ['音乐', '网易云', '歌词'],
    date: '2026-10-26T20:05:00+08:00',
  },
  {
    id: 'post_album', file: 'post_album.md',
    title: '1090 张照片与一条插画管线',
    summary: '手机导入管线、768 + 322 张的相册、随机插画代理与抽卡池，以及把冷加载从 33 秒压到 0.1 秒的做法。',
    category: '技术', tags: ['相册', 'Pixiv', '缓存'],
    date: '2026-10-22T11:20:00+08:00',
  },
  {
    id: 'post_mines', file: 'post_mines.md',
    title: 'GAME 板块：扫雷、联机和小鱼',
    summary: '规则引擎与画面分家、首点安全与和弦、服务端权威的联机房间、像素小鱼与两个排行榜。',
    category: '技术', tags: ['扫雷', '游戏', '状态'],
    date: '2026-10-16T19:40:00+08:00',
  },
  {
    id: 'post_design', file: 'post_design.md',
    title: '五套主题、直角和会说话的动效',
    summary: '设计令牌、五套主题、终末地风味层、响应式断点，以及品牌标记生成与 favicon 缓存坑。',
    category: '设计', tags: ['设计', '排版', 'UI'],
    date: '2026-10-10T16:40:00+08:00',
  },
  {
    id: 'post_selfcheck', file: 'post_selfcheck.md',
    title: '两百多项自检是怎么长出来的',
    summary: '没有编译器兜底，就用真实 Chromium 跑六个套件：覆盖范围、抓出来的问题，以及“断言不变量而不是像素”的教训。',
    category: '技术', tags: ['自检', '测试', 'CDP'],
    date: '2026-10-04T08:15:00+08:00',
  },
];

const NEWS = [
  {
    id: 'news_launch', file: 'news_launch.md',
    title: 'FISH 鱼の灵庙 上线：十个入口、1090 张相册',
    summary: '站点现状：十个入口、1090 张相册、论坛评论、联机扫雷与像素小鱼、网易云登录（站长）、工具台，以及两百多项自检。',
    category: '公告', tags: ['上线', '版本'],
    date: '2026-10-06T10:00:00+08:00', level: 1, pinned: true,
  },
  {
    id: 'news_mines', file: 'news_mines.md',
    title: 'GAME 板块上线：单人扫雷、联机房间与像素小鱼',
    summary: '扫雷并进 GAME，新增 6 位房间号的联机合作、单键跑酷像素小鱼，以及时间榜与积分榜。',
    category: '更新', tags: ['扫雷', '新板块'],
    date: '2026-10-16T20:10:00+08:00', level: 0,
  },
  {
    id: 'news_lyrics', file: 'news_lyrics.md',
    title: '音乐台更新：歌词跟唱、网易云登录与会员曲目',
    summary: '同源直放、歌词跟唱、扫码绑定自己的网易云账号，以及登录态下的云盘 / 推荐 / 会员曲目开关。',
    category: '更新', tags: ['歌词', '音乐'],
    date: '2026-10-26T21:00:00+08:00', level: 0,
  },
  {
    id: 'news_export', file: 'news_export.md',
    title: '边界说明：账号、会员与数据备份',
    summary: '本站账号管权限、网易云登录仅站长可用、会员曲目自愿尝试，以及浏览器记录与内容导出需要知道的事。',
    category: '维护', tags: ['说明', '备份'],
    date: '2026-11-02T09:30:00+08:00', level: 1,
  },
];

const readBody = async (file) => {
  const raw = await fs.readFile(path.join(SRC, file), 'utf8');
  return raw.replace(/\r\n/g, '\n').trim() + '\n';
};

const build = async (list, kind) => {
  const out = [];
  for (const item of list) {
    const content = await readBody(item.file);
    if (content.length < 120) throw new Error(`${item.id} 正文过短（${content.length}）`);
    const rec = {
      id: item.id,
      title: item.title,
      summary: item.summary,
      category: item.category,
      tags: item.tags || [],
      cover: item.cover || '',
      author: AUTHOR,
      date: item.date,
      pinned: !!item.pinned,
      level: item.level ?? 0,
      draft: false,
      content,
      updatedAt: new Date(item.date).toISOString(),
    };
    out.push(rec);
  }
  const ids = new Set(out.map((r) => r.id));
  if (ids.size !== out.length) throw new Error(`${kind}: id 有重复`);
  return out.sort((a, b) => new Date(b.date) - new Date(a.date));
};

const posts = await build(POSTS, 'posts');
const news = await build(NEWS, 'news');
await fs.writeFile(path.join(DATA, 'posts.json'), JSON.stringify(posts, null, 2) + '\n');
await fs.writeFile(path.join(DATA, 'news.json'), JSON.stringify(news, null, 2) + '\n');

const stat = (list) => `${list.length} 篇 / 正文共 ${list.reduce((a, x) => a + x.content.length, 0)} 字`;
console.log('已写入 data/posts.json  ', stat(posts));
console.log('已写入 data/news.json   ', stat(news));
console.log('文章：', posts.map((p) => `${p.id}（${p.category}）`).join(' · '));
console.log('公告：', news.map((p) => `${p.id}（level ${p.level}${p.pinned ? ' · 置顶' : ''}）`).join(' · '));
