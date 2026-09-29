import * as DOM from "./dom.js";
import {
  state,
  loadData,
  saveActiveTabPreference,
  applyExternalClickStats,
  applyExternalAppData,
} from "./state.js";
import { render, renderClickCounts } from "./ui.js";
import * as Handlers from "./handlers.js";
import { fetchFavicon, debounce } from "./utils.js";

// --- Event Listeners Setup ---
const setupEventListeners = () => {
  // Header Buttons
  DOM.manageTabsBtn.addEventListener("click", () => {
    Handlers.renderTabManagementList();
    DOM.manageTabsModal.show();
  });
  DOM.showStatsBtn.addEventListener("click", () => {
    Handlers.generateReport();
    DOM.statsModal.show();
  });
  DOM.exportBtn.addEventListener("click", Handlers.exportData);
  DOM.importBtn.addEventListener("click", () => DOM.importFileInput.click());

  // Sync Settings
  if (DOM.openSyncSettingsBtn) {
    DOM.openSyncSettingsBtn.addEventListener("click", Handlers.showSyncSettingsModal);
  }
  if (DOM.saveSyncSettingsBtn) {
    DOM.saveSyncSettingsBtn.addEventListener("click", Handlers.saveSyncSettings);
  }
  if (DOM.triggerSyncBtn) {
    DOM.triggerSyncBtn.addEventListener("click", Handlers.handleTriggerSync);
  }

  // Color Labels Settings
  DOM.openColorLabelsBtn.addEventListener("click", Handlers.showColorLabelsModal);
  DOM.resetColorLabelsBtn.addEventListener("click", Handlers.resetColorLabelsToDefault);
  DOM.saveColorLabelsBtn.addEventListener("click", Handlers.saveColorLabels);

  // File Inputs
  DOM.importFileInput.addEventListener("change", Handlers.importData);

  // Import Merge Modal
  DOM.mergeImportBtn.addEventListener("click", Handlers.handleMergeImport);
  DOM.overwriteImportBtn.addEventListener("click", Handlers.handleOverwriteImport);
  DOM.cancelImportBtn.addEventListener("click", Handlers.handleCancelImport);

  // Edit Mode
  DOM.editModeSwitch.addEventListener("change", () => {
    document.body.classList.toggle("edit-mode", DOM.editModeSwitch.checked);
    state.sortableInstances.forEach((si) => si.option("disabled", !DOM.editModeSwitch.checked));
  });

  // Search
  DOM.searchBtn.addEventListener("click", Handlers.performSearch);
  DOM.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      Handlers.performSearch();
    }
  });
  DOM.googleSearchBtn.addEventListener("click", () => Handlers.selectSearchEngine("google"));
  DOM.bingSearchBtn.addEventListener("click", () => Handlers.selectSearchEngine("bing"));
  DOM.sogouSearchBtn.addEventListener("click", () => Handlers.selectSearchEngine("sogou"));

  // Icon Modal
  DOM.iconForm.addEventListener("submit", Handlers.handleIconFormSubmit);
  DOM.deleteIconBtn.addEventListener("click", Handlers.handleDeleteIcon);
  DOM.urlInput.addEventListener("blur", () => {
    if (DOM.urlInput.value) {
      try {
        // Basic validation, doesn't need to be a full URL object
        if (DOM.urlInput.value.includes(".")) {
          fetchFavicon(DOM.urlInput.value);
        }
      } catch (e) {
        // Invalid URL, do nothing
      }
    }
  });
  DOM.urlInput.addEventListener("input", () => {
    DOM.urlInput.setCustomValidity("");
  });

  // Move Icon Logic
  DOM.moveIconBtn.addEventListener("mouseenter", () => {
    const sourceTabId = DOM.moveIconBtn.dataset.sourceTabId;
    const otherTabs = state.appData.config.tabs.filter((t) => t.id !== sourceTabId);

    DOM.moveIconTabsList.innerHTML = ""; // Clear previous list

    if (otherTabs.length > 0) {
      otherTabs.sort((a, b) => a.order - b.order);
      otherTabs.forEach((tab) => {
        const item = document.createElement("a");
        item.href = "#";
        item.className = "list-group-item list-group-item-action";
        item.dataset.tabId = tab.id;
        item.textContent = tab.name;
        DOM.moveIconTabsList.appendChild(item);
      });
      DOM.moveIconTabsList.classList.remove("d-none");
    }
  });

  // Hide move tabs list when clicking away
  document.addEventListener("click", (e) => {
    if (!DOM.moveIconTabsList.classList.contains("d-none")) {
      if (!DOM.moveIconContainer.contains(e.target)) {
        DOM.moveIconTabsList.classList.add("d-none");
      }
    }
  });

  // Handle clicking on a tab in the move list
  DOM.moveIconTabsList.addEventListener("click", (e) => {
    e.preventDefault();
    const targetTabItem = e.target.closest(".list-group-item");
    if (targetTabItem) {
      const targetTabId = targetTabItem.dataset.tabId;
      const { iconId, sourceTabId } = DOM.moveIconBtn.dataset;
      Handlers.moveIconToTab(iconId, sourceTabId, targetTabId);
    }
  });

  // Tab Management Modal
  DOM.addTabBtn.addEventListener("click", Handlers.handleAddTab);

  // Website Search
  DOM.websiteSearchBtn.addEventListener("click", Handlers.showWebsiteSearchModal);
  DOM.websiteSearchInput.addEventListener("input", debounce(Handlers.performWebsiteSearch, 150));

  document.addEventListener("keydown", (event) => {
    // Open website search on HOME key, but not when typing in an input/textarea
    if (event.key === "Home" && !["INPUT", "TEXTAREA"].includes(event.target.tagName)) {
      event.preventDefault();
      Handlers.showWebsiteSearchModal();
    }
  });

  // --- Event Delegation for Dynamic Content ---

  // Tab switching
  DOM.tabContainer.addEventListener("click", (e) => {
    const tabButton = e.target.closest("button[data-tab-id]");
    if (tabButton) {
      state.activeTabId = tabButton.dataset.tabId;
      saveActiveTabPreference(); // 记住当前选中的标签页（本地，不同步）
      // Call the main render function to ensure everything, including SortableJS, is re-initialized.
      render();
    }
  });

  // Icon clicks (left, middle, right)
  DOM.tabContentContainer.addEventListener("click", (e) => {
    // 1. Check if the clicked element is the "Add Button"
    const addBtn = e.target.closest(".add-icon-button");
    if (addBtn) {
      Handlers.showAddIconModal();
      return;
    }

    // 2. Existing logic for normal icons
    const iconItem = e.target.closest(".icon-item");
    if (!iconItem) return;

    if (DOM.editModeSwitch.checked) {
      e.preventDefault();
      return;
    }
    if (iconItem.dataset.invalidUrl === "true") {
      e.preventDefault();
      return;
    }
    Handlers.recordClick(iconItem.dataset.iconId);
  });

  DOM.tabContentContainer.addEventListener("auxclick", (e) => {
    const iconItem = e.target.closest(".icon-item");
    if (!iconItem || iconItem.classList.contains("add-icon-button")) return;

    if (e.button !== 1) return;
    e.preventDefault(); // 拖拽模式下中键同样不打开网站，与左键行为一致
    if (!DOM.editModeSwitch.checked) {
      if (iconItem.dataset.invalidUrl === "true") return;
      Handlers.recordClick(iconItem.dataset.iconId);
      window.open(iconItem.href, "_blank", "noopener");
    }
  });

  DOM.tabContentContainer.addEventListener("contextmenu", (e) => {
    const iconItem = e.target.closest(".icon-item");
    if (!iconItem || iconItem.classList.contains("add-icon-button")) return;

    e.preventDefault();
    const tabId = iconItem.closest(".tab-pane").dataset.tabId;
    Handlers.showEditIconModal(iconItem.dataset.iconId, tabId);
  });
};

