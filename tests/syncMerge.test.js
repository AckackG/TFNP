import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeConfigs, configsEqual, stableStringify } from "../js/syncMerge.js";
import { icon, tab, config, outline } from "./helpers/fixtures.js";

const base = () =>
  config([tab("t1", [icon("a"), icon("b"), icon("c")]), tab("t2", [icon("d")])]);
const findIcon = (cfg, id) => cfg.tabs.flatMap((t) => t.icons).find((i) => i.id === id);

test("stableStringify 与键顺序无关", () => {
  assert.equal(stableStringify({ a: 1, b: [1, { y: 2, x: 1 }] }), stableStringify({ b: [1, { x: 1, y: 2 }], a: 1 }));
  assert.ok(configsEqual({ tabs: [], x: undefined }, { tabs: [] }));
  assert.ok(!configsEqual({ tabs: [1] }, { tabs: [] }));
});

test("两端都没改：结果等于原配置", () => {
  const merged = mergeConfigs(base(), base(), base());
  assert.ok(configsEqual(merged, base()));
});

test("两端各自新增网站：全部保留", () => {
  const local = base();
  local.tabs[0].icons.push(icon("local-new", { order: 3 }));
  const remote = base();
  remote.tabs[1].icons.push(icon("remote-new", { order: 1 }));
  const merged = mergeConfigs(base(), local, remote);
  assert.deepEqual(outline(merged), { t1: ["a", "b", "c", "local-new"], t2: ["d", "remote-new"] });
});

test("一端删除、另一端未改：删除生效（两个方向）", () => {
  const local = base();
  local.tabs[0].icons = local.tabs[0].icons.filter((i) => i.id !== "b");
  assert.deepEqual(outline(mergeConfigs(base(), local, base())).t1, ["a", "c"]);
  assert.deepEqual(outline(mergeConfigs(base(), base(), local)).t1, ["a", "c"]);
});

test("一端删除、另一端只调整了排序：删除仍生效", () => {
  const local = base();
  local.tabs[0].icons = local.tabs[0].icons.filter((i) => i.id !== "a");
  const remote = base();
  remote.tabs[0].icons.forEach((i, idx) => (i.order = 2 - idx)); // 倒序
  const merged = mergeConfigs(base(), local, remote);
  assert.ok(!findIcon(merged, "a"));
});

test("一端删除、另一端修改了内容：保留修改，不丢数据", () => {
  const local = base();
  local.tabs[0].icons = local.tabs[0].icons.filter((i) => i.id !== "b");
  const remote = base();
  findIcon(remote, "b").name = "改过的名字";
  const merged = mergeConfigs(base(), local, remote);
  assert.equal(findIcon(merged, "b").name, "改过的名字");
});

test("同一网站不同字段的修改会合并到一起", () => {
  const local = base();
  findIcon(local, "a").borderColor = "#F1C40F";
  const remote = base();
  findIcon(remote, "a").name = "新名字";
  const merged = findIcon(mergeConfigs(base(), local, remote), "a");
  assert.equal(merged.borderColor, "#F1C40F");
  assert.equal(merged.name, "新名字");
});

test("同一字段两端改成不同值：以本机为准", () => {
  const local = base();
  findIcon(local, "a").name = "本机";
  const remote = base();
  findIcon(remote, "a").name = "云端";
  assert.equal(findIcon(mergeConfigs(base(), local, remote), "a").name, "本机");
});

test("云端把网站移动到另一标签页、本机改了名字：两者都生效", () => {
  const local = base();
  findIcon(local, "a").name = "本机改名";
  const remote = base();
  const [moved] = remote.tabs[0].icons.splice(0, 1);
  remote.tabs[1].icons.push({ ...moved, order: 1 });
  const merged = mergeConfigs(base(), local, remote);
  assert.deepEqual(outline(merged), { t1: ["b", "c"], t2: ["d", "a"] });
  assert.equal(findIcon(merged, "a").name, "本机改名");
});

