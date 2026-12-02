// 纯函数模块：不依赖 DOM，可在页面与后台 Service Worker 中共用
const URL_SCHEME_RE = /^[a-z][a-z\d+.-]*:/i;
const HOST_PORT_WITHOUT_SCHEME_RE =
  /^(?:localhost|\[[0-9a-f:]+\]|[^/?#:\s]+(?:\.[^/?#:\s]+)+):\d+(?:[/?#]|$)/i;
const BLOCKED_URL_PROTOCOLS = new Set(["javascript:", "data:", "vbscript:"]);

const formatUrl = (url, forComparison) => {
  if (typeof url !== "string") return "";

  const trimmedUrl = url.trim();
  if (!trimmedUrl) return "";

  const hasExplicitScheme =
    URL_SCHEME_RE.test(trimmedUrl) && !HOST_PORT_WITHOUT_SCHEME_RE.test(trimmedUrl);
  const candidate = hasExplicitScheme ? trimmedUrl : `https://${trimmedUrl}`;

  try {
    const parsed = new URL(candidate);

    if (BLOCKED_URL_PROTOCOLS.has(parsed.protocol)) {
      return "";
    }

    if (!["http:", "https:"].includes(parsed.protocol)) {
      return forComparison ? trimmedUrl.replace(/[\\/]+$/g, "") : trimmedUrl;
    }

    if (forComparison) {
      parsed.pathname = parsed.pathname.replace(/\/{2,}/g, "/");
      if (parsed.pathname !== "/") parsed.pathname = parsed.pathname.replace(/\/+$/g, "");
    }

    return parsed.toString();
  } catch (error) {
    return "";
  }
};

// 保存和打开时保留路径和片段；去重沿用旧版的路径比较规则。
export const getNavigationUrl = (url) => formatUrl(url, false);
export const normalizeUrl = (url) => formatUrl(url, true);
