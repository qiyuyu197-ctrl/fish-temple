## 它是什么

Anemone Echo 是一个 MementoMori 主题的桌面播放器。核心是四件事：

- 一个 Live2D 舞台，角色站在水彩背景里，点她会说话
- 角色曲与回忆剧场（游戏里的剧情片段按时间轴重放，配台词与配音）
- 网易云 / QQ 音乐歌单，在线曲也能跟唱
- 桌面壁纸模式：整个桌面就是她，歌词铺在旁边

技术上是一个 Electron 应用，渲染层是原生 ES 模块，没有框架、没有打包器。下面挑五个真踩过的坑讲讲——都是那种"看起来只是个小问题，查下去发现是一整层设计错了"的类型。

## 技术底座：为什么不用框架

渲染层是 `public/src/*.js` 几十个原生模块，`public/index.html` 直接 `<script type="module">` 引进去。没有 React、没有 Vite 的开发服务器。

理由很实际：这个应用的界面大部分是**一次性渲染 + 事件委托**，很少需要细粒度状态同步。用一个框架换来的声明式更新，代价是一整条构建链和一个必须跟着升级的依赖树。原生模块改一行刷新就见效，出错能一路断点到浏览器原生的那一层。

代价也有，而且不少：

- 组件复用靠模板字符串，拼接和转义要自己盯
- 没有类型检查，全靠自检脚本兜底
- 状态散在模块顶层变量里，改一个字段要知道谁会读它

最后一条直接导致了本文第四节那个 bug。

## Live2D 接进来的样子

用的是 Cubism Core + PixiJS 渲染。模型挂在 `<canvas>` 上，业务侧通过一个 `Live2dActor` 封装：

```js
actor.setFocus({ zoom, x, y });     // 站位与缩放
actor.setFraming({ anchorX });      // 构图锚点
actor.setBackdropVisible(false);    // 隐藏模型自带背景层
actor.setActive(false);             // 停渲染（省一份常驻开销）
```

模型里有三类东西要分别对待：

| 层 | 例子 | 处理 |
| --- | --- | --- |
| 角色本体 | 头发、身体、五官 | 正常渲染，参与包围盒计算 |
| 特效层 | `EF_Front` / `EF_Back` / `Skill_EF` | 逐帧限速（见下节） |
| 烤进模型的背景 | `EF_bg_*`、相框 | 直接隐藏，换成站内插画 |

第三类最坑：很多角色把背景烤成普通命名的部件，名字上看不出来。做法是优先用"识别出来的 backdrop 索引"精确剔除，没有索引才退回按名字排除。

## 最难的一仗：背景整块闪一下

**现象**：主页和壁纸里，她的背景每隔几秒整块亮一下再暗回去，落叶、树影那片尤其明显。

第一版判断是"帧率抖动"，加了迟滞（升帧 320ms、降帧 900ms 冷却）——没用。

抓帧之后才看清：模型把背景装饰的可见度绑在一对**互相反向的锯齿波参数**上，参数在 ±30 之间扫，部件只在参数靠近 0 时可见。动作循环回到起点时会再插值一次，这一小段正好穿过可见区间，整片背景就在一两帧里从 0.005 跳到 0.9 再回去。

第一版修法是"按住再释放"：发现突跳就把整块钉在上一帧的值，8 帧后放开。**这个方案本身制造了新的闪**——放开那一帧把累积的差值一次性倒出来，实测局部跳变从 4.67 涨到 29.03。

最终方案是纯粹的**变化率限速**：每个 drawable 每帧最多变化 0.10。

```js
const MAX_STEP = 0.10;
const delta = value - previous;
if (delta > MAX_STEP) data.opacities[index] = previous + MAX_STEP;
else if (delta < -MAX_STEP) data.opacities[index] = previous - MAX_STEP;
```

突跳被摊成约 6 帧的平滑过渡，不存在"攒着一起放"的那一下。0.10 是实测的均衡点——收到 0.06 反而更差（压太狠会重新积累）。

同进程 A/B 对照（真实 GPU、四只角色、各 70 帧）：

