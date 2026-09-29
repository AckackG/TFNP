// 类似 Excel 三色刻度：本 TAB 内最小值=白、中位数=黄、最大值=红（不跨 TAB 比较）
const SCALE_LOW = [255, 255, 255];
const SCALE_MID = [255, 214, 51];
const SCALE_HIGH = [255, 69, 58];

const mixColor = (from, to, t) =>
  `rgb(${from.map((c, i) => Math.round(c + (to[i] - c) * t)).join(", ")})`;

const getMedian = (sorted) => {
  const mid = (sorted.length - 1) / 2;
  return (sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2;
};

/**
 * 根据一个 TAB 内所有网站的点击次数（含 0）建立刻度，返回 count -> 颜色 的函数。
 */
export const createClickScale = (counts) => {
  const sorted = [...counts].sort((a, b) => a - b);
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const mid = sorted.length ? getMedian(sorted) : 0;

  return (value) => {
    if (max === min) return mixColor(SCALE_LOW, SCALE_LOW, 0);
    if (value <= mid) {
      return mixColor(SCALE_LOW, SCALE_MID, mid === min ? 0 : (value - min) / (mid - min));
    }
    return mixColor(SCALE_MID, SCALE_HIGH, (value - mid) / (max - mid));
  };
};
