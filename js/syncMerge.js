import { normalizeUrl } from "./url.js";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// 键排序后的 JSON，用于内容比较（不受对象键顺序影响）
export const stableStringify = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};

export const configsEqual = (a, b) => stableStringify(a) === stableStringify(b);

const same = (a, b) => stableStringify(a) === stableStringify(b);

/**
 * 三方取值：只有一方相对 base 有改动时取改动方；双方都改且不同则取本地。
 * base 缺失（从未同步过）时视为双方都改动。
 */
const pick = (baseValue, localValue, remoteValue, hasBase) => {
  if (same(localValue, remoteValue)) return localValue;
  if (hasBase && same(localValue, baseValue)) return remoteValue;
  if (hasBase && same(remoteValue, baseValue)) return localValue;
  return localValue;
};

const mergeFields = (base, local, remote, skipKeys = []) => {
  const hasBase = base !== undefined;
  const result = {};
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
  keys.forEach((key) => {
    if (skipKeys.includes(key)) return;
    const value = pick(base?.[key], local?.[key], remote?.[key], hasBase);
    if (value !== undefined) result[key] = value;
  });
  return result;
};

// 判断“是否只在排序上与 base 不同”——排序变化不足以阻止另一端的删除
const withoutOrder = (item) => {
  if (!item) return item;
  const { order, ...rest } = item;
  return rest;
};

/**
 * 以 id 为键三方合并一组记录。
 * - 一端新增：保留
 * - 一端删除、另一端未改（忽略排序）：删除
 * - 一端删除、另一端有实质修改：保留修改（宁可多留，不丢数据）
 * - 双方都有：逐字段三方合并
 */
const mergeRecords = (baseMap, localMap, remoteMap, mergeOne) => {
  const result = new Map();
  const ids = new Set([...localMap.keys(), ...remoteMap.keys()]);
  ids.forEach((id) => {
    const base = baseMap.get(id);
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (local && remote) {
      result.set(id, mergeOne(base, local, remote));
    } else if (local) {
      if (base && same(withoutOrder(local), withoutOrder(base))) return; // 远端删除
      result.set(id, local);
    } else {
      if (base && same(withoutOrder(remote), withoutOrder(base))) return; // 本地删除
      result.set(id, remote);
    }
  });
  return result;
};

// 把 tabs[].icons[] 摊平为 iconId -> icon（附带 tabId），以支持跨标签页移动
const flattenIcons = (config) => {
  const map = new Map();
  (config?.tabs || []).forEach((tab) => {
    (tab.icons || []).forEach((icon) => {
      map.set(icon.id, { ...icon, tabId: tab.id });
    });
  });
  return map;
};

const tabsById = (config) => {
  const map = new Map();
  (config?.tabs || []).forEach((tab) => {
    const { icons, ...rest } = tab;
    map.set(tab.id, rest);
  });
  return map;
};

const sortAndRenumber = (items) => {
  items.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(b.id));
  items.forEach((item, index) => {
    item.order = index;
  });
  return items;
};

/**
 * 三方合并配置。base 为上次同步成功时的云端配置；为 null 表示从未同步过，
 * 此时退化为并集合并（不会删除任何一端的数据）。
 */
export const mergeConfigs = (base, local, remote) => {
  const hasBase = isRecord(base);
  const baseConfig = hasBase ? base : { tabs: [] };

  // 1. 标签页（不含图标）
  const baseTabs = tabsById(baseConfig);
  const localTabs = tabsById(local);
  const remoteTabs = tabsById(remote);
  const mergedTabs = mergeRecords(baseTabs, localTabs, remoteTabs, (b, l, r) =>
    mergeFields(b, l, r)
  );

  // 2. 图标（全局按 id 合并，tabId 作为普通字段参与三方合并）
  const baseIcons = flattenIcons(baseConfig);
  const localIcons = flattenIcons(local);
  const remoteIcons = flattenIcons(remote);
  const mergedIcons = mergeRecords(baseIcons, localIcons, remoteIcons, (b, l, r) =>
    mergeFields(b, l, r)
  );

  // 3. 双方各自新增了同一网址时只保留一个（优先本地）
  const seenNewUrls = new Set();
  [...mergedIcons.entries()]
    .sort(([idA], [idB]) => Number(remoteIcons.has(idA)) - Number(remoteIcons.has(idB)))
    .forEach(([id, icon]) => {
      if (baseIcons.has(id)) return;
      const key = `${icon.tabId}|${normalizeUrl(icon.url)}`;
      if (seenNewUrls.has(key)) {
        mergedIcons.delete(id);
      } else {
        seenNewUrls.add(key);
      }
    });

  // 4. 图标所属的标签页被另一端删除时，复活该标签页，避免图标丢失
  mergedIcons.forEach((icon) => {
    if (mergedTabs.has(icon.tabId)) return;
    const tab = localTabs.get(icon.tabId) || remoteTabs.get(icon.tabId) || baseTabs.get(icon.tabId);
    if (tab) mergedTabs.set(icon.tabId, tab);
  });

  // 5. 重新组装
  const tabs = sortAndRenumber([...mergedTabs.values()].map((tab) => ({ ...tab, icons: [] })));
  const tabMap = new Map(tabs.map((tab) => [tab.id, tab]));
  mergedIcons.forEach((icon) => {
    const { tabId, ...rest } = icon;
    (tabMap.get(tabId) || tabs[0])?.icons.push(rest);
  });
  tabs.forEach((tab) => sortAndRenumber(tab.icons));

  // 6. 其余配置字段（如 colorLabels）逐字段三方合并
  const result = mergeFields(hasBase ? baseConfig : undefined, local, remote, [
    "tabs",
    "colorLabels",
  ]);
  const colorLabels = mergeFields(
    hasBase ? baseConfig.colorLabels || {} : undefined,
    local?.colorLabels || {},
    remote?.colorLabels || {}
  );
  if (Object.keys(colorLabels).length > 0) result.colorLabels = colorLabels;
  result.tabs = tabs;
  return result;
};
