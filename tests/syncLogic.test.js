import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { performSync, hasUnsyncedLocalChanges } from "../js/syncLogic.js";
import { configsEqual } from "../js/syncMerge.js";
import { createFakeChrome } from "./helpers/fakeChrome.js";
import { createFakeWebDAV } from "./helpers/fakeWebDAV.js";
import { icon, tab, config, appData, outline } from "./helpers/fixtures.js";

const CONFIG_PATH = "TFNewPage/smartNavData.json.gz";
const META_PATH = "TFNewPage/meta.json";

let server;
beforeEach(() => {
  server = createFakeWebDAV();
});

const makeDevice = (data, settings = {}, srv = () => server) => {
  const fake = createFakeChrome({
    smartNavData: data,
    sync_settings: {
      enabled: true,
      server_url: srv().baseUrl,
      username: srv().user,
      password: srv().pass,
      interval: 30,
      ...settings,
    },
  });
  const use = () => {
    globalThis.chrome = fake.chrome;
    globalThis.fetch = srv().fetch;
  };
  return {
    ...fake,
    use,
    sync: async (force = true) => {
      use();
      return performSync(force);
    },
    hasChanges: async () => {
      use();
      return hasUnsyncedLocalChanges();
    },
    config: () => fake.store.smartNavData.config,
    // 模拟页面 saveData：修改配置并更新时间戳
    edit: (fn) => {
      fn(fake.store.smartNavData.config);
      fake.store.smartNavData.update_timestamp = Date.now();
    },
  };
};

const sample = () =>
  config([tab("t1", [icon("a"), icon("b"), icon("c")]), tab("t2", [icon("d")])]);
const emptyConfig = () => config([tab("home", [])]);
const cloudConfig = async () => (await server.readJson(CONFIG_PATH))?.config;
const findIcon = (cfg, id) => cfg.tabs.flatMap((t) => t.icons).find((i) => i.id === id);

test("首次同步到空云端：自动建目录并上传配置与 meta", async () => {
  const A = makeDevice(appData(sample()));
  const result = await A.sync();

  assert.match(result.message, /已上传/);
  assert.ok(server.dirs.has("TFNewPage"));
  const file = await server.readJson(CONFIG_PATH);
  assert.ok(configsEqual(file.config, sample()));
  assert.deepEqual(file.statistics, { iconStats: {} }); // 兼容旧版结构的占位
  const meta = await server.readJson(META_PATH);
  assert.equal(meta.update_timestamp, file.update_timestamp);
  assert.equal(A.store.sync_base.remoteRev, meta.update_timestamp);
  assert.equal(A.store.sync_settings.last_sync_status, "success");
});

test("云端文件是 gzip 压缩的", async () => {
  await makeDevice(appData(sample())).sync();
  const bytes = server.files.get(CONFIG_PATH);
  assert.deepEqual([bytes[0], bytes[1]], [0x1f, 0x8b]);
});

test("没有任何改动时，一次检查只发 1 个请求", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  server.log.length = 0;
  const result = await A.sync();
  assert.equal(result.message, "数据已是最新");
  assert.deepEqual(server.log, [`GET ${META_PATH}`]);
});

test("全新设备（本地为空）：拉取云端，不上传", async () => {
  await makeDevice(appData(sample())).sync();
  const B = makeDevice(appData(emptyConfig(), { update_timestamp: 0 }));
  server.log.length = 0;
  const result = await B.sync();

  assert.match(result.message, /已从云端更新/);
  assert.ok(configsEqual(B.config(), sample())); // 默认的空“主页”不会混进来
  assert.ok(!server.log.some((line) => line.startsWith("PUT")));
});

test("全新设备在首次同步前加了一个网站：与云端合并，不会覆盖云端", async () => {
  await makeDevice(appData(sample())).sync();
  const B = makeDevice(appData(config([tab("home", [icon("new", { url: "https://new.com/" })])])));
  const result = await B.sync();

  assert.match(result.message, /已合并/);
  const cloud = await cloudConfig();
  assert.deepEqual(outline(cloud), { t1: ["a", "b", "c"], t2: ["d"], home: ["new"] });
  assert.ok(configsEqual(B.config(), cloud));
});

