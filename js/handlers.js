import * as DOM from "./dom.js";
import {
  state,
  saveData,
  saveSearchEnginePreference,
  getColorLabel,
  setColorLabels,
  incrementClickCount,
  removeClickStats,
  replaceClickStats,
  clickStatsToLegacy,
} from "./state.js";
import { render } from "./ui.js";
import { getNavigationUrl, normalizeUrl } from "./url.js";
import { abortFaviconFetch, fetchFavicon, setFaviconImageSource } from "./utils.js";
import {
  SEARCH_ENGINES,
  DEFAULT_FAVICON,
  BORDER_COLORS,
  DEFAULT_COLOR_LABELS,
  COLOR_LABEL_MAX_LENGTH,
} from "./constants.js";
import { repairAppData } from "./dataRepair.js";

const normalizeImportedDataUrls = (data) => {
  data.config?.tabs?.forEach((tab) => {
    tab.icons?.forEach((icon) => {
      const normalizedUrl = getNavigationUrl(icon.url);
      if (!normalizedUrl) {
        throw new Error(`备份中包含无效或不安全的网址：${icon.name || "未命名网站"}`);
      }
      icon.url = normalizedUrl;
    });
  });
  return data;
};

// --- UI Initialization ---
export const initializeModalUIs = () => {
  const container = DOM.borderColorSelector;
  if (container.children.length === 0) {
    BORDER_COLORS.forEach((color) => {
      const choice = document.createElement("div");
      choice.className = "color-choice";

      const option = document.createElement("div");
      option.className = "color-option";
      option.dataset.color = color;
      if (color !== "transparent") {
        option.style.backgroundColor = color;
      }

      const label = document.createElement("span");
      label.className = "color-label";

      choice.appendChild(option);
      choice.appendChild(label);
      container.appendChild(choice);
    });
    refreshColorSelectorLabels();

    container.addEventListener("click", (e) => {
      const target = e.target.closest(".color-choice")?.querySelector(".color-option");
      if (target) {
        container.querySelector(".selected")?.classList.remove("selected");
        target.classList.add("selected");
        const selectedColor = target.dataset.color;
        if (selectedColor !== "transparent") {
          DOM.faviconPreview.style.border = `3px solid ${selectedColor}`;
          DOM.faviconPreview.style.borderRadius = "8px";
          DOM.faviconPreview.style.padding = "2px";
          DOM.faviconPreview.style.backgroundColor = "rgba(255, 255, 255, 0.1)";
        } else {
          DOM.faviconPreview.style.border = "none";
          DOM.faviconPreview.style.borderRadius = "";
          DOM.faviconPreview.style.padding = "";
          DOM.faviconPreview.style.backgroundColor = "";
        }
      }
    });
  }
};

// 选色器每个圆点下方显示该颜色的含义
export const refreshColorSelectorLabels = () => {
  DOM.borderColorSelector.querySelectorAll(".color-choice").forEach((choice) => {
    const color = choice.querySelector(".color-option").dataset.color;
    const label = color === "transparent" ? "无" : getColorLabel(color);
    const labelEl = choice.querySelector(".color-label");
    labelEl.textContent = label || "\u00a0";
    choice.title = label;
  });
};

// --- Color Labels Settings ---
const renderColorLabelRows = (getLabel) => {
  DOM.colorLabelsList.innerHTML = "";
  BORDER_COLORS.filter((color) => color !== "transparent").forEach((color) => {
    const row = document.createElement("div");
    row.className = "d-flex align-items-center gap-3 mb-2";

    const dot = document.createElement("div");
    dot.className = "color-option flex-shrink-0";
    dot.style.backgroundColor = color;
    dot.style.cursor = "default";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "form-control";
    input.maxLength = COLOR_LABEL_MAX_LENGTH;
    input.dataset.color = color;
    input.placeholder = "留空表示无含义";
    input.value = getLabel(color);

    row.appendChild(dot);
    row.appendChild(input);
    DOM.colorLabelsList.appendChild(row);
  });
};

