import { performSync, hasUnsyncedLocalChanges } from "./js/syncLogic.js";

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

const SYNC_ALARM = "webdav_sync";
const getSyncInterval = (settings) => Math.max(5, Number.parseInt(settings?.interval, 10) || 30);

// 按当前设置创建/清除定时同步。扩展更新、重新加载或浏览器重启后闹钟可能丢失，需要补建。
const ensureSyncAlarm = async () => {
  const { sync_settings } = await chrome.storage.local.get("sync_settings");
  if (!sync_settings || !sync_settings.enabled) {
    await chrome.alarms.clear(SYNC_ALARM);
    return;
  }
  const interval = getSyncInterval(sync_settings);
  const existing = await chrome.alarms.get(SYNC_ALARM);
  if (!existing || existing.periodInMinutes !== interval) {
    chrome.alarms.create(SYNC_ALARM, { periodInMinutes: interval });
    console.log("Sync alarm created.");
  }
};

// Service Worker 每次被唤醒时都检查一次，闹钟丢失时自动补建
ensureSyncAlarm().catch(() => {});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    const data = await chrome.storage.local.get("smartNavData");
    if (!data.smartNavData) {
      await chrome.storage.local.set({ smartNavData: getInitialData() });
    }
  }
  await ensureSyncAlarm();
});

// 配置修改后自动同步：由后台负责防抖，页面关闭或跳转也不会丢失这次同步
let autoSyncTimer = null;
const scheduleAutoSync = () => {
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(async () => {
    autoSyncTimer = null;
    try {
      // 同步自身写回本地时内容与基准一致，这里会跳过，避免循环触发
      if (await hasUnsyncedLocalChanges()) {
        await performSync(false);
      }
    } catch {
      // performSync 已记录错误状态
    }
  }, 2000);
};

chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace !== "local") return;

  if (changes.sync_settings) {
    const oldSettings = changes.sync_settings.oldValue;
    const newSettings = changes.sync_settings.newValue;
    // 同步状态字段（上次检查时间等）变化不影响闹钟
    if (
      Boolean(oldSettings?.enabled) !== Boolean(newSettings?.enabled) ||
      getSyncInterval(oldSettings) !== getSyncInterval(newSettings)
    ) {
      ensureSyncAlarm();
    }
    // 刚开启同步时立即同步一次
    if (!oldSettings?.enabled && newSettings?.enabled) {
      performSync(false).catch(() => {});
    }
  }

  if (changes.smartNavData) {
    scheduleAutoSync();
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
  await ensureSyncAlarm();
  const { sync_settings } = await chrome.storage.local.get("sync_settings");
  if (sync_settings && sync_settings.enabled) {
    console.log("Browser startup: Triggering sync...");
    performSync(false).catch(() => {});
  }
});
