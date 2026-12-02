import * as DOM from "./dom.js";
import { state, saveData, getColorLabel } from "./state.js";
import { getNavigationUrl } from "./url.js";
import { setFaviconImageSource } from "./utils.js";
import { createClickScale } from "./clickScale.js";

export const render = () => {
  disposeTooltips();
  renderTabs();
  renderTabContents();
  renderClickCounts();
  initTooltips();
  initSortable();
};

export const renderTabs = () => {
  DOM.tabContainer.innerHTML = "";
  state.appData.config.tabs.sort((a, b) => a.order - b.order);
  state.appData.config.tabs.forEach((tab) => {
    const li = document.createElement("li");
    li.className = "nav-item";

    const button = document.createElement("button");
    button.className = `nav-link ${tab.id === state.activeTabId ? "active" : ""}`;
    button.dataset.bsToggle = "tab";
    button.dataset.tabId = tab.id;
    button.type = "button";
    button.textContent = tab.name; // 用 textContent 避免标签名中的 HTML 被解析

    li.appendChild(button);
    DOM.tabContainer.appendChild(li);
  });
};

export const renderTabContents = () => {
  DOM.tabContentContainer.innerHTML = "";
  state.appData.config.tabs.forEach((tab) => {
    const pane = document.createElement("div");
    pane.className = `tab-pane fade ${tab.id === state.activeTabId ? "show active" : ""}`;
    pane.id = `pane-${tab.id}`;
    pane.dataset.tabId = tab.id;

    const grid = document.createElement("div");
    grid.className = "icon-grid";
    grid.id = `grid-${tab.id}`;

    tab.icons.sort((a, b) => a.order - b.order);
    tab.icons.forEach((icon) => {
      const item = document.createElement("a");
      const safeUrl = getNavigationUrl(icon.url);
      item.href = safeUrl || "#";
      item.className = "icon-item";
      item.dataset.iconId = icon.id;
      item.dataset.bsToggle = "tooltip";
      item.dataset.bsPlacement = "bottom";
      const colorLabel = getColorLabel(icon.borderColor);
      const baseTitle = icon.description || icon.url;
      item.title = colorLabel ? `[${colorLabel}] ${baseTitle}` : baseTitle;
      if (!safeUrl) {
        item.dataset.invalidUrl = "true";
        item.title = "此网址无效或不安全，请右键编辑。";
      }

      // 用 DOM API 而非 innerHTML 拼接，避免 name/url 中的 HTML 被解析（尤其是导入的数据）
      const wrapper = document.createElement("div");
      wrapper.className = "icon-image-wrapper";
      if (icon.borderColor && icon.borderColor !== "transparent") {
        wrapper.style.borderColor = icon.borderColor;
      }

      const img = document.createElement("img");
      setFaviconImageSource(img, icon.faviconCache);
      img.alt = `${icon.name} favicon`;
      wrapper.appendChild(img);

      const nameSpan = document.createElement("span");
      nameSpan.className = "icon-item-name";
      nameSpan.textContent = icon.name;

      const countSpan = document.createElement("span");
      countSpan.className = "icon-click-count";

      item.appendChild(wrapper);
      item.appendChild(nameSpan);
      item.appendChild(countSpan);

      grid.appendChild(item);
    });

    // --- NEW: Append "Fake Add Button" at the end of the grid ---
    const addBtn = document.createElement("div"); // Use div, not 'a' to prevent navigation
    addBtn.className = "icon-item add-icon-button";
    addBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" fill="currentColor" class="bi bi-plus-lg" viewBox="0 0 16 16">
            <path fill-rule="evenodd" d="M8 2a.5.5 0 0 1 .5.5v5h5a.5.5 0 0 1 0 1h-5v5a.5.5 0 0 1-1 0v-5h-5a.5.5 0 0 1 0-1h5v-5A.5.5 0 0 1 8 2Z"/>
        </svg>
    `;
    // Add logic to identify it's an add button for event delegation
    addBtn.dataset.action = "add-new-icon";
    grid.appendChild(addBtn);
    // -----------------------------------------------------------

    pane.appendChild(grid);
    DOM.tabContentContainer.appendChild(pane);
  });
};

// 只更新计数文字与颜色，供其他页面写入点击统计后局部刷新
export const renderClickCounts = () => {
  state.appData.config.tabs.forEach((tab) => {
    const grid = document.getElementById(`grid-${tab.id}`);
    if (!grid) return;

    const colorFor = createClickScale(tab.icons.map((icon) => state.clickStats[icon.id] || 0));

    grid.querySelectorAll("[data-icon-id]").forEach((item) => {
      const countEl = item.querySelector(".icon-click-count");
      if (!countEl) return;
      const count = state.clickStats[item.dataset.iconId] || 0;
      countEl.textContent = count > 0 ? String(count) : "";
      countEl.style.color = count > 0 ? colorFor(count) : "";
    });
  });
};

const disposeTooltips = () => {
  const instances = [];
  document.querySelectorAll('[data-bs-toggle="tooltip"]').forEach((element) => {
    const instance = bootstrap.Tooltip.getInstance(element);
    if (!instance) return;
    instance.tip?.remove(); // 立即移除可见的提示，避免重绘后残留
    instances.push(instance);
  });
  // 提示若正在淡出，立即 dispose 会让 Bootstrap 的淡出回调访问已清空的字段而报错，
  // 因此等过渡结束后再释放
  if (instances.length > 0) {
    setTimeout(() => instances.forEach((instance) => instance.dispose()), 500);
  }
};

const initTooltips = () => {
  document.querySelectorAll('[data-bs-toggle="tooltip"]').forEach((tooltipTriggerEl) => {
    new bootstrap.Tooltip(tooltipTriggerEl);
  });
};

export const initSortable = () => {
  state.sortableInstances.forEach((si) => si.destroy());
  state.sortableInstances = [];
  const grids = document.querySelectorAll(".icon-grid");
  grids.forEach((grid) => {
    const sortable = new Sortable(grid, {
      animation: 150,
      ghostClass: "sortable-ghost",
      disabled: !DOM.editModeSwitch.checked,
      draggable: ".icon-item:not(.add-icon-button)",
      filter: ".add-icon-button",
      onEnd: async () => {
        const tabId = grid.id.replace("grid-", "");
        const tab = state.appData.config.tabs.find((t) => t.id === tabId);
        if (tab) {
          // 不使用 Sortable 的 DOM 下标：网格里还有一个不属于 icons 数组的“添加”按钮。
          // 旧逻辑允许图标落到该按钮之后，下一次拖动时就会数组越界并写入 null。
          const iconsById = new Map(tab.icons.map((icon) => [icon.id, icon]));
          const orderedIcons = Array.from(grid.querySelectorAll("[data-icon-id]"))
            .map((item) => iconsById.get(item.dataset.iconId))
            .filter(Boolean);

          if (orderedIcons.length !== tab.icons.length) {
            console.error("拖拽排序失败：页面图标与存储数据不一致。");
            render();
            return;
          }

          tab.icons = orderedIcons;
          tab.icons.forEach((icon, index) => {
            icon.order = index;
          });

          // Sortable 可能临时把图标放到“添加”按钮之后，立即重绘以恢复固定布局。
          await saveData("config");
          render();
        }
      },
    });
    state.sortableInstances.push(sortable);
  });
};