export const showColorLabelsModal = () => {
  renderColorLabelRows(getColorLabel);
  DOM.colorLabelsModal.show();
};

export const resetColorLabelsToDefault = () => {
  renderColorLabelRows((color) => DEFAULT_COLOR_LABELS[color] || "");
};

export const saveColorLabels = async () => {
  const labels = {};
  DOM.colorLabelsList.querySelectorAll("input[data-color]").forEach((input) => {
    labels[input.dataset.color] = input.value;
  });
  await setColorLabels(labels);
  render();
  refreshColorSelectorLabels();
  DOM.colorLabelsModal.hide();
};

// --- Search Logic ---
export const performSearch = () => {
  const query = DOM.searchInput.value.trim();
  if (query) {
    const engineUrl = SEARCH_ENGINES[state.currentSearchEngine] || SEARCH_ENGINES.google;
    const searchUrl = engineUrl + encodeURIComponent(query);
    window.open(searchUrl, "_blank", "noopener");
  }
};

export const updateSearchEngineUI = (engine) => {
  DOM.googleSearchBtn.classList.toggle("active", engine === "google");
  DOM.bingSearchBtn.classList.toggle("active", engine === "bing");
  DOM.sogouSearchBtn.classList.toggle("active", engine === "sogou");
};

export const selectSearchEngine = (engine) => {
  state.currentSearchEngine = engine;
  updateSearchEngineUI(engine);
  saveSearchEnginePreference();
};

// --- Icon CRUD ---
const populateIconTabs = (sourceTabId) => {
  const options = state.appData.config.tabs.map((tab) => new Option(tab.name, tab.id));
  DOM.iconTabSelect.replaceChildren(...options);
  DOM.iconTabSelect.value = sourceTabId;
};

export const showAddIconModal = () => {
  DOM.iconForm.reset();
  DOM.iconIdInput.value = "";
  DOM.iconModalLabel.textContent = "添加新网站";
  DOM.deleteIconBtn.classList.add("d-none");
  DOM.iconTabField.classList.add("d-none");
  DOM.iconForm.dataset.sourceTabId = state.activeTabId;
  DOM.urlInput.setCustomValidity("");
  DOM.faviconPreview.classList.add("d-none");
  DOM.faviconSpinner.classList.add("d-none");
  DOM.faviconPreview.dataset.faviconCache = DEFAULT_FAVICON;

  refreshColorSelectorLabels();
  DOM.borderColorSelector.querySelector(".selected")?.classList.remove("selected");
  DOM.borderColorSelector.querySelector('[data-color="transparent"]').classList.add("selected");
  DOM.faviconPreview.style.border = "none";
  DOM.faviconPreview.style.borderRadius = "";
  DOM.faviconPreview.style.padding = "";
  DOM.faviconPreview.style.backgroundColor = "";

  DOM.iconModal.show();
};

export const showEditIconModal = (iconId, tabId) => {
  const tab = state.appData.config.tabs.find((t) => t.id === tabId);
  if (!tab) return;

  const icon = tab.icons.find((i) => i.id === iconId);
  if (icon) {
    DOM.iconForm.reset();
    DOM.iconModalLabel.textContent = "编辑网站";
    DOM.iconIdInput.value = icon.id;
    DOM.urlInput.value = icon.url;
    DOM.nameInput.value = icon.name;
    DOM.descriptionInput.value = icon.description;
    setFaviconImageSource(DOM.faviconPreview, icon.faviconCache);
    DOM.faviconPreview.dataset.faviconCache = icon.faviconCache || DEFAULT_FAVICON;
    DOM.faviconPreview.classList.remove("d-none");
    DOM.faviconSpinner.classList.add("d-none");
    DOM.deleteIconBtn.classList.remove("d-none");
    DOM.iconForm.dataset.sourceTabId = tabId;
    DOM.urlInput.setCustomValidity("");
    populateIconTabs(tabId);
    DOM.iconTabField.classList.toggle("d-none", state.appData.config.tabs.length === 1);

    const color = icon.borderColor || "transparent";
    refreshColorSelectorLabels();
    DOM.borderColorSelector.querySelector(".selected")?.classList.remove("selected");
    const colorOption =
      Array.from(DOM.borderColorSelector.querySelectorAll(".color-option")).find(
        (option) => option.dataset.color === color
      ) || DOM.borderColorSelector.querySelector('[data-color="transparent"]');
    colorOption?.classList.add("selected");
    const selectedColor = colorOption?.dataset.color || "transparent";
    if (selectedColor !== "transparent") {
      DOM.faviconPreview.style.border = `3px solid ${selectedColor}`;
      DOM.faviconPreview.style.borderRadius = "8px";
      DOM.faviconPreview.style.padding = "2px";
      DOM.faviconPreview.style.backgroundColor = "rgba(255, 255, 255, 0.1)";
    } else {
      DOM.faviconPreview.style.border = "none";
      DOM.faviconPreview.style.borderRadius = "";
      DOM.faviconPreview.style.padding = "";
      DOM.faviconPreview.style.backgroundColor = "";
    }

    DOM.iconModal.show();
  }
};