| 角色 | 整块翻转 关→开 | 局部格点跳变 关→开 |
| --- | --- | --- |
| CHR_000139 | 25 → 1 | 36.3 → 6.4 |
| CHR_000148 | 25 → 3 | 64.3 → 18.7 |
| CHR_000057 | 20 → 7 | 25.7 → 6.7 |

特效层 82 个成员，20 秒内最大单帧跳变从 0.6~1.0 降到 **0.100**（正好卡在限速阈值上，说明限速生效）。

> [!WARN]
> 这个 bug 我"修好"过两次，两次都是假阳性。原因是用 headless Chrome 的软件渲染做验证——
> 那套环境和真实 Electron 窗口的合成器不是一回事。抓到真相靠的是把这个应用真的启动起来，
> 通过 `ANEMONE_CDP` 开调试端口，逐帧截屏做差分。

## 桌面壁纸：WorkerW 与一个纵向焊死的 bug

壁纸模式是把窗口挂进 Windows 的桌面壁纸层：先让 `Progman` 生成 `WorkerW`，再把窗口挂到不含 `SHELLDLL_DefView` 的那个 `WorkerW`（Win10 / 早期 Win11）。Win11 24H2 起不再有 `WorkerW` 兄弟窗口，这时直接挂到 `Progman`。两档都要走，所以这段是 C# helper 而不是纯 Node。

"壁纸满幅"会把模型放大到铺满整屏，不留空边：

```js
const cover = Math.max(width / (unitsW * scale), height / (unitsH * scale), 1);
if (cover > 1.0005) { scale *= cover; autoFitScale *= cover; }
```

**然后用户报：立绘只能左右移动，上下拖不动。**

构图代码里有段"头顶不能出界"的自动修正——头顶顶到画面上沿就把人往下推回来。这个修正本身是对的，但满幅模式下 `renderedHeight` 远超视口高度，于是**无论 `focus.y` 取什么值头顶都会出界**，每一次都被推回同一个位置。纵向等于被焊死了。

修法是只在模型整体装得进视口时才做这层修正：

```js
const canFitVertically = renderedHeight <= height;
if (canFitVertically && naturalTop < safeTop) positionY += safeTop - naturalTop;
```

顺带一个概念上的教训：**约束要判断前提是否成立**。这个 `if` 原本只写了"要不要推"，没写"这个推法在这种情况下还成不成立"。

## 歌词：三套呈现，一个串台的老问题

歌词有四种呈现，共用同一份 `lines`：

| 模式 | 滚动歌词列 | 方形封面 | 正中字幕 | 立绘 |
| --- | --- | --- | --- | --- |
| 纯滚动 | 显示 | — | — | 显示 |
| 滚动 + 播放面板 | 显示 | 显示 | — | 隐藏 |
| 字幕 + 播放面板 | 隐藏 | 显示 | 显示 | 显示 |
| 纯字幕 | 隐藏 | — | 显示 | 显示 |

两个坑都在时间轴上。

**坑一：歌词比唱到的时刻早 120ms。** 代码里有个 `time + 0.12` 的提前量，本意是"让字先出来一点，读者来得及看"，但配上字幕模式就显得抢拍。改成 0.02 秒，只留一点容差吃掉 `timeupdate` 的抖动。

**坑二：切歌之后，上一首那句还挂在屏幕上。**

第一层是 `state.lines` 清空了但字幕层没人清——`loadOnlineLyrics` 只清了歌词列表。

第二层更隐蔽：换句是**延迟 260ms 才上屏**的（先淡出再换字）。那句旧词排在定时器里，光 `replaceChildren()` 清不掉——定时器一响就把旧句子原样写回来了。

现在清空时做三件事：取消两个定时器、清 DOM、**代数 +1**。任何还在排队的定时器到点会发现自己"换代了"，直接放弃回填：

```js
const generation = node.__captionGen || 0;
node.__swapTimer = setTimeout(() => {
  if ((node.__captionGen || 0) !== generation) return;  // 期间被清空过，别回填
  paint();
}, CINEMA_SWAP_MS);
```

