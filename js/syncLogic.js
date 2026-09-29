import { WebDAVClient } from "./WebDAVClient.js";
import { repairAppData } from "./dataRepair.js";
import { configsEqual, mergeConfigs } from "./syncMerge.js";

let isSyncing = false;
let rerunRequested = false;

// 定义云端文件名常量
const FILES = {
  CONFIG: "smartNavData.json.gz", // 保持原名以兼容 Config
  META: "meta.json",
  // 点击统计已改为仅本地保存，云端旧的 statsData.json.gz 不再读写
};

/*
 * 同步模型（不依赖各设备时钟）：
 * - 云端 meta.json 的 update_timestamp 作为“版本号”，每次推送都会变化。
 * - 本地 sync_base 记录上次同步成功时的云端版本号与云端配置（合并基准）。
 * - 本地是否有改动：当前配置与 base.config 做内容比较。
 * - 云端是否有改动：meta 版本号与 base.remoteRev 是否不同。
 * - 双方都有改动时，以 base 为基准做三方合并，结果同时写回本地与云端。
 * - 从未同步过（无 base）时，与云端做并集合并，不会删除任何一端的数据。
 */

// 统计配置里的图标总数，用于判断配置是否为"空"
export function countConfigIcons(config) {
  if (!config || !Array.isArray(config.tabs)) return 0;
  return config.tabs.reduce(
    (sum, tab) => sum + (Array.isArray(tab.icons) ? tab.icons.length : 0),
    0
  );
}

// 更换服务器或账号后，旧的合并基准不再适用
const getServerKey = (settings) => `${settings.server_url}|${settings.username}`;

const cloneJson = (value) => JSON.parse(JSON.stringify(value));

export async function performSync(force = false) {
  if (isSyncing) {
    // 自动触发撞上正在进行的同步时，结束后再补跑一次，避免漏掉刚发生的修改
    if (!force) rerunRequested = true;
    console.log("Sync in progress, skipping.");
    return { skipped: true, reason: "in_progress" };
  }

  isSyncing = true;
  try {
    return await runSync(force);
  } catch (error) {
    console.error("Sync Error:", error);
    // 获取最新的 settings 以避免覆盖
    const { sync_settings } = await chrome.storage.local.get(["sync_settings"]);
    if (sync_settings) {
      const errorMsg = error.message || "未知网络错误";
      await updateSyncStatus(sync_settings, { status: `error: ${errorMsg}` });
    }
    // 向前端抛出异常以便 Modal 显示
    throw error;
  } finally {
    isSyncing = false;
    if (rerunRequested) {
      rerunRequested = false;
      setTimeout(() => performSync(false).catch(() => {}), 1000);
    }
  }
}

