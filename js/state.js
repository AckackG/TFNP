import { repairAppData } from "./dataRepair.js";
import { SEARCH_ENGINES, DEFAULT_COLOR_LABELS, COLOR_LABEL_MAX_LENGTH } from "./constants.js";

// Using an object to hold the state, so it can be mutated across modules.
export const state = {
  appData: {},
  activeTabId: null,
  sortableInstances: [],
  currentSearchEngine: "google", // 'google', 'bing', or 'sogou'
  importedData: null,
  clickStats: {}, // { [iconId]: 点击次数 }，仅本地保存，不参与同步
};

export const loadData = async () => {
  const result = await chrome.storage.local.get([
    "smartNavData",
    "searchEngine",
    "activeTabId",
    "clickStats",
  ]);
  // Handle main app data
  if (result.smartNavData) {
    const repairResult = repairAppData(result.smartNavData);
    state.appData = repairResult.data;

    if (repairResult.changed) {
      // 修复只恢复结构，不更新时间戳或触发自动同步，避免抢在较新的云端数据前面。
      await chrome.storage.local.set({ smartNavData: state.appData });
      console.warn("已自动修复主页数据", {
        removedTabs: repairResult.removedTabs,
        removedIcons: repairResult.removedIcons,
      });
    }

    // 恢复上次选中的标签页（本地设置，不参与同步）；若已失效则回退到第一个
    const tabs = state.appData.config.tabs;
    state.activeTabId = tabs.some((t) => t.id === result.activeTabId)
      ? result.activeTabId
      : tabs[0].id;
  } else {
    // 全新/空配置的时间戳必须为 0，确保首次同步走"拉取云端"而非"推送空数据覆盖云端"
    state.appData = {
      version: "1.0",
      config: { tabs: [{ id: `tab-${Date.now()}`, name: "主页", order: 0, icons: [] }] },
      statistics: { iconStats: {} },
      update_timestamp: 0, // Config timestamp
      stats_timestamp: 0, // Stats timestamp
    };
    state.activeTabId = state.appData.config.tabs[0].id;
    // 直接落盘，绕过 saveData（它会把时间戳自增为 now，导致空数据被判为"最新"）
    await chrome.storage.local.set({ smartNavData: state.appData });
  }

  await loadClickStats(result.clickStats);

  // Handle search engine preference
  if (
    result.searchEngine &&
    Object.prototype.hasOwnProperty.call(SEARCH_ENGINES, result.searchEngine)
  ) {
    state.currentSearchEngine = result.searchEngine;
  } else {
    state.currentSearchEngine = "google";
  }
};

// 本页最近写入的数据快照，用于在 storage.onChanged 中识别“自己写的”变更
const recentOwnWrites = [];
const rememberOwnWrite = (json) => {
  recentOwnWrites.push(json);
  if (recentOwnWrites.length > 10) recentOwnWrites.shift();
};

/**
 * 保存数据到本地存储。自动同步由后台监听 storage 变化触发，页面随即关闭也不会漏掉。
 */
export const saveData = async () => {
  state.appData.update_timestamp = Date.now();
  rememberOwnWrite(JSON.stringify(state.appData));
  await chrome.storage.local.set({ smartNavData: state.appData });
};

/**
 * 其他页面或后台同步写入了新数据时，替换本页内存中的数据。
 * 返回 true 表示数据有变化、需要重绘。
 */
export const applyExternalAppData = (value) => {
  if (!value) return false;
  const json = JSON.stringify(value);
  if (json === JSON.stringify(state.appData) || recentOwnWrites.includes(json)) return false;

  state.appData = repairAppData(value).data;
  const tabs = state.appData.config.tabs;
  if (!tabs.some((t) => t.id === state.activeTabId)) {
    state.activeTabId = tabs[0].id;
  }
  return true;
};

export const saveSearchEnginePreference = async () => {
  await chrome.storage.local.set({ searchEngine: state.currentSearchEngine });
};

// 记住当前选中的标签页（本地设置，独立键，不参与同步）
export const saveActiveTabPreference = async () => {
  await chrome.storage.local.set({ activeTabId: state.activeTabId });
};

// 颜色含义：用户覆盖值优先（空字符串表示刻意清空），否则回退到默认值
export const getColorLabel = (color) => {
  if (!color || color === "transparent") return "";
  const overrides = state.appData.config?.colorLabels;
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, color)) {
    return overrides[color];
  }
  return DEFAULT_COLOR_LABELS[color] || "";
};

// 只保存与默认值不同的项，全部为默认时删除字段
export const setColorLabels = async (labels) => {
  const overrides = {};
  Object.entries(labels).forEach(([color, label]) => {
    const cleaned = String(label ?? "").trim().slice(0, COLOR_LABEL_MAX_LENGTH);
    if (cleaned !== (DEFAULT_COLOR_LABELS[color] || "")) {
      overrides[color] = cleaned;
    }
  });

  if (Object.keys(overrides).length > 0) {
    state.appData.config.colorLabels = overrides;
  } else {
    delete state.appData.config.colorLabels;
  }
  await saveData("config");
};

// --- 点击统计（仅本地） ---
const sanitizeClickStats = (value) => {
  const stats = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    Object.entries(value).forEach(([iconId, count]) => {
      const n = Number(count);
      if (Number.isFinite(n) && n > 0) stats[iconId] = Math.floor(n);
    });
  }
  return stats;
};

// 从旧版 smartNavData.statistics 迁移一次；之后统计与配置分开存放，互不覆盖
const loadClickStats = async (storedClickStats) => {
  if (storedClickStats !== undefined) {
    state.clickStats = sanitizeClickStats(storedClickStats);
    return;
  }

  const legacy = {};
  Object.entries(state.appData.statistics?.iconStats || {}).forEach(([iconId, stats]) => {
    legacy[iconId] = stats?.totalClicks;
  });
  state.clickStats = sanitizeClickStats(legacy);
  state.appData.statistics = { iconStats: {} };
  // 不更新时间戳：迁移不是用户编辑，不应触发配置推送
  await chrome.storage.local.set({
    clickStats: state.clickStats,
    smartNavData: state.appData,
  });
};

// 其他新标签页写入后同步到内存，避免旧页面用过期数据覆盖
export const applyExternalClickStats = (value) => {
  state.clickStats = sanitizeClickStats(value);
};

const saveClickStats = () => chrome.storage.local.set({ clickStats: state.clickStats });

export const incrementClickCount = (iconId) => {
  if (!iconId) return Promise.resolve();
  state.clickStats[iconId] = (state.clickStats[iconId] || 0) + 1;
  // 同步调用 set：左键点击会立即跳转离开本页，不能先 await 其他异步操作
  return saveClickStats();
};

export const removeClickStats = (iconIds) => {
  let changed = false;
  iconIds.forEach((iconId) => {
    if (iconId in state.clickStats) {
      delete state.clickStats[iconId];
      changed = true;
    }
  });
  return changed ? saveClickStats() : Promise.resolve();
};

export const replaceClickStats = (value) => {
  state.clickStats = sanitizeClickStats(value);
  return saveClickStats();
};

// 与旧版备份文件格式兼容：statistics.iconStats[iconId].totalClicks
export const clickStatsToLegacy = () => {
  const iconStats = {};
  Object.entries(state.clickStats).forEach(([iconId, count]) => {
    iconStats[iconId] = { totalClicks: count };
  });
  return { iconStats };
};