// --- App Initialization ---
const initializeApp = async () => {
  await loadData();
  Handlers.updateSearchEngineUI(state.currentSearchEngine); // Set initial search engine UI
  Handlers.initializeModalUIs(); // Initialize dynamic UI elements in modals
  render();
  setupEventListeners();
};

// Start the app
document.addEventListener("DOMContentLoaded", initializeApp);

// 其他页面或后台同步写入数据后，刷新本页内存，避免旧页面用过期数据覆盖新数据
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace !== "local" || !state.appData.config) return;

  if (changes.smartNavData && applyExternalAppData(changes.smartNavData.newValue)) {
    render();
    if (DOM.manageTabsModalEl.classList.contains("show")) {
      Handlers.renderTabManagementList();
    }
  }

  if (changes.clickStats) {
    applyExternalClickStats(changes.clickStats.newValue);
    renderClickCounts();
  }
});

chrome.runtime.onMessage.addListener((request) => {
  if (request.action === "show_toast") {
    showToast(request.message);
  }
});

// Helper function to create and show a toast dynamically
const showToast = (message) => {
  if (!DOM.toastContainer) return;

  const toastEl = document.createElement("div");
  toastEl.className = "toast align-items-center text-white bg-success border-0";
  toastEl.setAttribute("role", "alert");
  toastEl.setAttribute("aria-live", "assertive");
  toastEl.setAttribute("aria-atomic", "true");

  const content = document.createElement("div");
  content.className = "d-flex";
  const body = document.createElement("div");
  body.className = "toast-body";
  body.textContent = message;
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "btn-close btn-close-white me-2 m-auto";
  closeButton.dataset.bsDismiss = "toast";
  closeButton.setAttribute("aria-label", "Close");
  content.append(body, closeButton);
  toastEl.appendChild(content);

  DOM.toastContainer.appendChild(toastEl);
  const toast = new bootstrap.Toast(toastEl, { delay: 5000 });
  toast.show();

  // Remove from DOM after hidden
  toastEl.addEventListener("hidden.bs.toast", () => {
    toastEl.remove();
  });
};
