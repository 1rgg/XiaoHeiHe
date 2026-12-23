// 信息流点击捕获、行高同步、左侧菜单与快捷屏蔽。
// 本文件由原入口文件等价拆分而来，请通过 scripts/build-source-bundles.ps1 重新生成入口文件。
  // —— 首页推荐去重：同一 linkId 在 3 天内只展示一次，减少“过几天又推同样内容”。 ——
  const BXH_FEED_DEDUPE_STORAGE_KEY = "bxh.feedDedupe.seen.v1";
  const BXH_FEED_DEDUPE_ENABLED_KEY = "bxh.feedDedupe.enabled";
  const BXH_FEED_DEDUPE_TTL_DAYS = 36500; // 长期记忆已看过的帖子，避免几天后又推荐同一篇
  const BXH_FEED_DEDUPE_MAX_ENTRIES = 20000;
  // 去重后整屏可见条数低于该值时才兜底回放重复帖；设为 0 表示永不回放（可能空屏）。
  const BXH_FEED_DEDUPE_MIN_VISIBLE = 1;
  const BXH_FEED_DEDUPE_REVEAL_COUNT = 1;
  const bxhFeedDedupeTtlMs = BXH_FEED_DEDUPE_TTL_DAYS * 86400000;
  const bxhFeedDedupeSession = new Set();
  let bxhFeedDedupeSeen = loadBxhFeedDedupeSeen();
  let bxhFeedDedupeSaveTimer = 0;
  // 页面隐藏/卸载时立即落盘，避免快速刷新丢失本次已看标记导致重复帖重现。
  window.addEventListener("pagehide", () => {
    if (bxhFeedDedupeSaveTimer) {
      window.clearTimeout(bxhFeedDedupeSaveTimer);
      bxhFeedDedupeSaveTimer = 0;
    }
    try {
      const now = Date.now();
      const entries = [...bxhFeedDedupeSeen.entries()]
        .filter((entry) => now - entry[1] < bxhFeedDedupeTtlMs)
        .sort((a, b) => b[1] - a[1])
        .slice(0, BXH_FEED_DEDUPE_MAX_ENTRIES);
      const data = {};
      entries.forEach((entry) => { data[entry[0]] = entry[1]; });
      window.localStorage.setItem(BXH_FEED_DEDUPE_STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
      // 忽略写入异常
    }
  });

  function isBxhFeedDedupeEnabled() {
    try {
      return window.localStorage.getItem(BXH_FEED_DEDUPE_ENABLED_KEY) !== "0";
    } catch (error) {
      return true;
    }
  }

  function loadBxhFeedDedupeSeen() {
    try {
      const raw = window.localStorage.getItem(BXH_FEED_DEDUPE_STORAGE_KEY);
      if (!raw) {
        return new Map();
      }
      const parsed = JSON.parse(raw);
      const now = Date.now();
      const map = new Map();
      Object.keys(parsed || {}).forEach((id) => {
        const ts = Number(parsed[id]);
        if (Number.isFinite(ts) && now - ts < bxhFeedDedupeTtlMs) {
          map.set(String(id), ts);
        }
      });
      return map;
    } catch (error) {
      return new Map();
    }
  }

  function scheduleBxhFeedDedupeSave() {
    if (bxhFeedDedupeSaveTimer) {
      return;
    }
    bxhFeedDedupeSaveTimer = window.setTimeout(() => {
      bxhFeedDedupeSaveTimer = 0;
      try {
        const now = Date.now();
        const entries = [...bxhFeedDedupeSeen.entries()]
          .filter((entry) => now - entry[1] < bxhFeedDedupeTtlMs)
          .sort((a, b) => b[1] - a[1])
          .slice(0, BXH_FEED_DEDUPE_MAX_ENTRIES);
        bxhFeedDedupeSeen = new Map(entries);
        const data = {};
        entries.forEach((entry) => {
          data[entry[0]] = entry[1];
        });
        window.localStorage.setItem(BXH_FEED_DEDUPE_STORAGE_KEY, JSON.stringify(data));
      } catch (error) {
        // 存储异常时退化为仅会话级去重。
      }
    }, 1500);
  }

  function markBxhFeedDedupeSeen(linkId) {
    if (!linkId) {
      return;
    }
    const id = String(linkId);
    bxhFeedDedupeSession.add(id);
    bxhFeedDedupeSeen.set(id, Date.now());
    scheduleBxhFeedDedupeSave();
  }

  function isBxhFeedDedupeDuplicate(linkId) {
    if (!isBxhFeedDedupeEnabled()) {
      return false;
    }
    const id = String(linkId);
    if (bxhFeedDedupeSession.has(id)) {
      return true;
    }
    const ts = bxhFeedDedupeSeen.get(id);
    return Boolean(ts) && Date.now() - ts < bxhFeedDedupeTtlMs;
  }

  function shouldHideBxhFeedDuplicate(item, linkId) {
    if (!document.documentElement.classList.contains(HOME_LAYOUT_CLASS)) {
      return false;
    }
    if (item.dataset.bxhDedupeForce === "1") {
      return false;
    }
    if (!linkId || item.closest("." + ROW_CLASS)) {
      return false;
    }
    if (item.parentElement?.classList.contains("search-result__link")) {
      return false;
    }
    return isBxhFeedDedupeDuplicate(linkId);
  }

  function revealBxhFeedDuplicateItem(item) {
    if (!item || !item.isConnected) {
      return;
    }
    delete item.dataset.bxhDuplicateLinkId;
    const target = item.closest("." + ROW_CLASS) || item;
    target.classList.remove("better-xiaoheihe-feed-row--dedupe-hidden");
    target.style.removeProperty("display");
    item.dataset.bxhDedupeForce = "1";
    enhanceFeedItem(item);
  }

  function ensureBxhFeedNotAllHidden() {
    if (!isBxhFeedDedupeEnabled()) {
      return;
    }
    const hidden = [...document.querySelectorAll("[data-bxh-duplicate-link-id]")];
    if (!hidden.length) {
      return;
    }
    const visibleCount = [...document.querySelectorAll("." + ROW_CLASS)]
      .filter((row) => !row.classList.contains("better-xiaoheihe-feed-row--dedupe-hidden") && row.style.display !== "none")
      .length;
    if (visibleCount >= BXH_FEED_DEDUPE_MIN_VISIBLE) {
      return;
    }
    // 整屏几乎都被去重掉时，放回最近若干条，避免首页看起来是空的。
    hidden.slice(0, BXH_FEED_DEDUPE_REVEAL_COUNT).forEach((item) => revealBxhFeedDuplicateItem(item));
  }

  function hideBxhFeedDuplicateItem(item, linkId) {
    item.dataset.bxhDuplicateLinkId = String(linkId);
    const target = item.closest("." + ROW_CLASS) || item;
    target.classList.add("better-xiaoheihe-feed-row--dedupe-hidden");
    target.style.setProperty("display", "none", "important");
  }

  // 设置面板“推荐去重”开关：仅写页面 localStorage，关闭时立即放回已隐藏重复帖。
  function setBxhFeedDedupeEnabled(enabled) {
    try {
      window.localStorage.setItem(BXH_FEED_DEDUPE_ENABLED_KEY, enabled ? "1" : "0");
    } catch (error) {
      // 忽略写入异常
    }
    if (!enabled) {
      // 关闭去重时立即把已隐藏的重复帖放回；重新开启后刷新页面生效。
      document.querySelectorAll("[data-bxh-duplicate-link-id]").forEach((item) => {
        revealBxhFeedDuplicateItem(item);
      });
    }
    if (typeof renderSettingsPanel === "function") {
      renderSettingsPanel();
    }
  }

  function bindFeedItemActions(item, linkId) {
    if (item.dataset.betterActionsBound === "1") {
      return;
    }

    item.dataset.betterActionsBound = "1";
    item.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }

      const fallbackImageWrap = event.target.closest(".better-feed-fallback-image-wrap");
      if (fallbackImageWrap && item.contains(fallbackImageWrap)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        openFeedFallbackImageViewer(fallbackImageWrap);
        return;
      }

      const aiButton = event.target.closest(".better-ai-summary-button");
      if (aiButton && item.contains(aiButton)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        summarizeFeedItem(item, linkId, aiButton);
        return;
      }

      const linkAwardButton = event.target.closest(LINK_AWARD_BUTTON_SELECTOR);
      if (!linkAwardButton || !item.contains(linkAwardButton)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      awardLink(linkId, linkAwardButton);
    });
  }

  function bindFeedAwardCapture() {
    if (feedAwardCaptureBound) {
      return;
    }

    feedAwardCaptureBound = true;
    document.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }

      const linkAwardButton = event.target.closest(LINK_AWARD_BUTTON_SELECTOR);
      const item = linkAwardButton?.closest(FEED_ITEM_SELECTOR);
      if (!linkAwardButton || !item || !document.documentElement.classList.contains(HOME_LAYOUT_CLASS)) {
        return;
      }

      const linkId = getLinkIdFromItem(item);
      if (!linkId) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      awardLink(linkId, linkAwardButton);
    }, true);
  }

  function bindTopicBlockContextMenu() {
    if (topicBlockContextMenuBound) {
      return;
    }

    topicBlockContextMenuBound = true;
    document.addEventListener("contextmenu", (event) => {
      if (!(event.target instanceof Element) || !document.documentElement.classList.contains(HOME_LAYOUT_CLASS)) {
        return;
      }

      const topicText = getTopicTextFromContextTarget(event.target);
      if (!topicText) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      openTopicBlockMenu(topicText, event.clientX, event.clientY);
    }, true);
  }

  function bindTopicSearchCapture() {
    if (topicSearchCaptureBound) {
      return;
    }

    topicSearchCaptureBound = true;
    document.addEventListener("click", (event) => {
      if (!(event.target instanceof Element) || !document.documentElement.classList.contains(HOME_LAYOUT_CLASS)) {
        return;
      }

      const topicText = getFeedTopicTextFromClickTarget(event.target);
      if (!topicText) {
        return;
      }

      const searchUrl = new URL("https://www.xiaoheihe.cn/app/search/list");
      searchUrl.searchParams.set("q", topicText);
      searchUrl.searchParams.set("search_type", "link");
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      window.open(searchUrl.href, "_blank", "noopener,noreferrer");
    }, true);
  }

  function closeTopicBlockMenu() {
    document.querySelector(`.${TOPIC_BLOCK_MENU_CLASS}`)?.remove();
  }

  function positionTopicBlockMenu(menu, x, y) {
    const margin = 8;
    const left = Math.min(window.innerWidth - menu.offsetWidth - margin, Math.max(margin, x));
    const top = Math.min(window.innerHeight - menu.offsetHeight - margin, Math.max(margin, y));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function openTopicBlockMenu(topicText, x, y) {
    closeTopicBlockMenu();

    const menu = document.createElement("div");
    menu.className = TOPIC_BLOCK_MENU_CLASS;
    menu.innerHTML = `
      <button class="better-topic-block-menu__button" type="button">
        <svg class="better-topic-block-menu__icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"></circle>
          <path d="M6.7 17.3 17.3 6.7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>
        </svg>
        <span class="better-topic-block-menu__label">屏蔽「${escapeHtml(topicText)}」</span>
      </button>
    `;
    menu.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!(event.target instanceof Element) || !event.target.closest(".better-topic-block-menu__button")) {
        return;
      }

      addFeedBlockedKeywordFromTopic(topicText);
      closeTopicBlockMenu();
    });
    document.body.appendChild(menu);
    positionTopicBlockMenu(menu, x, y);

    const closeOnOutsideClick = (event) => {
      if (event.target instanceof Element && event.target.closest(`.${TOPIC_BLOCK_MENU_CLASS}`)) {
        return;
      }
      closeTopicBlockMenu();
      document.removeEventListener("click", closeOnOutsideClick, true);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") {
        return;
      }
      closeTopicBlockMenu();
      document.removeEventListener("click", closeOnOutsideClick, true);
      document.removeEventListener("keydown", closeOnEscape, true);
    };

    window.setTimeout(() => {
      document.addEventListener("click", closeOnOutsideClick, true);
      document.addEventListener("keydown", closeOnEscape, true);
    }, 0);
  }

  const pendingRowHeightSyncs = new Set();
  let rowHeightSyncFrame = 0;

  function measureRowHeight(row) {
    const item = getRowFeedItem(row);
    if (!item) {
      return "";
    }
    const height = Math.ceil(item.getBoundingClientRect().height);
    return height > 0 ? (height + "px") : "";
  }

  function flushRowHeightSyncs() {
    rowHeightSyncFrame = 0;
    const rows = [...pendingRowHeightSyncs];
    pendingRowHeightSyncs.clear();
    const updates = [];
    rows.forEach((row) => {
      if (!row || !row.isConnected) {
        return;
      }
      const value = measureRowHeight(row);
      if (value) {
        updates.push([row, value]);
      }
    });
    updates.forEach(([row, value]) => {
      if (row.style.getPropertyValue("--better-row-height") !== value) {
        row.style.setProperty("--better-row-height", value);
      }
    });
  }

  function scheduleRowHeightSync(row) {
    if (!row) {
      return;
    }
    pendingRowHeightSyncs.add(row);
    if (!rowHeightSyncFrame) {
      rowHeightSyncFrame = window.requestAnimationFrame(flushRowHeightSyncs);
    }
  }

  // 统一走批量调度，保留 syncRowHeight 名称以兼容旧调用点。
  function syncRowHeight(row) {
    scheduleRowHeightSync(row);
  }

  function observeRowHeight(row, item) {
    if (!row || !item) {
      return;
    }

    if (!rowResizeObserver && window.ResizeObserver) {
      rowResizeObserver = new ResizeObserver((entries) => {
        entries.forEach((entry) => {
          scheduleRowHeightSync(entry.target.closest("." + ROW_CLASS));
        });
      });
    }

    rowResizeObserver?.observe(item);
    item.querySelectorAll("img").forEach((image) => {
      if (image.complete) {
        return;
      }

      image.addEventListener("load", () => scheduleRowHeightSync(row), { once: true });
      image.addEventListener("error", () => scheduleRowHeightSync(row), { once: true });
    });
    scheduleRowHeightSync(row);
  }


  // 离开信息流/路由切换时释放观察器，避免已移除节点被 ResizeObserver/IntersectionObserver 长期强引用。
  function releaseFeedObservers() {
    if (rowResizeObserver) {
      rowResizeObserver.disconnect();
      rowResizeObserver = null;
    }
    if (previewObserver) {
      previewObserver.disconnect();
      previewObserver = null;
    }
    pendingRowHeightSyncs.clear();
    if (rowHeightSyncFrame) {
      window.cancelAnimationFrame(rowHeightSyncFrame);
      rowHeightSyncFrame = 0;
    }
  }


  function getRowFeedItem(row) {
    return row?.querySelector(":scope > .hb-cpt__bbs-list-content")
      || row?.querySelector(":scope > .hb-cpt__bbs-content")
      || null;
  }

  function bindFeedImageCapture() {
    if (feedImageCaptureBound) {
      return;
    }

    feedImageCaptureBound = true;
    document.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }

      const fallbackImageWrap = event.target.closest(".better-feed-fallback-image-wrap");
      const nativeImageWrap = event.target.closest(".bbs-content__imgs-wrapper > .bbs-content__image");
      const imageWrap = fallbackImageWrap || nativeImageWrap;
      const item = imageWrap?.closest(FEED_ITEM_SELECTOR);
      if (!imageWrap || !item || !document.documentElement.classList.contains(HOME_LAYOUT_CLASS)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (fallbackImageWrap) {
        openFeedFallbackImageViewer(fallbackImageWrap);
      } else {
        openFeedNativeImageViewer(nativeImageWrap, item);
      }
    }, true);
  }

  function hasNativeFeedImages(item) {
    return Boolean(item?.querySelector(
      ".bbs-content__imgs-wrapper > .bbs-content__image"
    ));
  }

  function syncFeedItemImageState(item) {
    const row = item?.closest(`.${ROW_CLASS}`);
    if (!row) {
      return;
    }
    const hasFeedImages = hasNativeFeedImages(item)
      || Boolean(item.querySelector(".better-feed-fallback-image-wrap"));
    row.classList.toggle("better-xiaoheihe-feed-row--no-images", !hasFeedImages);
  }

  function normalizeNativeFeedImageLayout(item) {
    const wrapper = item?.querySelector(".bbs-content__imgs-wrapper");
    const images = Array.from(wrapper?.querySelectorAll(":scope > .bbs-content__image") || []);
    if (!wrapper || images.length < 2) {
      wrapper?.classList.remove("better-native-feed-images--row");
      wrapper?.classList.remove("better-native-feed-images--feature");
      wrapper?.style.removeProperty("--better-native-image-count");
      return;
    }

    const topPositions = images.map((image) => Number.parseFloat(image.style.top || "0"));
    const isSingleRow = topPositions.every((top) => Number.isFinite(top) && Math.abs(top - topPositions[0]) < 1);
    const leftPositions = images.map((image) => Number.parseFloat(image.style.left || "0"));
    const isFeatureLayout = images.length === 3
      && Math.abs(topPositions[0]) < 1
      && Math.abs(topPositions[1]) < 1
      && topPositions[2] > topPositions[1]
      && leftPositions[1] > leftPositions[0]
      && Math.abs(leftPositions[2] - leftPositions[1]) < 1;
    wrapper.classList.toggle("better-native-feed-images--row", isSingleRow);
    wrapper.classList.toggle("better-native-feed-images--feature", isFeatureLayout);
    if (isSingleRow) {
      wrapper.style.setProperty("--better-native-image-count", String(images.length));
    } else {
      wrapper.style.removeProperty("--better-native-image-count");
    }
  }

  function ensureFeedItemFallbackImages(item, detail) {
    const existing = item?.querySelector(".better-feed-fallback-images");
    const imageUrls = Array.isArray(detail?.feedImageUrls) ? detail.feedImageUrls.filter(isSafeCommentImageUrl) : [];
    if (!item || isVideoFeedItem(item) || hasNativeFeedImages(item) || !imageUrls.length) {
      existing?.remove();
      syncFeedItemImageState(item);
      return;
    }

    const thumbnailUrls = Array.isArray(detail?.feedThumbnailUrls) ? detail.feedThumbnailUrls : [];
    const visibleImages = imageUrls.slice(0, 3);
    const signature = JSON.stringify([imageUrls, thumbnailUrls]);
    if (existing?.dataset.signature === signature) {
      syncFeedItemImageState(item);
      return;
    }

    const container = existing || document.createElement("div");
    container.className = "better-feed-fallback-images";
    container.dataset.signature = signature;
    container.dataset.visibleCount = String(visibleImages.length);
    container.innerHTML = visibleImages.map((url, index) => {
      const thumbnailUrl = isSafeCommentImageUrl(thumbnailUrls[index]) ? thumbnailUrls[index] : url;
      const remainingCount = index === visibleImages.length - 1 && imageUrls.length > visibleImages.length
        ? imageUrls.length - visibleImages.length + 1
        : 0;
      return `
        <span class="better-feed-fallback-image-wrap">
          <img class="better-feed-fallback-image" src="${escapeHtml(thumbnailUrl)}" alt="帖子图片 ${escapeHtml(index + 1)}" loading="lazy">
          ${remainingCount > 0 ? `<span class="better-feed-fallback-more">+${escapeHtml(remainingCount)}</span>` : ""}
        </span>
      `;
    }).join("");

    if (!existing) {
      const bottomLine = item.querySelector(".bbs-content__bottom-line");
      if (bottomLine) {
        bottomLine.insertAdjacentElement("beforebegin", container);
      } else {
        item.appendChild(container);
      }
    }

    container.querySelectorAll("img").forEach((image) => {
      image.addEventListener("load", () => scheduleRowHeightSync(item.closest(`.${ROW_CLASS}`)), { once: true });
      image.addEventListener("error", () => scheduleRowHeightSync(item.closest(`.${ROW_CLASS}`)), { once: true });
    });
    syncFeedItemImageState(item);
    scheduleRowHeightSync(item.closest(`.${ROW_CLASS}`));
  }

  function updateFeedItemFallbackImages(linkId, detail) {
    const id = String(linkId);
    if (!id) {
      return;
    }
    // 增强时已写入 data-bxh-link-id，这里精确查找对应帖子，避免每次缓存更新全量扫描（原为 O(N)）。
    document.querySelectorAll(`[data-bxh-link-id="${id}"]`).forEach((item) => {
      ensureFeedItemFallbackImages(item, detail);
    });
  }

  function enhanceFeedItem(item) {
    if (item.closest(`.${ROW_CLASS}`)) {
      ensureFeedItemUserLevel(item);
      normalizeNativeFeedImageLayout(item);
      ensureFeedItemFallbackImages(item, commentCache.get(getLinkIdFromItem(item))?.linkDetail);
      return;
    }

    if (item.dataset.bxhDuplicateLinkId) {
      return;
    }

    const linkId = getLinkIdFromItem(item);
    if (!linkId) {
      return;
    }

    if (shouldHideBxhFeedDuplicate(item, linkId)) {
      hideBxhFeedDuplicateItem(item, linkId);
      return;
    }

    if (document.documentElement.classList.contains(HOME_LAYOUT_CLASS)) {
      markBxhFeedDedupeSeen(linkId);
    }

    item.dataset.bxhLinkId = linkId;
    bindFeedItemActions(item, linkId);
    ensureAiSummaryButton(item);
    ensureFeedItemUserLevel(item);
    setFeedItemPublishTime(item, commentCache.get(linkId)?.linkCreateAt);

    const searchResultRow = item.parentElement?.classList.contains("search-result__link")
      ? item.parentElement
      : null;
    const row = searchResultRow || document.createElement("div");
    row.classList.add(ROW_CLASS);

    const preview = document.createElement("aside");
    preview.className = PREVIEW_CLASS;
    preview.dataset.linkId = linkId;
    preview.dataset.commentCount = getCommentCountFromItem(item);

    if (!searchResultRow) {
      item.parentNode.insertBefore(row, item);
      row.appendChild(item);
    }
    row.appendChild(preview);
    applyFeedItemKeywordFilter(row, item);
    renderPreview(preview, null);
    normalizeNativeFeedImageLayout(item);
    observeRowHeight(row, item);
    observePreview(preview);
    ensureFeedItemFallbackImages(item, commentCache.get(linkId)?.linkDetail);
  }

  function enhanceFeed() {
    // 只增强尚未处理的新帖子；已增强项由各自的事件/缓存回调增量更新。
    // 原实现每次都对全部帖子 forEach 并 refreshFeedItemFilters，开销随已加载帖子数 O(N) 增长，是越用越卡的主因。
    document.querySelectorAll(FEED_ITEM_SELECTOR).forEach((item) => {
      if (item.closest(`.${ROW_CLASS}`) || item.dataset.bxhDuplicateLinkId) {
        return;
      }
      enhanceFeedItem(item);
    });
    ensureBxhFeedNotAllHidden();
  }

  function refreshFeedItemFilters() {
    document.querySelectorAll(`.${ROW_CLASS}`).forEach((row) => {
      applyFeedItemKeywordFilter(row, getRowFeedItem(row));
    });
    refreshTopicEntryFilters();
  }

  function getTopMenuMountPoint() {
    return document.querySelector(".hb-view-header .view-header__right")
      || document.querySelector(".hb-view-header .hb-layout-main__container--main")
      || null;
  }

  function setTopMenuOpen(topMenu, isOpen) {
    topMenu.classList.toggle(TOP_MENU_OPEN_CLASS, isOpen);
    topMenu.querySelector(`.${TOP_MENU_TOGGLE_CLASS}`)?.setAttribute("aria-expanded", String(isOpen));
  }

  function closeTopMenus() {
    document.querySelectorAll(`.${TOP_MENU_CLASS}.${TOP_MENU_OPEN_CLASS}`).forEach((topMenu) => {
      setTopMenuOpen(topMenu, false);
    });
  }

  function bindTopMenuOutsideClick() {
    if (topMenuOutsideClickBound) {
      return;
    }

    topMenuOutsideClickBound = true;
    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest(`.${TOP_MENU_CLASS}`)) {
        return;
      }

      if (event.target instanceof Element && (
        event.target.closest(`.${SETTINGS_ENTRY_CLASS}`)
        || event.target.closest(`.${SETTINGS_PANEL_CLASS}`)
      )) {
        return;
      }

      closeTopMenus();
      closeSettingsPanel();
    });
  }

  function ensureTopMenuParts(topMenu) {
    let toggle = topMenu.querySelector(`.${TOP_MENU_TOGGLE_CLASS}`);
    if (!toggle) {
      toggle = document.createElement("button");
      toggle.className = TOP_MENU_TOGGLE_CLASS;
      toggle.type = "button";
      toggle.title = "展开菜单";
      toggle.setAttribute("aria-label", "展开菜单");
      toggle.setAttribute("aria-expanded", "false");
      toggle.innerHTML = '<i class="hb-icon heybox-common_list2_line_24x24"></i>';
      toggle.addEventListener("click", (event) => {
        event.stopPropagation();
        setTopMenuOpen(topMenu, !topMenu.classList.contains(TOP_MENU_OPEN_CLASS));
      });
      topMenu.appendChild(toggle);
    }

    let panel = topMenu.querySelector(`.${TOP_MENU_PANEL_CLASS}`);
    if (!panel) {
      panel = document.createElement("div");
      panel.className = TOP_MENU_PANEL_CLASS;
      panel.addEventListener("click", (event) => {
        event.stopPropagation();
      });
      topMenu.appendChild(panel);
    }

    bindTopMenuOutsideClick();
    return panel;
  }

  function removeDuplicateTopMenus(activeTopMenu) {
    document.querySelectorAll(`.${TOP_MENU_CLASS}`).forEach((topMenu) => {
      if (topMenu !== activeTopMenu) {
        topMenu.remove();
      }
    });
  }

  function findLeftMenu() {
    const menus = Array.from(document.querySelectorAll(".hb-websit__left-section"));
    return menus.find((menu) => !menu.closest(`.${TOP_MENU_CLASS}`)) || menus[0] || null;
  }

  function moveLeftMenuToTop() {
    const leftMenu = findLeftMenu();
    const mountPoint = getTopMenuMountPoint();

    if (!leftMenu || !mountPoint) {
      return;
    }

    if (!leftMenuOriginalPosition) {
      leftMenuOriginalPosition = {
        parent: leftMenu.parentElement,
        nextSibling: leftMenu.nextSibling
      };
    }

    let topMenu = mountPoint.querySelector(`.${TOP_MENU_CLASS}`);
    if (!topMenu) {
      topMenu = document.createElement("div");
      topMenu.className = TOP_MENU_CLASS;
      mountPoint.insertBefore(topMenu, mountPoint.firstChild);
    }

    const panel = ensureTopMenuParts(topMenu);
    if (leftMenu.parentElement !== panel) {
      panel.appendChild(leftMenu);
    }

    removeDuplicateTopMenus(topMenu);
  }

  function restoreLeftMenu() {
    const leftMenu = document.querySelector(`.${TOP_MENU_CLASS} .hb-websit__left-section`);

    closeTopMenus();

    if (leftMenu && leftMenuOriginalPosition?.parent?.isConnected) {
      leftMenuOriginalPosition.parent.insertBefore(
        leftMenu,
        leftMenuOriginalPosition.nextSibling?.isConnected ? leftMenuOriginalPosition.nextSibling : null
      );
    }

    removeDuplicateTopMenus(null);
  }

  function removeFavoriteEntry() {
    document.querySelectorAll(`.${FAVORITE_ENTRY_CLASS}`).forEach((entry) => {
      entry.remove();
    });
    removeFavoritePopover();
    removeBrowseHistoryEntry();
  }

  function removeHeaderSearch() {
    document.querySelectorAll(`.${HEADER_SEARCH_CLASS}`).forEach((entry) => {
      entry.remove();
    });
  }

  function removeSettingsEntry() {
    document.querySelectorAll(`.${SETTINGS_ENTRY_CLASS}`).forEach((entry) => {
      entry.remove();
    });
    removeHeaderSearch();
    removeHeaderMessage();
    document.querySelector(`.${SETTINGS_PANEL_CLASS}`)?.remove();
  }