export const handleIconFormSubmit = async (e) => {
  e.preventDefault();
  abortFaviconFetch();
  const id = DOM.iconIdInput.value;
  const url = getNavigationUrl(DOM.urlInput.value);
  if (!url) {
    DOM.urlInput.setCustomValidity("请输入有效且安全的网址。");
    DOM.urlInput.reportValidity();
    return;
  }
  DOM.urlInput.setCustomValidity("");
  const name = DOM.nameInput.value;
  const description = DOM.descriptionInput.value;
  const tabs = state.appData.config.tabs;
  const tab = tabs.find((t) => t.id === DOM.iconForm.dataset.sourceTabId);
  const icon = id ? tab?.icons.find((i) => i.id === id) : null;
  if (!tab || (id && !icon)) {
    // 数据已被其他页面或同步修改（如该网站已被删除）
    alert("该网站已在其他页面或设备上被删除或移动，请重新打开后再编辑。");
    DOM.iconModal.hide();
    return;
  }

  const targetTab = icon ? tabs.find((t) => t.id === DOM.iconTabSelect.value) : tab;
  if (!targetTab) {
    alert("目标标签页已被删除，请重新选择后保存。");
    populateIconTabs(tab.id);
    return;
  }

  const faviconCache = DOM.faviconPreview.classList.contains("d-none")
    ? DEFAULT_FAVICON
    : DOM.faviconPreview.dataset.faviconCache || DEFAULT_FAVICON;

  const selectedColorEl = DOM.borderColorSelector.querySelector(".selected");
  const borderColor = selectedColorEl ? selectedColorEl.dataset.color : "transparent";

  if (icon) {
    icon.url = url;
    icon.name = name;
    icon.description = description;
    icon.faviconCache = faviconCache;
    icon.borderColor = borderColor;
    if (targetTab !== tab) {
      tab.icons = tab.icons.filter((item) => item.id !== id);
      tab.icons.forEach((item, index) => {
        item.order = index;
      });
      icon.order = (targetTab.icons.at(-1)?.order ?? -1) + 1;
      targetTab.icons.push(icon);
    }
  } else {
    tab.icons.push({
      id: `icon-${Date.now()}`,
      url,
      name,
      description,
      faviconCache,
      borderColor,
      order: tab.icons.length,
    });
  }

  // 标识为 'config' 变更
  await saveData("config");
  render();
  DOM.iconModal.hide();
};

export const handleDeleteIcon = async () => {
  const id = DOM.iconIdInput.value;
  if (confirm("此操作不可恢复，是否确认删除？")) {
    const tab = state.appData.config.tabs.find((t) => t.id === state.activeTabId);
    if (tab) tab.icons = tab.icons.filter((i) => i.id !== id);

    await saveData("config");
    await removeClickStats([id]);
    render();
    DOM.iconModal.hide();
  }
};

// --- Tab Management ---
let tabManagementSortable = null;