async function runSync(force) {
  const {
    sync_settings,
    smartNavData: storedLocalData,
    sync_base: storedBase,
  } = await chrome.storage.local.get(["sync_settings", "smartNavData", "sync_base"]);

  if (!force && (!sync_settings || !sync_settings.enabled)) {
    return { skipped: true, reason: "disabled" };
  }

  if (
    !sync_settings ||
    !sync_settings.server_url ||
    !sync_settings.username ||
    !sync_settings.password
  ) {
    throw new Error("配置缺失：请检查服务器地址、用户名和密码。");
  }

  const localRepair = repairAppData(storedLocalData);
  const localData = localRepair.data;
  if (localRepair.changed) {
    // 后台可能先于新标签页启动，因此同步入口也要阻止坏结构被上传。
    await chrome.storage.local.set({ smartNavData: localData });
  }
  const localConfig = localData.config;

  const serverKey = getServerKey(sync_settings);
  const base =
    storedBase && storedBase.serverKey === serverKey && storedBase.config ? storedBase : null;

  const client = new WebDAVClient(
    sync_settings.server_url,
    sync_settings.username,
    sync_settings.password
  );

  await updateSyncStatus(sync_settings, { checkTime: Date.now() });

  // 1. 读取云端版本号（空闲时每次检查只有这一个请求）
  const meta = (await client.getFile(FILES.META)) || {};
  const remoteRev = Number(meta.update_timestamp) || 0;

  // 从未同步过时，只有本地确实有网站才算“有改动”（全新设备的默认空标签页不参与合并）
  const localDirty = base
    ? !configsEqual(localConfig, base.config)
    : countConfigIcons(localConfig) > 0;
  const remoteChanged = !base || remoteRev !== base.remoteRev;

  if (!localDirty && !remoteChanged) {
    return finishSync(sync_settings, force, "数据已是最新");
  }

  // 2. 云端有变化时才下载配置
  let remoteConfig = null;
  const messages = [];
  if (remoteChanged && remoteRev > 0) {
    const remoteFile = await client.getFile(FILES.CONFIG);
    if (remoteFile && remoteFile.config) {
      remoteConfig = repairAppData(cloneJson(remoteFile)).data.config;
    }
    // 安全兜底：云端为空但本地有数据时视为云端数据损坏，下面会用本地数据修复云端
    if (remoteConfig && countConfigIcons(remoteConfig) === 0 && countConfigIcons(localConfig) > 0) {
      console.warn("云端配置为空但本地有数据，忽略云端配置。");
      remoteConfig = null;
    }
  }

  // 3. 计算同步后云端应有的配置
  // 云端没有可用配置（首次使用、文件缺失或为空）时，以本地为准并修复云端
  let targetConfig = localConfig;
  if (remoteConfig) {
    targetConfig = localDirty
      ? mergeConfigs(base ? base.config : null, localConfig, remoteConfig)
      : remoteConfig;
  }

  // 安全兜底：绝不向云端推送空配置
  const needPush = !remoteConfig || !configsEqual(targetConfig, remoteConfig);
  if (needPush && countConfigIcons(targetConfig) === 0) {
    return finishSync(sync_settings, force, "本地没有可上传的数据");
  }

  // 4. 推送
  let newRev = remoteRev;
  if (needPush) {
    newRev = Math.max(Date.now(), remoteRev + 1);
    await client.putFile(FILES.CONFIG, {
      version: localData.version,
      config: targetConfig,
      statistics: { iconStats: {} }, // 占位符，兼容旧版文件结构
      update_timestamp: newRev,
    });
    await client.putFileJson(FILES.META, { ...meta, update_timestamp: newRev });
  }

  // 5. 写回本地；同步期间页面若有新修改，叠加在同步结果之上
  const localChanged = !configsEqual(targetConfig, localConfig);
  if (localChanged) {
    const { smartNavData: latestStored } = await chrome.storage.local.get("smartNavData");
    const latestData = repairAppData(latestStored).data;
    const finalConfig = configsEqual(latestData.config, localConfig)
      ? targetConfig
      : mergeConfigs(localConfig, latestData.config, targetConfig);

    if (!configsEqual(finalConfig, latestData.config)) {
      latestData.config = finalConfig;
      latestData.update_timestamp = newRev;
      await chrome.storage.local.set({ smartNavData: repairAppData(latestData).data });
    }
  }

  // 6. 记录新的合并基准（= 当前云端内容）
  await chrome.storage.local.set({
    sync_base: { serverKey, remoteRev: newRev, config: targetConfig },
  });

  if (needPush && localChanged) messages.push("已合并本地与云端的修改");
  else if (needPush) messages.push("本地修改已上传");
  else if (localChanged) messages.push("已从云端更新");
  else messages.push("数据已是最新");

  return finishSync(sync_settings, force, messages.join("，"));
}

async function finishSync(settings, force, message) {
  // 即使没有数据传输，也算作一次成功的“检查”
  await updateSyncStatus(settings, { syncTime: Date.now(), status: "success" });
  return { skipped: false, message };
}

// 辅助函数：更新状态，支持部分更新
async function updateSyncStatus(currentSettings, { checkTime, syncTime, status } = {}) {
  // 重新读取一次以防止并发覆盖
  const { sync_settings: latestSettings } = await chrome.storage.local.get("sync_settings");
  const baseSettings = latestSettings || currentSettings;

  const newSettings = { ...baseSettings };

  if (checkTime) newSettings.last_check_time = checkTime;
  if (syncTime) newSettings.last_sync_success_time = syncTime;
  if (status) newSettings.last_sync_status = status;

  await chrome.storage.local.set({ sync_settings: newSettings });
}

// 后台用于判断“本地配置是否相对上次同步有改动”，避免同步自身的写入再次触发同步
export async function hasUnsyncedLocalChanges() {
  const { smartNavData, sync_base, sync_settings } = await chrome.storage.local.get([
    "smartNavData",
    "sync_base",
    "sync_settings",
  ]);
  if (!sync_settings || !sync_settings.enabled) return false;
  if (!sync_base || sync_base.serverKey !== getServerKey(sync_settings)) return true;
  return !configsEqual(repairAppData(smartNavData).data.config, sync_base.config);
}
