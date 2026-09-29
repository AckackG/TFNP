export const icon = (id, extra = {}) => ({
  id,
  name: extra.name ?? id,
  url: extra.url ?? `https://${id}.example.com/`,
  description: "",
  faviconCache: "default48",
  borderColor: "transparent",
  ...extra,
});

export const tab = (id, icons = [], extra = {}) => ({
  id,
  name: extra.name ?? id,
  icons: icons.map((item, index) => ({ ...item, order: item.order ?? index })),
  ...extra,
});

export const config = (tabs, extra = {}) => ({
  tabs: tabs.map((t, index) => ({ ...t, order: t.order ?? index })),
  ...extra,
});

export const appData = (cfg, extra = {}) => ({
  version: "1.0",
  config: cfg,
  statistics: { iconStats: {} },
  update_timestamp: 1,
  stats_timestamp: 1,
  ...extra,
});

// 按“标签页 -> 图标 id 列表”概括配置，方便断言
export const outline = (cfg) =>
  Object.fromEntries(cfg.tabs.map((t) => [t.id, t.icons.map((i) => i.id)]));