> [!TIP]
> 凡是"延迟执行 + 共享目标"的组合，都值得配一个代数（generation）令牌。
> 只取消定时器是不够的——它可能是在你取消之后才被排上的。

## 设置为什么改了不生效

用户报：在设置窗口里改「播放面板」「自定义背景」「幻灯片轮播」，点了没反应，非得重启。

查下来是两层接力断了：

1. 设置面板在**独立窗口**里挂载时，`mountSettingsPanel` 没有传 `apply` 回调。那边改任何东西都只写 `localStorage`，`adapter.apply?.()` 是 `undefined` 直接跳过。
2. 主窗口靠 `storage` 事件接续，但那个监听只覆盖了早期的一批键（`sfx` / `fontScale` / `lyricDisplay` 等），后来新增的全没在里面。

```js
// 补上的分支
} else if (key === 'coverMode' || key === 'stageNoLive2d') {
  applyStageLayout();
} else if (key === 'customBackdropActive' || key === 'customBackdropImports') {
  void applyBackdrop({ instant: true });
  refreshBackdropSettings();
  applyBackdropSlideshow();
}
```

这类 bug 的特征是**"设置项加得很快，接线没人管"**。一个新开关要真正生效，需要三处都对：UI 控件、存储键、应用侧监听。少一处就是"点了没反应"。

## 离线更新包：自己写 zip、逐文件校验

更新包是一个 zip：`manifest.json`（版本 + 每个文件的 sha256）+ 需要覆盖的文件。只打代码与界面，不含几个 GB 的模型和歌曲。

zip 是自己写的（`app/desktop/zip.cjs`），没用第三方库：写入端按 STORE/Deflate 拼字节，读取端解析中央目录。文件少、体积小，自己写反而更好调试。

安装端逐个校验：

```js
for (const f of manifest.files) {
  const data = entries.get(f.path);
  const hash = createHash('sha256').update(data).digest('hex');
  if (hash !== f.sha256) throw new Error('校验失败: ' + f.path);
}
```

> [!WARN]
> `package.json` 要**合并**而不是覆盖。仓库里那份没有 `main` 字段，而安装目录里那份靠
> `"main": "app/desktop/main.cjs"` 才能启动——直接覆盖会让应用装完打不开。
> 合并时还要强制保留 `main`，并且校验目标文件存在。

一个 66 文件、0.95 MB 的补丁，装完自动重启。完整安装包是另一条路：5.91 GB / 29611 个文件，按 GitHub 单文件 2 GB 上限切成 4 片，装的时候按文件名顺序拼回流。

## 取舍

- **不打包换透明**：源码可直接读，改完刷新见效；代价是没有 tree-shaking、没有按需加载，首屏赌一个大文件。
- **自己写工具换可控**：zip、更新器、补丁构建全是仓库内的脚本，格式自己定；代价是要自己保证正确性。
- **真实窗口验证换可信**：headless 跑得快但会骗人（见第二节），关键修复一律启动真实应用 + CDP 逐帧量。
- **限制要有前提**：构图修正、平移限幅这类"保护性约束"，必须写清在什么前提下成立，否则会变成另一种 bug。

## 两个真实的坑

> [!DANGER]
> 环境变量 `ELECTRON_RUN_AS_NODE=1` 会让 Electron 以纯 Node 运行——双击应用毫无反应，
> 退出码还是 0。查了半小时才想到去读环境变量。

另一个是 PowerShell 的：

```powershell
# 错：会加 BOM，导致 Node 报 SyntaxError，位置看起来毫不相关
Set-Content -Path x.mjs -Encoding utf8 -Value $t

# 对：显式不带 BOM
[IO.File]::WriteAllText($p, $t, [Text.UTF8Encoding]::new($false))
```

还有一次更尴尬的：清理测试数据时把用户的偏好键一起删了，代码里那个键默认是"隐藏"，于是"壁纸歌词不见了"。教训是**测试清理只碰自己造的数据**，别人的键一个不动。
