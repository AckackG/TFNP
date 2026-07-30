import { repairAppData } from "./dataRepair.js";

/**
 * 将同步期间拉取的数据合并到“保存前重新读取”的最新本地数据中。
 *
 * 如果对应部分在同步期间已被本地操作更新，则保留本地版本，避免使用同步
 * 开始时的旧快照覆盖刚发生的添加、删除或点击统计。
 */
export const mergePulledData = ({
  latestData,
  pulledData,
  initialConfigTimestamp,
  initialStatsTimestamp,
  configPulled,
  statsPulled,
}) => {
  const latest = repairAppData(latestData).data;
  const pulled = repairAppData(pulledData).data;
  let configApplied = false;
  let statsApplied = false;

  if (configPulled && latest.update_timestamp === initialConfigTimestamp) {
    latest.version = pulled.version;
    latest.config = pulled.config;
    latest.update_timestamp = pulled.update_timestamp;
    configApplied = true;
  }

  if (statsPulled && latest.stats_timestamp === initialStatsTimestamp) {
    latest.statistics = pulled.statistics;
    latest.stats_timestamp = pulled.stats_timestamp;
    statsApplied = true;
  }

  return {
    data: repairAppData(latest).data,
    configApplied,
    statsApplied,
  };
};
