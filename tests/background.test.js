import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeChrome } from "./helpers/fakeChrome.js";
import { createFakeWebDAV } from "./helpers/fakeWebDAV.js";
import { icon, tab, config, appData } from "./helpers/fixtures.js";

const server = createFakeWebDAV();
const settings = {
  enabled: true,
  server_url: server.baseUrl,
  username: server.user,
  password: server.pass,
  interval: 30,
};
const fake = createFakeChrome({
  smartNavData: appData(config([tab("t1", [icon("a")])])),
  sync_settings: settings,
});
let createCount = 0;
const realCreate = fake.chrome.alarms.create;
fake.chrome.alarms.create = (...args) => {
  createCount++;
  return realCreate(...args);
};
globalThis.chrome = fake.chrome;
globalThis.fetch = server.fetch;

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

await import("../background.js");
await flush();

test("Service Worker 启动时按设置补建定时同步", () => {
  assert.equal(fake.alarms.get("webdav_sync")?.periodInMinutes, 30);
});

test("扩展重新加载/更新后闹钟丢失会被补建", async () => {
  fake.alarms.clear();
  for (const fn of fake.listeners.onInstalled) await fn({ reason: "update" });
  assert.equal(fake.alarms.get("webdav_sync")?.periodInMinutes, 30);
});

test("浏览器启动时补建闹钟", async () => {
  fake.alarms.clear();
  for (const fn of fake.listeners.onStartup) await fn();
  await flush();
  assert.ok(fake.alarms.get("webdav_sync"));
});

test("同步状态字段更新不会重建闹钟", async () => {
  const before = createCount;
  await fake.chrome.storage.local.set({
    sync_settings: { ...fake.store.sync_settings, last_check_time: Date.now(), last_sync_status: "success" },
  });
  await flush();
  assert.equal(createCount, before);
});

test("修改同步间隔会更新闹钟，关闭同步会清除闹钟", async () => {
  await fake.chrome.storage.local.set({ sync_settings: { ...fake.store.sync_settings, interval: 10 } });
  await flush();
  assert.equal(fake.alarms.get("webdav_sync")?.periodInMinutes, 10);

  await fake.chrome.storage.local.set({ sync_settings: { ...fake.store.sync_settings, enabled: false } });
  await flush();
  assert.equal(fake.alarms.has("webdav_sync"), false);
});

test("开启同步时立即同步一次", async () => {
  server.log.length = 0;
  await fake.chrome.storage.local.set({ sync_settings: { ...fake.store.sync_settings, enabled: true } });
  await flush();
  assert.ok(server.log.includes("GET TFNewPage/meta.json"));
  assert.ok(server.files.has("TFNewPage/smartNavData.json.gz"));
});

test("页面修改配置后由后台防抖触发同步；同步自身的写回不会再次触发", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const data = structuredClone(fake.store.smartNavData);
  data.config.tabs[0].icons.push(icon("added", { order: 1 }));
  await fake.chrome.storage.local.set({ smartNavData: data });
  // 连续多次修改只触发一次
  await fake.chrome.storage.local.set({ smartNavData: data });

  server.log.length = 0;
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(server.log.length, 0);

  t.mock.timers.tick(1);
  await flush();
  const cloud = await server.readJson("TFNewPage/smartNavData.json.gz");
  assert.ok(cloud.config.tabs[0].icons.some((i) => i.id === "added"));

  // 只改点击统计之类不影响配置的写入：到点后不发任何请求
  server.log.length = 0;
  await fake.chrome.storage.local.set({ smartNavData: structuredClone(fake.store.smartNavData) });
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(server.log.length, 0);
  t.mock.timers.reset();
});

test("定时闹钟触发同步", async () => {
  server.log.length = 0;
  for (const fn of fake.listeners.onAlarm) fn({ name: "webdav_sync" });
  await flush();
  assert.deepEqual(server.log, ["GET TFNewPage/meta.json"]);
});

test("手动“立即同步”消息返回结果", async () => {
  const response = await new Promise((resolve) => {
    for (const fn of fake.listeners.onMessage) fn({ action: "trigger_sync_now" }, {}, resolve);
  });
  assert.equal(response.success, true);
  assert.equal(response.message, "数据已是最新");
});
