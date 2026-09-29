import { repairAppData } from "./dataRepair.js";

/**
 * 将同步期间拉取的配置合并到“保存前重新读取”的最新本地数据中。
 *
 * 如果配置在同步期间已被本地操作更新，则保留本地版本，避免使用同步
 * 开始时的旧快照覆盖刚发生的添加或删除。点击统计不参与同步。
 */
export const mergePulledData = ({ latestData, pulledData, initialConfigTimestamp }) => {
  const latest = repairAppData(latestData).data;
  const pulled = repairAppData(pulledData).data;
  let configApplied = false;

  if (latest.update_timestamp === initialConfigTimestamp) {
    latest.version = pulled.version;
    latest.config = pulled.config;
    latest.update_timestamp = pulled.update_timestamp;
    configApplied = true;
  }

  return {
    data: repairAppData(latest).data,
    configApplied,
  };
};
