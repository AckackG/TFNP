export const SEARCH_ENGINES = {
  google: "https://www.google.com/search?q=",
  bing: "https://cn.bing.com/search?q=",
  sogou: "https://www.sogou.com/web?query=",
};

// 默认图标标识符
export const DEFAULT_FAVICON = "default48";
export const CHROME_FAVICON_PREFIX = "chrome-favicon:";

// 边框颜色选项 (第一个为透明)
export const BORDER_COLORS = [
  "transparent",
  "#FF5733", // 橙红色
  "#33FF57", // 亮绿色
  "#3357FF", // 宝蓝色
  "#FF33A1", // 亮粉色
  "#F1C40F", // 黄色
  "#33FFF3", // 青色
  "#9B59B6", // 紫色
  "#E67E22", // 胡萝卜橙
];

// 颜色含义默认值：标签页按“主题”分类，颜色表达“你与这个网站的关系”
export const DEFAULT_COLOR_LABELS = {
  "#FF5733": "每日必开",
  "#F1C40F": "神器",
  "#33FF57": "靠谱常用",
  "#3357FF": "查阅备查",
  "#33FFF3": "新发现·待试",
  "#9B59B6": "已付费/订阅",
  "#FF33A1": "备胎/替代",
  "#E67E22": "慢/需代理",
};

export const COLOR_LABEL_MAX_LENGTH = 12;