test("两台设备同时修改不同内容：同步后两边都保留，最终一致", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  const B = makeDevice(appData(emptyConfig(), { update_timestamp: 0 }));
  await B.sync();

  A.edit((cfg) => cfg.tabs[0].icons.push(icon("x", { order: 3 })));
  B.edit((cfg) => {
    cfg.tabs[1].name = "改名";
  });

  await A.sync();
  const resultB = await B.sync();
  assert.match(resultB.message, /已合并/);
  await A.sync();

  assert.ok(configsEqual(A.config(), B.config()));
  assert.ok(findIcon(A.config(), "x"));
  assert.equal(A.config().tabs[1].name, "改名");
});

test("删除操作能同步到另一台设备", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  const B = makeDevice(appData(emptyConfig(), { update_timestamp: 0 }));
  await B.sync();

  A.edit((cfg) => {
    cfg.tabs[0].icons = cfg.tabs[0].icons.filter((i) => i.id !== "b");
  });
  await A.sync();
  await B.sync();
  assert.ok(!findIcon(B.config(), "b"));
});

test("设备时钟偏慢也不会丢失修改", async (t) => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  const B = makeDevice(appData(emptyConfig(), { update_timestamp: 0 }));
  await B.sync();

  // B 的时钟比云端版本号慢一天
  const realNow = Date.now;
  const skewed = realNow() - 24 * 3600 * 1000;
  t.mock.method(Date, "now", () => skewed);
  B.edit((cfg) => cfg.tabs[0].icons.push(icon("from-slow-clock", { order: 3 })));
  const result = await B.sync();
  t.mock.restoreAll();

  assert.match(result.message, /已上传/);
  assert.ok(findIcon(await cloudConfig(), "from-slow-clock"));
  await A.sync();
  assert.ok(findIcon(A.config(), "from-slow-clock"));
});

test("本地修改的是颜色含义，也会同步到另一台设备", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  const B = makeDevice(appData(emptyConfig(), { update_timestamp: 0 }));
  await B.sync();

  A.edit((cfg) => {
    cfg.colorLabels = { "#F1C40F": "宝藏" };
  });
  await A.sync();
  await B.sync();
  assert.deepEqual(B.config().colorLabels, { "#F1C40F": "宝藏" });
});

test("云端配置为空而本地有数据：不拉取空数据，改为用本地修复云端", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  // 模拟某个旧版设备误推了空配置
  server.writeJson(CONFIG_PATH, { version: "1.0", config: emptyConfig(), update_timestamp: 9e12 });
  server.writeJson(META_PATH, { update_timestamp: 9e12 });

  await A.sync();
  assert.ok(configsEqual(A.config(), sample()));
  assert.ok(configsEqual(await cloudConfig(), sample()));
});

test("永远不向云端推送空配置", async () => {
  const A = makeDevice(appData(emptyConfig(), { update_timestamp: Date.now() }));
  const result = await A.sync();
  assert.equal(result.message, "本地没有可上传的数据");
  assert.ok(!server.files.has(CONFIG_PATH));
});

test("同步过程中页面产生的新修改不会被同步结果覆盖，并会在下次同步上传", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  const B = makeDevice(appData(emptyConfig(), { update_timestamp: 0 }));
  await B.sync();

  A.edit((cfg) => cfg.tabs[0].icons.push(icon("from-A", { order: 3 })));
  await A.sync();

  B.edit((cfg) => cfg.tabs[1].icons.push(icon("from-B", { order: 1 })));
  // B 同步上传时，页面上又新增了一个网站
  server.hooks.beforeRequest = async (method, path) => {
    if (method === "PUT" && path === CONFIG_PATH) {
      server.hooks.beforeRequest = null;
      B.edit((cfg) => cfg.tabs[0].icons.push(icon("during-sync", { order: 9 })));
    }
  };
  B.use();
  await performSync(true);

  for (const id of ["from-A", "from-B", "during-sync"]) {
    assert.ok(findIcon(B.config(), id), `本地应包含 ${id}`);
  }
  assert.equal(await B.hasChanges(), true);
  await B.sync();
  assert.ok(findIcon(await cloudConfig(), "during-sync"));
  assert.equal(await B.hasChanges(), false);
});

