import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeChrome } from "./helpers/fakeChrome.js";
import { icon, tab, config, appData } from "./helpers/fixtures.js";

const fake = { current: null };
const install = (initial) => {
  fake.current = createFakeChrome(initial);
  globalThis.chrome = fake.current.chrome;
  return fake.current;
};
install({});
const S = await import("../js/state.js");
const { state } = S;

const withLegacyStats = () =>
  appData(config([tab("t1", [icon("a"), icon("b")])]), {
    update_timestamp: 123,
    statistics: { iconStats: { a: { totalClicks: 7, timestamps: [1, 2] }, b: { totalClicks: 0 } } },
  });

beforeEach(() => {
  state.appData = {};
  state.clickStats = {};
  state.activeTabId = null;
});

test("全新安装：生成默认主页，时间戳为 0（首次同步会先拉取云端）", async () => {
  const f = install({});
  await S.loadData();
  assert.equal(state.appData.update_timestamp, 0);
  assert.equal(state.appData.config.tabs.length, 1);
  assert.equal(state.activeTabId, state.appData.config.tabs[0].id);
  assert.deepEqual(f.store.clickStats, {});
});

test("旧版点击统计只迁移一次，且不改动配置时间戳", async () => {
  const f = install({ smartNavData: withLegacyStats() });
  await S.loadData();
  assert.deepEqual(f.store.clickStats, { a: 7 });
  assert.deepEqual(f.store.smartNavData.statistics, { iconStats: {} });
  assert.equal(f.store.smartNavData.update_timestamp, 123);

  await S.incrementClickCount("a");
  await S.loadData(); // 再次加载不会重新迁移
  assert.deepEqual(state.clickStats, { a: 8 });
});

test("恢复上次选中的标签页；失效时回退到第一个", async () => {
  const data = appData(config([tab("t1"), tab("t2")]));
  install({ smartNavData: data, activeTabId: "t2" });
  await S.loadData();
  assert.equal(state.activeTabId, "t2");
  install({ smartNavData: data, activeTabId: "gone" });
  await S.loadData();
  assert.equal(state.activeTabId, "t1");
});

test("点击计数：累加、删除、整体替换、导出为旧格式", async () => {
  const f = install({ smartNavData: withLegacyStats(), clickStats: {} });
  await S.loadData();
  await S.incrementClickCount("a");
  await S.incrementClickCount("a");
  await S.incrementClickCount("b");
  await S.incrementClickCount(""); // 空 id 忽略
  assert.deepEqual(f.store.clickStats, { a: 2, b: 1 });

  await S.removeClickStats(["a", "not-exist"]);
  assert.deepEqual(f.store.clickStats, { b: 1 });

  await S.replaceClickStats({ x: 3, y: -1, z: "abc", w: 2.7 });
  assert.deepEqual(f.store.clickStats, { x: 3, w: 2 });
  assert.deepEqual(S.clickStatsToLegacy(), { iconStats: { x: { totalClicks: 3 }, w: { totalClicks: 2 } } });
});

test("其他页面写入的点击统计会同步到本页内存", () => {
  S.applyExternalClickStats({ a: 5, bad: "x" });
  assert.deepEqual(state.clickStats, { a: 5 });
  S.applyExternalClickStats(undefined);
  assert.deepEqual(state.clickStats, {});
});

test("saveData 更新时间戳并写入存储", async () => {
  const f = install({});
  state.appData = appData(config([tab("t1")]), { update_timestamp: 1 });
  await S.saveData("config");
  assert.ok(f.store.smartNavData.update_timestamp > 1);
});

test("自己写入的数据不会被当成外部修改（避免无意义重绘）", async () => {
  install({});
  state.appData = appData(config([tab("t1", [icon("a")])]));
  state.activeTabId = "t1";
  await S.saveData();
  const written = structuredClone(fake.current.store.smartNavData);
  assert.equal(S.applyExternalAppData(written), false);
  assert.equal(S.applyExternalAppData(undefined), false);
});

test("旧页面收到其他页面的新数据后替换内存，不再用过期数据覆盖", async () => {
  install({});
  state.appData = appData(config([tab("t1", [icon("a")]), tab("t2")]));
  state.activeTabId = "t2";
  const newer = appData(config([tab("t1", [icon("a"), icon("added-elsewhere")])]), { update_timestamp: 999 });

  assert.equal(S.applyExternalAppData(newer), true);
  assert.deepEqual(state.appData.config.tabs[0].icons.map((i) => i.id), ["a", "added-elsewhere"]);
  assert.equal(state.activeTabId, "t1"); // 当前标签页已被删除，回退到第一个

  // 之后本页再保存，写入的是包含新网站的数据
  await S.saveData();
  assert.ok(fake.current.store.smartNavData.config.tabs[0].icons.some((i) => i.id === "added-elsewhere"));
});

test("颜色含义：默认值、覆盖、清空、恢复默认", async () => {
  install({});
  state.appData = appData(config([tab("t1")]));
  assert.equal(S.getColorLabel("#F1C40F"), "神器");
  assert.equal(S.getColorLabel("transparent"), "");
  assert.equal(S.getColorLabel(""), "");
  assert.equal(S.getColorLabel("#123456"), "");

  await S.setColorLabels({ "#F1C40F": "  宝藏  ", "#FF5733": "", "#33FF57": "靠谱常用" });
  assert.deepEqual(state.appData.config.colorLabels, { "#F1C40F": "宝藏", "#FF5733": "" });
  assert.equal(S.getColorLabel("#F1C40F"), "宝藏");
  assert.equal(S.getColorLabel("#FF5733"), ""); // 刻意清空
  assert.equal(S.getColorLabel("#33FF57"), "靠谱常用");

  await S.setColorLabels({ "#F1C40F": "一二三四五六七八九十十一十二十三" });
  assert.equal(S.getColorLabel("#F1C40F").length, 12);

  await S.setColorLabels({ "#F1C40F": "神器", "#FF5733": "每日必开" });
  assert.equal("colorLabels" in state.appData.config, false);
});