export const renderTabManagementList = () => {
  if (tabManagementSortable) {
    tabManagementSortable.destroy();
  }

  const list = DOM.tabManagementList;
  list.innerHTML = "";
  state.appData.config.tabs.sort((a, b) => a.order - b.order);

  state.appData.config.tabs.forEach((tab) => {
    const item = document.createElement("li");
    item.className =
      "list-group-item d-flex justify-content-between align-items-center tab-management-item";
    item.innerHTML = `<div class="d-flex align-items-center flex-grow-1"> <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" class="bi bi-grip-vertical me-2" viewBox="0 0 16 16" style="cursor: grab;"><path d="M7 2a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM7 5a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM7 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm-3 3a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm-3 3a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0z"/></svg> <input type="text" class="form-control"> </div> <button class="btn btn-sm btn-outline-danger ms-2"> <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" class="bi bi-trash" viewBox="0 0 16 16"><path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z"/><path fill-rule="evenodd" d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1v1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM2.5 3V2h11v1h-11z"/></svg> </button>`;

    const nameInput = item.querySelector("input");
    const deleteButton = item.querySelector("button");
    nameInput.value = tab.name;
    nameInput.dataset.tabId = tab.id;
    deleteButton.dataset.tabId = tab.id;

    nameInput.addEventListener("change", async (e) => {
      const tabId = e.target.dataset.tabId;
      const newName = e.target.value.trim();
      if (newName) {
        const targetTab = state.appData.config.tabs.find((t) => t.id === tabId);
        targetTab.name = newName;
        // 标识为 'config' 变更
        await saveData("config");
        render();
      }
    });

    deleteButton.addEventListener("click", async (e) => {
      if (state.appData.config.tabs.length <= 1) {
        alert("必须至少保留一个标签页。");
        return;
      }
      const tabId = e.currentTarget.dataset.tabId;
      const tabToDelete = state.appData.config.tabs.find((t) => t.id === tabId);
      if (confirm(`确定要删除标签页 "${tabToDelete.name}" 吗？此标签页下的所有网站也将被删除。`)) {
        state.appData.config.tabs = state.appData.config.tabs.filter((t) => t.id !== tabId);
        if (state.activeTabId === tabId) {
          state.activeTabId = state.appData.config.tabs[0].id;
        }
        await saveData("config");
        if (tabToDelete) {
          await removeClickStats(tabToDelete.icons.map((icon) => icon.id));
        }
        render();
        renderTabManagementList();
      }
    });
    list.appendChild(item);
  });

  tabManagementSortable = new Sortable(list, {
    animation: 150,
    ghostClass: "sortable-ghost",
    handle: ".bi-grip-vertical",
    onEnd: async (evt) => {
      const movedItem = state.appData.config.tabs.splice(evt.oldIndex, 1)[0];
      state.appData.config.tabs.splice(evt.newIndex, 0, movedItem);

      state.appData.config.tabs.forEach((tab, index) => {
        tab.order = index;
      });

      // 标识为 'config' 变更
      await saveData("config");
      render();
    },
  });
};

export const handleAddTab = async () => {
  const name = DOM.newTabNameInput.value.trim();
  if (name) {
    state.appData.config.tabs.push({
      id: `tab-${Date.now()}`,
      name: name,
      order: state.appData.config.tabs.length,
      icons: [],
    });
    DOM.newTabNameInput.value = "";
    // 标识为 'config' 变更
    await saveData("config");
    renderTabManagementList();
    render();
  }
};

// --- Statistics ---
// 点击次数仅保存在本地独立键 clickStats 中，不参与同步
export const recordClick = (iconId) => incrementClickCount(iconId);

const renderStatsList = (listElement, data) => {
  listElement.innerHTML = "";
  if (data.length === 0) {
    listElement.innerHTML = '<li class="list-group-item">暂无数据</li>';
    return;
  }
  data.forEach((item, index) => {
    const li = document.createElement("li");
    li.className =
      "list-group-item d-flex justify-content-between align-items-center stats-list-item";

    const details = document.createElement("div");
    const rank = document.createElement("span");
    rank.className = "me-2";
    rank.textContent = `${index + 1}.`;
    const image = document.createElement("img");
    setFaviconImageSource(image, item.faviconCache);
    image.alt = item.name;
    const name = document.createElement("span");
    name.textContent = item.name;
    const count = document.createElement("span");
    count.className = "badge bg-primary rounded-pill";
    count.textContent = item.count;

    details.append(rank, image, name);
    li.append(details, count);
    listElement.appendChild(li);
  });
};