test("云端删除了标签页、本机往里加了网站：标签页带着新网站被保留，旧网站按删除处理", () => {
  const local = base();
  local.tabs[1].icons.push(icon("new-in-t2", { order: 1 }));
  const remote = base();
  remote.tabs = remote.tabs.filter((t) => t.id !== "t2");
  const merged = mergeConfigs(base(), local, remote);
  assert.deepEqual(outline(merged).t2, ["new-in-t2"]);
  assert.equal(merged.tabs.find((t) => t.id === "t2").name, "t2");
});

test("一端删除标签页且另一端未改：标签页及其网站一起删除", () => {
  const remote = base();
  remote.tabs = remote.tabs.filter((t) => t.id !== "t2");
  const merged = mergeConfigs(base(), base(), remote);
  assert.deepEqual(outline(merged), { t1: ["a", "b", "c"] });
});

test("标签页改名与新增标签页都能合并", () => {
  const local = base();
  local.tabs[0].name = "工作";
  const remote = base();
  remote.tabs.push(tab("t3", [icon("e")], { order: 2 }));
  const merged = mergeConfigs(base(), local, remote);
  assert.equal(merged.tabs[0].name, "工作");
  assert.deepEqual(outline(merged).t3, ["e"]);
});

test("两端各自新增了同一网址：只保留一个（本机的）", () => {
  const local = base();
  local.tabs[0].icons.push(icon("L", { url: "https://same.com/", order: 3 }));
  const remote = base();
  remote.tabs[0].icons.push(icon("R", { url: "https://SAME.com", order: 3 }));
  const merged = mergeConfigs(base(), local, remote);
  assert.ok(findIcon(merged, "L"));
  assert.ok(!findIcon(merged, "R"));
});

test("从未同步过（无 base）：并集合并，任何一端的数据都不删除", () => {
  const local = config([tab("home", [icon("x", { url: "https://x.com/" })])]);
  const remote = base();
  const merged = mergeConfigs(null, local, remote);
  assert.deepEqual(outline(merged), { t1: ["a", "b", "c"], t2: ["d"], home: ["x"] });
});

test("无 base 时，本机新加的网站与云端已有网址相同：不重复", () => {
  const local = config([tab("t1", [icon("dup", { url: "https://a.example.com/" })])]);
  const merged = mergeConfigs(null, local, base());
  const urls = merged.tabs.flatMap((t) => t.icons).map((i) => i.url);
  assert.equal(urls.filter((u) => u === "https://a.example.com/").length, 1);
});

test("颜色含义按颜色逐项合并", () => {
  const b = { ...base(), colorLabels: { "#F1C40F": "旧" } };
  const local = { ...base(), colorLabels: { "#F1C40F": "旧", "#FF5733": "本机" } };
  const remote = { ...base(), colorLabels: { "#F1C40F": "云端改" } };
  const merged = mergeConfigs(b, local, remote);
  assert.deepEqual(merged.colorLabels, { "#F1C40F": "云端改", "#FF5733": "本机" });
});

test("颜色含义全部恢复默认（删除字段）也能同步", () => {
  const b = { ...base(), colorLabels: { "#F1C40F": "旧" } };
  const merged = mergeConfigs(b, base(), b);
  assert.equal(merged.colorLabels, undefined);
});

test("合并结果的排序值连续且从 0 开始", () => {
  const local = base();
  local.tabs[0].icons.push(icon("n1", { order: 10 }));
  const remote = base();
  remote.tabs[0].icons.push(icon("n2", { order: 10 }));
  const merged = mergeConfigs(base(), local, remote);
  merged.tabs.forEach((t, ti) => {
    assert.equal(t.order, ti);
    t.icons.forEach((i, ii) => assert.equal(i.order, ii));
  });
});

test("合并不会修改传入的对象", () => {
  const b = base();
  const local = base();
  local.tabs[0].icons.push(icon("n", { order: 3 }));
  const remote = base();
  const snapshot = [stableStringify(b), stableStringify(local), stableStringify(remote)];
  mergeConfigs(b, local, remote);
  assert.deepEqual([stableStringify(b), stableStringify(local), stableStringify(remote)], snapshot);
});
