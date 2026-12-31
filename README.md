# WeiqiStats WebUI

围棋赛事公开查询界面，包含赛事签表、棋手档案、交锋、等级分和棋谱查看。

## 运行

将 `web/` 作为站点静态根目录，首页为 `index.html`。运行时需要在同一域名下提供以下资源。

- 将 `/api/v1/` 转发到 Go Stats 公开只读 API。
- 在 `/players-directory.json` 提供与 API 数据版本匹配的公开棋手目录。

仓库只维护公开界面，不包含数据库、棋手数据快照或本地编辑器。脚本、样式、字体和图标使用稳定文件名。直接托管这些文件时，建议用 `Cache-Control: no-cache` 配合 `ETag` 或 `Last-Modified`，以便更新后重新验证缓存。部署构建生成的带指纹文件应留在独立的输出目录。

## 检查

在仓库根目录使用 Python 3.12 或更高版本即可核对页面、静态资源引用、按需加载依赖和旗帜文件校验值。

```sh
python -B scripts/check_webui.py
python -B tests/unit/test_webui_assets.py
```

GitHub Actions 在推送和拉取请求中运行以上检查，并使用 Node.js 22 检查所有公开脚本的语法。
