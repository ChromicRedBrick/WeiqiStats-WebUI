# 自托管字体子集

本目录存放用于页面排版与等宽数字的 WOFF2 字体裁剪子集（均源自 SIL Open Font License 1.1 开源字体）：

| 文件 | 源字体 | 许可 | 子集范围与用途 |
| --- | --- | --- | --- |
| `NotoSansSC-Regular.woff2` | Noto Sans SC（思源黑体，`wght=400` 静态实例化） | SIL OFL 1.1 | 覆盖 GB2312 一级字库、前端文本及棋手/赛事名录用字（共 5,206 码位），用作默认界面正文字体 |
| `NotoSansSC-Bold.woff2` | Noto Sans SC（思源黑体，`wght=700` 静态实例化） | SIL OFL 1.1 | 同上字符集，用作无衬线加粗与标题回退字重 |
| `NotoSerifSC-Medium.woff2` | Noto Serif SC（思源宋体，`wght=500` 静态实例化） | SIL OFL 1.1 | 覆盖 GB2312 一级字库、前端文本及棋手/赛事名录用字（共 5,207 码位），用作衬线正文字体 |
| `NotoSerifSC-Bold.woff2` | Noto Serif SC（思源宋体，`wght=700` 静态实例化） | SIL OFL 1.1 | 同上字符集，用作标题字体与加粗字重 |
| `LXGWWenKai-Regular.woff2` | LXGW WenKai（霞鹜文楷 Regular） | SIL OFL 1.1 | 同上字符集，用作界面正文字体 |
| `LXGWWenKai-Medium.woff2` | LXGW WenKai（霞鹜文楷 Medium） | SIL OFL 1.1 | 同上字符集，用作标题字体与加粗字重 |
| `CascadiaMono-Tabular.woff2` | Cascadia Mono | SIL OFL 1.1 | ASCII 可打印字符及常用围棋/排版标点（共 107 码位），用作 `--font-mono` 等宽数字与代码标识 |

版权声明和完整许可分别见 [Noto Sans SC](OFL-NotoSansSC.txt)、[Noto Serif SC](OFL-NotoSerifSC.txt)、[LXGW WenKai](OFL-LXGWWenKai.txt) 和 [Cascadia Mono](OFL-CascadiaMono.txt)。
