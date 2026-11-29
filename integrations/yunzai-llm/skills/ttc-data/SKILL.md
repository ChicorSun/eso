<!-- TRSS-ESO-MANAGED: 由 TRSS ESO 自动部署；删除本项目标记后可安全自行维护。 -->
---
name: ttc-data
description: 查询 TTC 可交易物品、价格、热销商品、公会商人位置和实时在售交易
requires_tools:
  - esocn_ttc_search_item
  - esocn_ttc_price
  - esocn_ttc_hot_items
  - esocn_ttc_update_price
  - esocn_ttc_guild_trader
  - esocn_ttc_listings
---

# TTC 数据查询

## 查询路由

- 确认物品名称和 Item ID：`esocn_ttc_search_item`
- 最低价、最高价、平均价、成交均价、建议价：`esocn_ttc_price`
- 热门材料排名、成交额和图标：`esocn_ttc_hot_items`
- 更新过期价格表：`esocn_ttc_update_price`
- 华人公会商人位置：`esocn_ttc_guild_trader`
- 当前实时在售记录、卖家和位置：`esocn_ttc_listings`

## 规则

1. 名称模糊时先调用 `esocn_ttc_search_item` 确认 Item ID，再查价格。
2. 美服使用 `NA`，欧服使用 `EU`；省略时使用插件默认服务器。
3. 价格来自本地 TTC 价格表，应同时报告返回的数据时间。
4. 如果价格或热销结果标明 `stale`，立即调用 `esocn_ttc_update_price`，传入对应的 `serverCode`；更新工具会先向用户回复“价格表过旧，正在更新”，完成后必须重新调用原查询工具。
5. 任何对话都可以调用 `esocn_ttc_update_price`；不需要判断用户身份。
6. 热销榜排序依据为近期 `成交均价 × 近期成交总数`，不是单纯价格。
7. 公会位置没有缓存时，告知用户先执行 `#更新拍卖行位置`，不要猜测城市。
8. 实时在售查询可能遇到验证码、限流、超时或页面结构变化；失败时如实说明。
9. 生成 HTML 卡片时，图片必须使用工具返回的 `卡片可用图标` 或 `iconAttachment` 路径；不要使用宿主机 `iconPath`，`render_html` 会把它替换成损坏图标。
10. 如果只有 `iconPath` 没有 `iconAttachment`，不要把它直接写进卡片；可单独用群消息发送工具发送图标。
