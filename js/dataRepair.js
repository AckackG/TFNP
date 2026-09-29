import { BORDER_COLORS, COLOR_LABEL_MAX_LENGTH } from "./constants.js";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const createRecoveredId = (type, index) =>
  `${type}-recovered-${Date.now()}-${index}-${Math.random().toString(16).slice(2)}`;

/**
 * 修复来自 Chrome Storage、WebDAV 或备份文件的核心数据结构。
 *
 * JSON.stringify 会把数组中的 undefined 保存为 null。旧版拖拽逻辑一旦
 * 使用了包含“添加按钮”的 DOM 下标，就可能产生这种坏项。本函数保留所有
 * 仍可识别的数据，只移除无法恢复的项，并重新建立连续的排序值。
 */
export const repairAppData = (input) => {
  let changed = false;
  let removedTabs = 0;
  let removedIcons = 0;

  const data = isRecord(input) ? input : {};
  if (data !== input) changed = true;

  if (typeof data.version !== "string" || !data.version) {
    data.version = "1.0";
    changed = true;
  }

  if (!isRecord(data.config)) {
    data.config = {};
    changed = true;
  }

  const sourceTabs = Array.isArray(data.config.tabs) ? data.config.tabs : [];
  if (sourceTabs !== data.config.tabs) changed = true;

  const usedTabIds = new Set();
  const usedIconIds = new Set();
  const tabs = [];

  sourceTabs.forEach((tab, tabIndex) => {
    if (!isRecord(tab)) {
      removedTabs++;
      changed = true;
      return;
    }

    if (typeof tab.id !== "string" || !tab.id || usedTabIds.has(tab.id)) {
      tab.id = createRecoveredId("tab", tabIndex);
      changed = true;
    }
    usedTabIds.add(tab.id);

    if (typeof tab.name !== "string") {
      tab.name = `标签页 ${tabIndex + 1}`;
      changed = true;
    }

    const sourceIcons = Array.isArray(tab.icons) ? tab.icons : [];
    if (sourceIcons !== tab.icons) changed = true;

    const icons = [];
    sourceIcons.forEach((icon, iconIndex) => {
      if (!isRecord(icon)) {
        removedIcons++;
        changed = true;
        return;
      }

      if (typeof icon.id !== "string" || !icon.id || usedIconIds.has(icon.id)) {
        icon.id = createRecoveredId("icon", iconIndex);
        changed = true;
      }
      usedIconIds.add(icon.id);

      if (!Number.isFinite(icon.order)) {
        icon.order = iconIndex;
        changed = true;
      }

      ["name", "url", "description", "faviconCache", "borderColor"].forEach((field) => {
        if (typeof icon[field] !== "string") {
          icon[field] = icon[field] == null ? "" : String(icon[field]);
          changed = true;
        }
      });
      icons.push(icon);
    });

    icons.sort((a, b) => a.order - b.order);
    icons.forEach((icon, iconIndex) => {
      if (icon.order !== iconIndex) {
        icon.order = iconIndex;
        changed = true;
      }
    });
    tab.icons = icons;

    if (!Number.isFinite(tab.order)) {
      tab.order = tabIndex;
      changed = true;
    }
    tabs.push(tab);
  });

  tabs.sort((a, b) => a.order - b.order);
  tabs.forEach((tab, tabIndex) => {
    if (tab.order !== tabIndex) {
      tab.order = tabIndex;
      changed = true;
    }
  });

  if (tabs.length === 0) {
    tabs.push({
      id: createRecoveredId("tab", 0),
      name: "主页",
      order: 0,
      icons: [],
    });
    changed = true;
  }
  data.config.tabs = tabs;

  // 颜色含义只保存用户改过的项；缺失时读取默认值，不在此补写
  if ("colorLabels" in data.config) {
    if (!isRecord(data.config.colorLabels)) {
      delete data.config.colorLabels;
      changed = true;
    } else {
      const labels = data.config.colorLabels;
      Object.keys(labels).forEach((color) => {
        if (!BORDER_COLORS.includes(color) || color === "transparent") {
          delete labels[color];
          changed = true;
          return;
        }
        if (typeof labels[color] !== "string") {
          delete labels[color];
          changed = true;
          return;
        }
        const cleaned = labels[color].trim().slice(0, COLOR_LABEL_MAX_LENGTH);
        if (cleaned !== labels[color]) {
          labels[color] = cleaned;
          changed = true;
        }
      });
      if (Object.keys(labels).length === 0) {
        delete data.config.colorLabels;
        changed = true;
      }
    }
  }

  if (!isRecord(data.statistics)) {
    data.statistics = {};
    changed = true;
  }
  if (!isRecord(data.statistics.iconStats)) {
    data.statistics.iconStats = {};
    changed = true;
  }
  Object.entries(data.statistics.iconStats).forEach(([iconId, stats]) => {
    if (!isRecord(stats)) {
      delete data.statistics.iconStats[iconId];
      changed = true;
      return;
    }

    const totalClicks = Number(stats.totalClicks);
    if (!Number.isFinite(totalClicks) || stats.totalClicks !== totalClicks) {
      stats.totalClicks = Number.isFinite(totalClicks) ? totalClicks : 0;
      changed = true;
    }
  });

  if (!Number.isFinite(data.update_timestamp)) {
    data.update_timestamp = 0;
    changed = true;
  }
  if (!Number.isFinite(data.stats_timestamp)) {
    data.stats_timestamp = data.update_timestamp;
    changed = true;
  }

  return { data, changed, removedTabs, removedIcons };
};
