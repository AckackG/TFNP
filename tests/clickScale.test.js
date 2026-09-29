import { test } from "node:test";
import assert from "node:assert/strict";
import { createClickScale } from "../js/clickScale.js";

const WHITE = "rgb(255, 255, 255)";
const YELLOW = "rgb(255, 214, 51)";
const RED = "rgb(255, 69, 58)";

test("最小值白、中位数黄、最大值红", () => {
  const scale = createClickScale([1, 5, 9]);
  assert.equal(scale(1), WHITE);
  assert.equal(scale(5), YELLOW);
  assert.equal(scale(9), RED);
});

test("中间值线性插值", () => {
  const scale = createClickScale([0, 10, 20]);
  assert.equal(scale(5), "rgb(255, 235, 153)");
});

test("全部相同或只有一个值时为白色", () => {
  assert.equal(createClickScale([3, 3, 3])(3), WHITE);
  assert.equal(createClickScale([7])(7), WHITE);
  assert.equal(createClickScale([])(0), WHITE);
});

test("大量 0 次时，被点过的网站从黄到红", () => {
  const scale = createClickScale([0, 0, 0, 0, 2, 10]);
  assert.equal(scale(10), RED);
  assert.notEqual(scale(2), WHITE);
});

test("刻度只取决于传入的这一组（每个 TAB 单独计算）", () => {
  assert.equal(createClickScale([1, 2, 3])(3), RED);
  assert.equal(createClickScale([3, 100, 200])(3), WHITE);
});