test("兼容旧版：保留 meta 里的旧字段；旧版设备推送的配置能被正常拉取合并", async () => {
  const A = makeDevice(appData(sample()));
  server.writeJson(META_PATH, { update_timestamp: 5, stats_updatetime: 123 });
  server.writeJson(CONFIG_PATH, {
    version: "1.0",
    config: config([tab("t1", [icon("a"), icon("old-device")])]),
    statistics: { iconStats: {} },
    update_timestamp: 5,
  });

  await A.sync();
  const meta = await server.readJson(META_PATH);
  assert.equal(meta.stats_updatetime, 123);
  assert.ok(findIcon(A.config(), "old-device"));
  assert.ok(findIcon(A.config(), "b"));

  // 之后旧版设备又用“时间戳更新”的方式整体推送了一次
  const oldPush = config([tab("t1", [icon("a"), icon("old-device"), icon("b"), icon("c")]), tab("t2", [icon("d"), icon("old-2")])]);
  const rev = meta.update_timestamp + 1000;
  server.writeJson(CONFIG_PATH, { version: "1.0", config: oldPush, update_timestamp: rev });
  server.writeJson(META_PATH, { ...meta, update_timestamp: rev });
  await A.sync();
  assert.ok(findIcon(A.config(), "old-2"));
});

test("更换服务器后重新做首次同步（并集），不会误删数据", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();

  const server2 = createFakeWebDAV({ baseUrl: "https://other.example.com/dav/" });
  A.store.sync_settings.server_url = server2.baseUrl;
  globalThis.chrome = A.chrome;
  globalThis.fetch = server2.fetch;
  await performSync(true);
  assert.ok(configsEqual((await server2.readJson(CONFIG_PATH)).config, sample()));
  assert.equal(A.store.sync_base.serverKey, `${server2.baseUrl}|u`);
});

test("密码错误：给出认证失败提示并记录状态", async () => {
  const A = makeDevice(appData(sample()), { password: "wrong" });
  await assert.rejects(A.sync(), /认证失败/);
  assert.match(A.store.sync_settings.last_sync_status, /^error: WebDAV 认证失败/);
});

test("网络不通：给出无法连接提示", async () => {
  const A = makeDevice(appData(sample()));
  A.use();
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(performSync(true), /无法连接/);
});

test("未启用同步时，自动触发直接跳过且不发请求", async () => {
  const A = makeDevice(appData(sample()), { enabled: false });
  const result = await A.sync(false);
  assert.deepEqual(result, { skipped: true, reason: "disabled" });
  assert.equal(server.log.length, 0);
});

test("同一时间只运行一个同步；自动触发撞上时会在结束后补跑", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const A = makeDevice(appData(sample()));
  A.use();
  const first = performSync(true);
  const second = await performSync(false);
  assert.deepEqual(second, { skipped: true, reason: "in_progress" });
  await first;

  server.log.length = 0;
  t.mock.timers.tick(1000);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(server.log, [`GET ${META_PATH}`]); // 补跑的那次检查
  t.mock.timers.reset();
});

test("hasUnsyncedLocalChanges：同步后为 false，修改后为 true，未启用时为 false", async () => {
  const A = makeDevice(appData(sample()));
  assert.equal(await A.hasChanges(), true); // 从未同步
  await A.sync();
  assert.equal(await A.hasChanges(), false);
  A.edit((cfg) => {
    cfg.tabs[0].name = "x";
  });
  assert.equal(await A.hasChanges(), true);
  A.store.sync_settings.enabled = false;
  assert.equal(await A.hasChanges(), false);
});

test("云端版本变了但配置文件缺失、本地无改动：保留本地并修复云端", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  server.files.delete(CONFIG_PATH);
  server.writeJson(META_PATH, { update_timestamp: 9e12 });
  await A.sync();
  assert.ok(configsEqual(A.config(), sample()));
  assert.ok(configsEqual(await cloudConfig(), sample()));
});

test("云端配置文件缺失、本地有改动：用本地修复云端", async () => {
  const A = makeDevice(appData(sample()));
  await A.sync();
  server.files.delete(CONFIG_PATH);
  server.writeJson(META_PATH, { update_timestamp: 9e12 });
  A.edit((cfg) => cfg.tabs[0].icons.push(icon("fix", { order: 3 })));
  await A.sync();
  assert.ok(findIcon(await cloudConfig(), "fix"));
});
