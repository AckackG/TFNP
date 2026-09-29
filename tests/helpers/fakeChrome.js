// 最小化的 chrome.* 模拟：内存 storage（含 onChanged 事件）、alarms、runtime
export const createFakeChrome = (initial = {}) => {
  const store = structuredClone(initial);
  const changeListeners = [];
  const alarms = new Map();
  const listeners = { onInstalled: [], onStartup: [], onMessage: [], onAlarm: [] };
  const addable = (list) => ({ addListener: (fn) => list.push(fn) });

  const pick = (keys) => {
    if (keys == null) return structuredClone(store);
    const result = {};
    [].concat(keys).forEach((key) => {
      if (key in store) result[key] = structuredClone(store[key]);
    });
    return result;
  };

  const chrome = {
    storage: {
      local: {
        get: async (keys) => pick(keys),
        set: async (items) => {
          const changes = {};
          Object.entries(items).forEach(([key, value]) => {
            changes[key] = { oldValue: structuredClone(store[key]), newValue: structuredClone(value) };
            store[key] = structuredClone(value);
          });
          changeListeners.forEach((fn) => fn(structuredClone(changes), "local"));
        },
      },
      onChanged: addable(changeListeners),
    },
    alarms: {
      create: (name, info) => alarms.set(name, { name, ...info }),
      get: async (name) => alarms.get(name),
      clear: async (name) => alarms.delete(name),
      onAlarm: addable(listeners.onAlarm),
    },
    runtime: {
      onInstalled: addable(listeners.onInstalled),
      onStartup: addable(listeners.onStartup),
      onMessage: addable(listeners.onMessage),
      sendMessage: () => Promise.resolve(),
    },
  };

  return { chrome, store, alarms, listeners };
};
