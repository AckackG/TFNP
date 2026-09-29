import { test } from "node:test";
import assert from "node:assert/strict";
import { repairAppData } from "../js/dataRepair.js";
import { icon, tab, config, appData } from "./helpers/fixtures.js";

const good = () => appData(config([tab("t1", [icon("a"), icon("b")])]));

test("结构完好的数据不做改动", () => {
  const result = repairAppData(good());
  assert.equal(result.changed, false);
});

test("非对象输入得到一个带默认标签页的空结构", () => {
  for (const input of [null, undefined, "x", []]) {
    const { data, changed } = repairAppData(input);
    assert.equal(changed, true);
    assert.equal(data.config.tabs.length, 1);
    assert.deepEqual(data.statistics, { iconStats: {} });
    assert.equal(data.update_timestamp, 0);
  }
});

test("数组里的 null 项被移除，排序值重新连续", () => {
  const data = good();
  data.config.tabs[0].icons = [null, icon("a", { order: 5 }), undefined, icon("b", { order: 9 })];
  const result = repairAppData(data);
  assert.equal(result.removedIcons, 2);
  assert.deepEqual(result.data.config.tabs[0].icons.map((i) => [i.id, i.order]), [["a", 0], ["b", 1]]);
});

test("重复或缺失的 id 会被重新生成", () => {
  const data = good();
  data.config.tabs[0].icons[1].id = "a";
  data.config.tabs.push(tab("t1"));
  const { data: fixed } = repairAppData(data);
  const iconIds = fixed.config.tabs.flatMap((t) => t.icons).map((i) => i.id);
  assert.equal(new Set(iconIds).size, iconIds.length);
  assert.notEqual(fixed.config.tabs[0].id, fixed.config.tabs[1].id);
});

test("网站字段被规范为字符串", () => {
  const data = good();
  Object.assign(data.config.tabs[0].icons[0], { name: 5, description: null, borderColor: undefined });
  const { data: fixed } = repairAppData(data);
  const a = fixed.config.tabs[0].icons[0];
  assert.deepEqual([a.name, a.description, a.borderColor], ["5", "", ""]);
});

test("颜色含义：非法颜色、非字符串值被清理；值会裁剪；空对象被删除", () => {
  const data = good();
  data.config.colorLabels = { "#F1C40F": "  好  ", bad: "x", "#3357FF": 5, transparent: "y" };
  let result = repairAppData(data);
  assert.equal(result.changed, true);
  assert.deepEqual(result.data.config.colorLabels, { "#F1C40F": "好" });

  const cleared = good();
  cleared.config.colorLabels = { "#F1C40F": "" }; // 刻意清空是合法的
  result = repairAppData(cleared);
  assert.equal(result.changed, false);

  const notRecord = good();
  notRecord.config.colorLabels = ["x"];
  result = repairAppData(notRecord);
  assert.equal("colorLabels" in result.data.config, false);

  const empty = good();
  empty.config.colorLabels = { bad: "x" };
  assert.equal("colorLabels" in repairAppData(empty).data.config, false);
});

test("没有颜色含义字段时不会补写（不产生无意义的改动）", () => {
  const { data, changed } = repairAppData(good());
  assert.equal(changed, false);
  assert.equal("colorLabels" in data.config, false);
});
