import { performSync } from "./js/syncLogic.js";

const getInitialData = () => ({
  version: "1.0",
  config: {
    tabs: [
      { id: `tab-${Date.now()}`, name: "主页", order: 0, icons: [] },
    ],
  },
  statistics: { iconStats: {} },
  // 时间戳为 0：全新安装的空数据在首次同步时应拉取云端，而不是推送空数据覆盖云端
  update_timestamp: 0,
  stats_timestamp: 0
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    const data = await chrome.storage.local.get("smartNavData");
    if (!data.smartNavData) {
      await chrome.storage.local.set({ smartNavData: getInitialData() });
    }
  }
});

// Sync Scheduling Logic
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace !== "local" || !changes.sync_settings) return;

  const newSettings = changes.sync_settings.newValue;
  if (newSettings && newSettings.enabled) {
    const interval = Math.max(5, Number.parseInt(newSettings.interval, 10) || 30);
    chrome.alarms.create("webdav_sync", { periodInMinutes: interval });
    console.log("Sync alarm created.");
  } else {
    chrome.alarms.clear("webdav_sync");
    console.log("Sync alarm cleared.");
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "webdav_sync") {
    // performSync 已记录错误状态，这里捕获 Promise，避免 Service Worker 出现未处理拒绝。
    performSync(false).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "trigger_sync_now") {
    performSync(request.force !== false)
      .then((result) => {
        if (result?.skipped && result.reason === "in_progress") {
          sendResponse({ success: false, error: "已有同步任务正在进行，请稍后再试。" });
          return;
        }
        sendResponse({ success: true, message: result?.message });
      })
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // Keep channel open
  }
});

// Trigger Sync on Browser Startup
chrome.runtime.onStartup.addListener(async () => {
  const { sync_settings } = await chrome.storage.local.get("sync_settings");
  if (sync_settings && sync_settings.enabled) {
    console.log("Browser startup: Triggering sync...");
    performSync(false).catch(() => {});
  }
});