export const generateReport = () => {
  const allIcons = state.appData.config.tabs.flatMap((t) => t.icons);

  const getTop10 = (targetIconIds = null) => {
    let statsArray = Object.entries(state.clickStats);

    if (targetIconIds) {
      statsArray = statsArray.filter(([iconId, _]) => targetIconIds.includes(iconId));
    }

    return statsArray
      .map(([iconId, stats]) => {
        const icon = allIcons.find((i) => i.id === iconId);
        return icon ? { ...icon, count: stats } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  };

  const globalTop10 = getTop10();
  renderStatsList(DOM.globalStatsList, globalTop10);

  DOM.statsTabSelect.innerHTML = "";
  state.appData.config.tabs.forEach((tab) => {
    const option = document.createElement("option");
    option.value = tab.id;
    option.textContent = tab.name;
    DOM.statsTabSelect.appendChild(option);
  });

  const updateTabStats = () => {
    const selectedTabId = DOM.statsTabSelect.value;
    const tab = state.appData.config.tabs.find((t) => t.id === selectedTabId);
    if (tab) {
      const tabIconIds = tab.icons.map((i) => i.id);
      const tabTop10 = getTop10(tabIconIds);
      renderStatsList(DOM.tabStatsList, tabTop10);
    }
  };

  // 每次打开报告都会创建新的闭包；直接替换处理器，避免重复打开后监听器不断累积。
  DOM.statsTabSelect.onchange = updateTabStats;
  updateTabStats();
};

// --- Website Search ---

export const showWebsiteSearchModal = () => {
  DOM.websiteSearchInput.value = "";
  delete DOM.websiteSearchResults.dataset.query;
  performWebsiteSearch();
  DOM.websiteSearchModal.show();
  DOM.websiteSearchModalEl.addEventListener(
    "shown.bs.modal",
    () => {
      DOM.websiteSearchInput.focus();
    },
    { once: true }
  );
};

const selectWebsiteResult = (item) => {
  const previous = DOM.websiteSearchResults.querySelector(".active");
  if (previous) {
    previous.classList.remove("active");
    previous.setAttribute("aria-selected", "false");
  }
  item.classList.add("active");
  item.setAttribute("aria-selected", "true");
  DOM.websiteSearchInput.setAttribute("aria-activedescendant", item.id);
};

export const handleWebsiteSearchKeydown = (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (!["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
  event.preventDefault();
  // 快速输入后立即按键时，先刷新尚在防抖等待中的结果。
  performWebsiteSearch();
  const current = DOM.websiteSearchResults.querySelector(".active");
  if (!current) return;
  if (event.key === "Enter") {
    current.click();
    return;
  }
  const next =
    event.key === "ArrowDown" ? current.nextElementSibling : current.previousElementSibling;
  if (next) {
    selectWebsiteResult(next);
    next.scrollIntoView({ block: "nearest" });
  }
};

export const performWebsiteSearch = () => {
  const PinyinMatch = window.PinyinMatch;
  const query = DOM.websiteSearchInput.value.trim(); // Do not use toLowerCase() here, let PinyinMatch handle it
  const resultsList = DOM.websiteSearchResults;
  if (resultsList.dataset.query === query) return;
  resultsList.dataset.query = query;
  resultsList.innerHTML = "";
  DOM.websiteSearchInput.removeAttribute("aria-activedescendant");
  DOM.websiteSearchInput.setAttribute("aria-expanded", "false");

  if (!query) {
    resultsList.innerHTML =
      '<li class="list-group-item text-muted website-search-placeholder">输入关键词，按 ↑ ↓ 选择，按 Enter 打开。</li>';
    return;
  }

  const allIcons = state.appData.config.tabs.flatMap((t) => t.icons);

  const filteredIcons = allIcons.filter((icon) => {
    // 1. Standard string matching (Name, URL, Description)
    const basicMatch =
      icon.name.toLowerCase().includes(query.toLowerCase()) ||
      icon.url.toLowerCase().includes(query.toLowerCase()) ||
      (icon.description && icon.description.toLowerCase().includes(query.toLowerCase()));

    // 2. Pinyin matching on Name
    const pinyinMatch = PinyinMatch.match(icon.name, query);

    return basicMatch || pinyinMatch;
  });

  if (filteredIcons.length === 0) {
    resultsList.innerHTML =
      '<li class="list-group-item text-muted website-search-placeholder">未找到匹配的网站</li>';
    return;
  }

  filteredIcons.forEach((icon, index) => {
    const item = document.createElement("a");
    const safeUrl = getNavigationUrl(icon.url);
    item.href = safeUrl || "#";
    item.id = `website-search-result-${index}`;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    item.target = "_blank";
    item.rel = "noopener noreferrer";
    item.className =
      "list-group-item list-group-item-action d-flex align-items-center website-search-item";

    const image = document.createElement("img");
    setFaviconImageSource(image, icon.faviconCache);
    image.alt = `${icon.name} favicon`;

    const details = document.createElement("div");
    details.className = "ms-2 flex-grow-1";
    details.style.minWidth = "0";
    const name = document.createElement("strong");
    name.textContent = icon.name;
    const url = document.createElement("div");
    url.className = "website-url text-truncate";
    url.textContent = icon.url;
    details.append(name, url);
    item.append(image, details);
    item.addEventListener("click", (e) => {
      if (!safeUrl) {
        e.preventDefault();
        return;
      }
      recordClick(icon.id);
      DOM.websiteSearchModal.hide();
    });

    item.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        if (!safeUrl) {
          e.preventDefault();
          return;
        }
        recordClick(icon.id);
      }
    });

    resultsList.appendChild(item);
  });
  DOM.websiteSearchInput.setAttribute("aria-expanded", "true");
  selectWebsiteResult(resultsList.firstElementChild);
};

// --- Import / Export ---
export const exportData = () => {
  // 备份文件保留点击统计（旧格式），便于换机时手动恢复
  const exportPayload = { ...state.appData, statistics: clickStatsToLegacy() };
  const dataStr = JSON.stringify(exportPayload, null, 2);
  const blob = new Blob([dataStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `smart-nav-backup-${date}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const importData = (event) => {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsedData = JSON.parse(e.target.result);
      if (
        !parsedData ||
        typeof parsedData !== "object" ||
        !parsedData.version ||
        !parsedData.config ||
        !Array.isArray(parsedData.config.tabs) ||
        !parsedData.statistics ||
        !parsedData.statistics.iconStats ||
        typeof parsedData.statistics.iconStats !== "object"
      ) {
        throw new Error("无效或过时的文件格式。");
      }

      const importedData = normalizeImportedDataUrls(repairAppData(parsedData).data);
      state.importedData = importedData;

      const newItems = [];
      const localUrls = new Set(
        state.appData.config.tabs.flatMap((t) => t.icons).map((i) => normalizeUrl(i.url))
      );

      importedData.config.tabs.forEach((importedTab) => {
        const localTab = state.appData.config.tabs.find((t) => t.name === importedTab.name);
        if (localTab) {
          importedTab.icons.forEach((importedIcon) => {
            if (!localUrls.has(normalizeUrl(importedIcon.url))) {
              newItems.push(`[${localTab.name}] -> ${importedIcon.name} (${importedIcon.url})`);
            }
          });
        } else {
          newItems.push(
            `新标签页: [${importedTab.name}] (包含 ${importedTab.icons.length} 个网站)`
          );
        }
      });

      const modalBody = DOM.importMergeModalEl.querySelector(".modal-body");
      const pElement = modalBody.querySelector("p");
      const h6Element = modalBody.querySelector("h6");

      if (newItems.length > 0) {
        pElement.textContent = "检测到导入的文件中有新的网站，请选择导入方式：";
        h6Element.style.display = "";
        DOM.importMergeList.innerHTML = "";
        newItems.forEach((text) => {
          const item = document.createElement("li");
          item.textContent = text;
          DOM.importMergeList.appendChild(item);
        });
        DOM.importMergeModal.show();
      } else {
        pElement.textContent = "导入的数据与现有配置没有差异。";
        h6Element.style.display = "none";
        DOM.importMergeList.innerHTML = "";
        DOM.importMergeModal.show();
      }
    } catch (error) {
      alert(`导入失败：${error.message}`);
      console.error(error);
      state.importedData = null;
    } finally {
      DOM.importFileInput.value = "";
    }
  };
  reader.readAsText(file);
};

export const handleMergeImport = async () => {
  if (!state.importedData) return;

  const importedData = state.importedData;
  const localData = state.appData;
  let changesMade = false;
  const mergedClickStats = { ...state.clickStats };

  const localUrls = new Set(
    localData.config.tabs.flatMap((t) => t.icons).map((i) => normalizeUrl(i.url))
  );

  importedData.config.tabs.forEach((importedTab) => {
    let localTab = localData.config.tabs.find((t) => t.name === importedTab.name);

    if (!localTab) {
      localTab = {
        id: `tab-${Date.now()}-${Math.random()}`,
        name: importedTab.name,
        order: localData.config.tabs.length,
        icons: [],
      };
      localData.config.tabs.push(localTab);
      changesMade = true;
    }

    importedTab.icons.forEach((importedIcon) => {
      if (!localUrls.has(normalizeUrl(importedIcon.url))) {
        const newIconId = `icon-${Date.now()}-${Math.random()}`;
        const newIcon = {
          ...importedIcon,
          id: newIconId,
          order: localTab.icons.length,
        };
        localTab.icons.push(newIcon);
        localUrls.add(normalizeUrl(newIcon.url));

        const importedClicks = Number(
          importedData.statistics.iconStats[importedIcon.id]?.totalClicks
        );
        if (importedClicks > 0) {
          mergedClickStats[newIconId] = importedClicks;
        }
        changesMade = true;
      }
    });
  });

  if (changesMade) {
    await saveData("config");
    await replaceClickStats(mergedClickStats);
    alert("合并成功！页面将刷新。");
    location.reload();
  } else {
    alert("没有需要合并的新项目。");
  }

  state.importedData = null;
  DOM.importMergeModal.hide();
};

export const handleOverwriteImport = async () => {
  if (!state.importedData) return;
  // Update state
  const importedData = state.importedData;
  const importedClickStats = {};
  Object.entries(importedData.statistics.iconStats).forEach(([iconId, stats]) => {
    importedClickStats[iconId] = stats?.totalClicks;
  });
  importedData.statistics = { iconStats: {} };
  state.appData = importedData;

  await saveData("config");
  await replaceClickStats(importedClickStats);
  alert("覆盖成功！页面将刷新。");
  state.importedData = null;
  DOM.importMergeModal.hide();
  location.reload();
};

export const handleCancelImport = () => {
  state.importedData = null;
  DOM.importMergeModal.hide();
};

// --- Sync Settings Handlers ---
export const showSyncSettingsModal = async () => {
  const { sync_settings } = await chrome.storage.local.get("sync_settings");

  // Reset display
  DOM.syncStatusMsg.className = "d-none";
  DOM.syncLastCheckMsg.textContent = "从未检查";
  DOM.syncLastSuccessMsg.textContent = "从未同步";

  if (sync_settings) {
    DOM.syncEnabledInput.checked = sync_settings.enabled || false;
    DOM.syncServerUrlInput.value = sync_settings.server_url || "";
    DOM.syncUsernameInput.value = sync_settings.username || "";
    DOM.syncPasswordInput.value = sync_settings.password || "";
    DOM.syncIntervalInput.value = sync_settings.interval || 30;

    // 显示上次检查时间
    if (sync_settings.last_check_time) {
      DOM.syncLastCheckMsg.textContent = new Date(sync_settings.last_check_time).toLocaleString();
    }

    // 显示上次成功同步时间
    if (sync_settings.last_sync_success_time) {
      DOM.syncLastSuccessMsg.textContent = new Date(
        sync_settings.last_sync_success_time
      ).toLocaleString();
    }

    // 显示当前状态/错误信息
    if (sync_settings.last_sync_status) {
      const status = sync_settings.last_sync_status;
      DOM.syncStatusMsg.classList.remove("d-none");

      if (status === "success") {
        DOM.syncStatusMsg.className = "alert alert-success mt-3";
        DOM.syncStatusMsg.textContent = "状态: 同步正常";
      } else {
        DOM.syncStatusMsg.className = "alert alert-danger mt-3";
        DOM.syncStatusMsg.textContent = `状态: ${status}`;
      }
    }
  }

  DOM.syncSettingsModal.show();
};

export const saveSyncSettings = async () => {
  try {
    const settings = await getSyncSettingsFromForm();
    await chrome.storage.local.set({ sync_settings: settings });
    alert("设置已保存！自动同步将在后台运行。");
    DOM.syncSettingsModal.hide();
  } catch (error) {
    alert(error.message);
  }
};

export const handleTriggerSync = async () => {
  try {
    const settings = await getSyncSettingsFromForm({ requireCredentials: true });
    await chrome.storage.local.set({ sync_settings: settings });

    DOM.triggerSyncBtn.disabled = true;
    DOM.triggerSyncBtn.textContent = "同步中...";
    DOM.syncStatusMsg.classList.add("d-none");

    const response = await chrome.runtime.sendMessage({ action: "trigger_sync_now" });

    DOM.triggerSyncBtn.disabled = false;
    DOM.triggerSyncBtn.textContent = "立即同步";

    const { sync_settings } = await chrome.storage.local.get("sync_settings");
    if (sync_settings?.last_check_time) {
      DOM.syncLastCheckMsg.textContent = new Date(
        sync_settings.last_check_time
      ).toLocaleString();
    }
    if (sync_settings?.last_sync_success_time) {
      DOM.syncLastSuccessMsg.textContent = new Date(
        sync_settings.last_sync_success_time
      ).toLocaleString();
    }

    if (response && response.success) {
      DOM.syncStatusMsg.textContent = "同步成功！";
      DOM.syncStatusMsg.className = "alert alert-success mt-3";
    } else {
      DOM.syncStatusMsg.textContent = `同步失败: ${response ? response.error : "未知错误"}`;
      DOM.syncStatusMsg.className = "alert alert-danger mt-3";
    }
  } catch (error) {
    DOM.syncStatusMsg.textContent = `同步失败: ${error.message || "未知错误"}`;
    DOM.syncStatusMsg.className = "alert alert-danger mt-3";
  } finally {
    DOM.triggerSyncBtn.disabled = false;
    DOM.triggerSyncBtn.textContent = "立即同步";
  }
};

const getSyncSettingsFromForm = async ({ requireCredentials = false } = {}) => {
  const { sync_settings: existingSettings } = await chrome.storage.local.get("sync_settings");
  const enabled = DOM.syncEnabledInput.checked;
  const serverUrl = DOM.syncServerUrlInput.value.trim();
  const username = DOM.syncUsernameInput.value.trim();
  const password = DOM.syncPasswordInput.value;
  const interval = Number.parseInt(DOM.syncIntervalInput.value, 10);

  if (!Number.isInteger(interval) || interval < 5) {
    throw new Error("同步间隔必须是至少 5 分钟的整数。");
  }

  if (serverUrl) {
    let parsedUrl;
    try {
      parsedUrl = new URL(serverUrl);
    } catch {
      throw new Error("WebDAV 服务器地址无效。");
    }
    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      throw new Error("WebDAV 服务器地址必须使用 HTTP 或 HTTPS。");
    }
  }

  if ((enabled || requireCredentials) && (!serverUrl || !username || !password)) {
    throw new Error("请完整填写服务器地址、用户名和密码。");
  }

  return {
    ...(existingSettings || {}),
    enabled,
    server_url: serverUrl,
    username,
    password,
    interval,
  };
};
