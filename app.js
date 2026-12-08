(() => {
  'use strict';

  const LINEUP = window.FESTIVAL_LINEUP;

  // DOM references
  const pageTitleEl = document.getElementById('pageTitle');
  const dayTabsEl = document.getElementById('dayTabs');
  const dayPillEl = document.getElementById('dayPillIndicator');
  const dayButtons = Array.from(document.querySelectorAll('.day-tab'));
  const wheelViewport = document.getElementById('wheelViewport');
  const wheelArcCircle = document.getElementById('wheelArcCircle');
  const wheelItemsLayer = document.getElementById('wheelItemsLayer');
  const bottomNav = document.getElementById('bottomNav');
  const navItems = Array.from(document.querySelectorAll('.nav-item'));
  const views = {
    lineup: document.getElementById('viewLineup'),
    map: document.getElementById('viewMap'),
    plan: document.getElementById('viewPlan')
  };
  const planListEl = document.getElementById('planList');
  const planBadgeEl = document.getElementById('planBadge');
  const toastEl = document.getElementById('toast');
  const moreBtn = document.getElementById('moreBtn');

  // App state
  let currentDay = 'sat';
  let currentView = 'lineup';
  let artists = LINEUP[currentDay].artists;
  const remindedIds = new Set();

  // Wheel physics state (in continuous item-index units)
  let scrollPos = LINEUP[currentDay].defaultIndex;
  let targetPos = scrollPos;
  let velocity = 0;
  let isDragging = false;
  let hasMovedDuringDrag = false;
  let activePointerId = null;
  let pointerDownItemIndex = -1;
  let pointerDownY = 0;
  let lastPointerY = 0;
  let lastPointerTime = 0;
  let wheelSnapTimer = null;
  let toastTimer = null;

  // Geometry metrics (recomputed on resize)
  const geo = {
    width: 393,
    height: 650,
    radius: 445,
    cx: 486,
    cy: 325,
    angleStep: 0.262, // ~15 degrees per artist slot
    arcLeftX: 41,
    rowWidth: 324
  };

  // Cached DOM nodes per rendered artist item
  let itemNodes = [];

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpColor(rgbA, rgbB, t) {
    const r = Math.round(lerp(rgbA[0], rgbB[0], t));
    const g = Math.round(lerp(rgbA[1], rgbB[1], t));
    const b = Math.round(lerp(rgbA[2], rgbB[2], t));
    return `rgb(${r}, ${g}, ${b})`;
  }

  function createFallbackSvg(name, accent) {
    const initials = name
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180">
      <defs>
        <radialGradient id="g" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.95"/>
          <stop offset="100%" stop-color="#1A1B20"/>
        </radialGradient>
      </defs>
      <rect width="180" height="180" fill="url(#g)"/>
      <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle"
            font-family="Inter, sans-serif" font-size="46" font-weight="700" fill="rgba(255,255,255,0.88)">${initials}</text>
    </svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('visible');
    }, 2000);
  }

  // -------------------------------------------------------------------------
  // Geometry & SVG Arc Setup
  // -------------------------------------------------------------------------

  function updateGeometry() {
    const rect = wheelViewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    geo.width = rect.width;
    geo.height = rect.height;

    // Scale radius harmoniously to viewport size
    geo.arcLeftX = Math.max(32, Math.round(rect.width * 0.102));
    geo.radius = clamp(Math.round(rect.height * 0.8), 440, 540);
    geo.cx = geo.arcLeftX + geo.radius;
    geo.cy = Math.round(rect.height * 0.5);

    // Keep generous vertical spacing (~122-132px near center) so adjacent items never overlap
    const desiredStepPx = clamp(rect.height * 0.21, 118, 134);
    geo.angleStep = Math.asin(clamp(desiredStepPx / geo.radius, 0.21, 0.31));

    // Pill card extends neatly to ~18px from right edge
    geo.rowWidth = Math.max(256, rect.width - geo.arcLeftX - 34);

    // Update SVG track circle
    wheelArcCircle.setAttribute('cx', String(geo.cx));
    wheelArcCircle.setAttribute('cy', String(geo.cy));
    wheelArcCircle.setAttribute('r', String(geo.radius));

    // Apply responsive row width to existing items
    for (const node of itemNodes) {
      node.row.style.width = `${geo.rowWidth}px`;
    }
  }

  // -------------------------------------------------------------------------
  // Render Lineup Items
  // -------------------------------------------------------------------------

  function bellIconSvg(isReminded) {
    if (isReminded) {
      return `<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
        <path d="M13.73 21a2 2 0 0 1-3.46 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    }
    return `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
    </svg>`;
  }

  function buildWheelItems() {
    wheelItemsLayer.innerHTML = '';
    itemNodes = [];

    artists.forEach((artist, index) => {
      const el = document.createElement('div');
      el.className = 'wheel-item';
      el.setAttribute('role', 'option');
      el.dataset.index = String(index);

      const dot = document.createElement('span');
      dot.className = 'wheel-dot';

      const row = document.createElement('div');
      row.className = 'wheel-row';
      row.style.width = `${geo.rowWidth}px`;

      const cardBg = document.createElement('div');
      cardBg.className = 'wheel-card-bg';

      const avatarWrap = document.createElement('div');
      avatarWrap.className = 'wheel-avatar-wrap';

      const img = document.createElement('img');
      img.className = 'wheel-avatar-img';
      img.src = artist.image;
      img.alt = artist.name;
      img.draggable = false;
      img.loading = 'eager';
      img.onerror = () => {
        img.onerror = null;
        img.src = createFallbackSvg(artist.name, artist.accent || '#EC6827');
      };
      avatarWrap.appendChild(img);

      const meta = document.createElement('div');
      meta.className = 'wheel-meta';

      const nameEl = document.createElement('div');
      nameEl.className = 'wheel-artist';
      nameEl.textContent = artist.name;

      const subEl = document.createElement('div');
      subEl.className = 'wheel-sub';
      subEl.textContent = `${artist.time} · ${artist.stage}`;

      meta.appendChild(nameEl);
      meta.appendChild(subEl);

      const bellBtn = document.createElement('button');
      bellBtn.className = 'wheel-bell-btn';
      bellBtn.type = 'button';
      const isReminded = remindedIds.has(artist.id);
      bellBtn.setAttribute(
        'aria-label',
        isReminded ? `Remove reminder for ${artist.name}` : `Set reminder for ${artist.name}`
      );
      bellBtn.setAttribute('aria-pressed', String(isReminded));
      bellBtn.classList.toggle('reminded', isReminded);
      bellBtn.innerHTML = bellIconSvg(isReminded);

      bellBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleReminder(artist, bellBtn);
      });

      row.appendChild(cardBg);
      row.appendChild(avatarWrap);
      row.appendChild(meta);
      row.appendChild(bellBtn);

      el.appendChild(dot);
      el.appendChild(row);

      // Tapping an off-center artist smoothly rotates it to the active slot
      el.addEventListener('click', () => {
        if (hasMovedDuringDrag) return;
        const nearest = Math.round(scrollPos);
        if (index !== nearest) {
          velocity = 0;
          targetPos = index;
        }
      });

      wheelItemsLayer.appendChild(el);

      itemNodes.push({
        artist,
        index,
        el,
        dot,
        row,
        cardBg,
        avatarWrap,
        img,
        nameEl,
        subEl,
        bellBtn
      });
    });
  }

  // -------------------------------------------------------------------------
  // Continuous Radial Layout & Animation Loop (60fps)
  // -------------------------------------------------------------------------

  const COLOR_DOT_INACTIVE = [184, 188, 198];
  const COLOR_DOT_ACTIVE = [236, 104, 39];
  const COLOR_SUB_INACTIVE = [124, 129, 140];
  const COLOR_SUB_ACTIVE = [236, 104, 39];

  function renderWheelFrame() {
    const maxAngle = Math.PI * 0.44; // Hide items wrapped far off-screen

    for (let i = 0; i < itemNodes.length; i++) {
      const node = itemNodes[i];
      const delta = i - scrollPos; // 0 = centered active item
      const absDelta = Math.abs(delta);
      const theta = delta * geo.angleStep;

      if (Math.abs(theta) > maxAngle) {
        node.el.style.visibility = 'hidden';
        continue;
      }
      node.el.style.visibility = 'visible';

      // Position along the left side of the circle centered to the right
      const x = geo.cx - geo.radius * Math.cos(theta);
      const y = geo.cy + geo.radius * Math.sin(theta);

      // Radial rotation pointing toward the circle center on the right:
      // Above center (theta < 0) tilts downward-right (+deg)
      // Below center (theta > 0) tilts upward-right (-deg)
      const deg = (-theta * 180) / Math.PI;

      // Focus factor: 1.0 at exact center, smoothly easing to 0 by ~0.72 items away
      const rawFocus = clamp(1 - absDelta / 0.72, 0, 1);
      const focus = rawFocus * rawFocus * (3 - 2 * rawFocus); // smoothstep

      // Subtle fade near top & bottom edges
      const edgeFade = clamp(1 - Math.max(0, absDelta - 1.85) / 1.45, 0, 1);

      // Transform the radial item container
      node.el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${deg.toFixed(2)}deg)`;
      node.el.style.opacity = edgeFade.toFixed(3);
      node.el.style.zIndex = String(10 + Math.round(focus * 20));
      node.el.setAttribute('aria-selected', focus > 0.7 ? 'true' : 'false');

      // Arc dot morph: tiny gray dot -> vibrant orange dot
      const dotScale = lerp(0.46, 1.12, focus);
      node.dot.style.transform = `translate(-50%, -50%) scale(${dotScale.toFixed(3)})`;
      node.dot.style.backgroundColor = lerpColor(COLOR_DOT_INACTIVE, COLOR_DOT_ACTIVE, focus);
      node.dot.style.boxShadow =
        focus > 0.15
          ? `0 0 0 ${(focus * 5).toFixed(1)}px rgba(236, 104, 39, ${(focus * 0.16).toFixed(3)})`
          : 'none';

      // White pill card background
      const cardScaleX = lerp(0.86, 1, focus);
      const cardShiftX = lerp(-12, 0, focus);
      node.cardBg.style.opacity = focus.toFixed(3);
      node.cardBg.style.transform = `translate3d(${cardShiftX.toFixed(2)}px, 0, 0) scaleX(${cardScaleX.toFixed(3)})`;

      // Circular avatar: smooth grayscale -> vivid color + gentle scale pop
      const avatarScale = lerp(0.95, 1.04, focus);
      const grayPct = Math.round((1 - focus) * 100);
      const contrastPct = Math.round(lerp(106, 102, focus));
      node.avatarWrap.style.transform = `scale(${avatarScale.toFixed(3)})`;
      node.img.style.filter = `grayscale(${grayPct}%) contrast(${contrastPct}%)`;

      // Subtitle text & color interpolation
      if (node.artist.highlightSub) {
        node.subEl.textContent =
          focus > 0.52 ? node.artist.highlightSub : `${node.artist.time} · ${node.artist.stage}`;
      }
      node.subEl.style.color = lerpColor(COLOR_SUB_INACTIVE, COLOR_SUB_ACTIVE, focus);

      // Bell button reveal
      const bellScale = lerp(0.72, 1, focus);
      node.bellBtn.style.opacity = focus.toFixed(3);
      node.bellBtn.style.transform = `scale(${bellScale.toFixed(3)})`;
      node.bellBtn.style.pointerEvents = focus > 0.45 ? 'auto' : 'none';
    }
  }

  function tick() {
    const maxIndex = Math.max(0, artists.length - 1);

    if (!isDragging) {
      // Apply inertial coasting velocity if user flicked
      if (Math.abs(velocity) > 0.0005) {
        scrollPos += velocity;
        velocity *= 0.91;

        // Soft rubber-band resistance at boundaries
        if (scrollPos < 0 || scrollPos > maxIndex) {
          velocity *= 0.55;
        }

        // Once velocity slows down enough, lock onto nearest artist
        if (Math.abs(velocity) < 0.018) {
          targetPos = clamp(Math.round(scrollPos), 0, maxIndex);
          velocity = 0;
        } else {
          targetPos = clamp(Math.round(scrollPos + velocity * 7), 0, maxIndex);
        }
      } else {
        // Spring settle smoothly to targetPos
        const diff = targetPos - scrollPos;
        if (Math.abs(diff) > 0.0004) {
          scrollPos += diff * 0.16;
        } else {
          scrollPos = targetPos;
        }
      }
    }

    renderWheelFrame();
    requestAnimationFrame(tick);
  }

  // -------------------------------------------------------------------------
  // Pointer (Touch & Mouse Drag) + Wheel + Keyboard Interactions
  // -------------------------------------------------------------------------

  function pixelsPerItem() {
    return Math.max(84, geo.radius * Math.sin(geo.angleStep));
  }

  function applyRubberBand(pos, min, max) {
    if (pos < min) return min + (pos - min) * 0.32;
    if (pos > max) return max + (pos - max) * 0.32;
    return pos;
  }

  wheelViewport.addEventListener('pointerdown', (e) => {
    // Ignore direct clicks on bell button so it fires cleanly
    if (e.target.closest('.wheel-bell-btn')) return;

    const itemEl = e.target.closest('.wheel-item');
    pointerDownItemIndex = itemEl ? Number(itemEl.dataset.index) : -1;

    isDragging = true;
    hasMovedDuringDrag = false;
    activePointerId = e.pointerId;
    pointerDownY = e.clientY;
    lastPointerY = e.clientY;
    lastPointerTime = performance.now();
    velocity = 0;

    wheelViewport.classList.add('is-dragging');
  });

  wheelViewport.addEventListener('pointermove', (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;

    const now = performance.now();
    const dy = e.clientY - lastPointerY;
    const totalMove = Math.abs(e.clientY - pointerDownY);
    const dt = Math.max(8, now - lastPointerTime);

    if (!hasMovedDuringDrag && totalMove > 4) {
      hasMovedDuringDrag = true;
      try {
        wheelViewport.setPointerCapture(e.pointerId);
      } catch (_) {}
    }

    if (!hasMovedDuringDrag) return;

    const pxStep = pixelsPerItem();
    const deltaItems = -dy / pxStep; // Dragging up advances forward through lineup
    const maxIndex = Math.max(0, artists.length - 1);

    // Apply soft damping if pulling past ends
    const outOfBounds = (scrollPos < 0 && deltaItems < 0) || (scrollPos > maxIndex && deltaItems > 0);
    scrollPos += outOfBounds ? deltaItems * 0.32 : deltaItems;
    scrollPos = clamp(scrollPos, -0.55, maxIndex + 0.55);

    // Track instantaneous velocity in items per 16ms frame
    const instantVelocity = (deltaItems / dt) * 16;
    velocity = lerp(velocity, instantVelocity, 0.45);

    lastPointerY = e.clientY;
    lastPointerTime = now;
  });

  function endDrag(e) {
    if (!isDragging || e.pointerId !== activePointerId) return;

    isDragging = false;
    activePointerId = null;
    wheelViewport.classList.remove('is-dragging');

    const maxIndex = Math.max(0, artists.length - 1);

    if (!hasMovedDuringDrag && pointerDownItemIndex >= 0) {
      // Clean tap on an artist along the arc -> smoothly rotate it to center
      velocity = 0;
      targetPos = clamp(pointerDownItemIndex, 0, maxIndex);
    } else {
      // If pointer rested before lifting, zero out stale velocity
      if (performance.now() - lastPointerTime > 90) {
        velocity = 0;
      }
      const projected = scrollPos + velocity * 9;
      targetPos = clamp(Math.round(projected), 0, maxIndex);
    }

    pointerDownItemIndex = -1;

    // Clear click guard after current event turn
    setTimeout(() => {
      hasMovedDuringDrag = false;
    }, 0);
  }

  wheelViewport.addEventListener('pointerup', endDrag);
  wheelViewport.addEventListener('pointercancel', endDrag);

  // Mouse wheel & trackpad scrolling
  wheelViewport.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const maxIndex = Math.max(0, artists.length - 1);
      const pxStep = pixelsPerItem() * 1.15;
      const deltaItems = e.deltaY / pxStep;

      velocity = 0;
      const next = applyRubberBand(scrollPos + deltaItems, 0, maxIndex);
      scrollPos = clamp(next, -0.4, maxIndex + 0.4);
      targetPos = clamp(Math.round(scrollPos), 0, maxIndex);

      clearTimeout(wheelSnapTimer);
      wheelSnapTimer = setTimeout(() => {
        targetPos = clamp(Math.round(scrollPos), 0, maxIndex);
      }, 110);
    },
    { passive: false }
  );

  // Keyboard navigation
  window.addEventListener('keydown', (e) => {
    if (currentView !== 'lineup') return;
    const maxIndex = Math.max(0, artists.length - 1);
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      velocity = 0;
      targetPos = clamp(Math.round(targetPos) + 1, 0, maxIndex);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      velocity = 0;
      targetPos = clamp(Math.round(targetPos) - 1, 0, maxIndex);
    }
  });

  // -------------------------------------------------------------------------
  // Day Tabs & Sliding Indicator
  // -------------------------------------------------------------------------

  function positionDayPill(animate = true) {
    const activeBtn = dayTabsEl.querySelector('.day-tab.active');
    if (!activeBtn) return;
    if (!animate) {
      dayPillEl.style.transition = 'none';
    }
    dayPillEl.style.width = `${activeBtn.offsetWidth}px`;
    dayPillEl.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
    if (!animate) {
      void dayPillEl.offsetWidth;
      dayPillEl.style.transition = '';
    }
  }

  function switchDay(dayKey) {
    if (dayKey === currentDay || !LINEUP[dayKey]) return;
    currentDay = dayKey;

    dayButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.day === dayKey);
    });
    positionDayPill(true);

    // Smoothly swap lineup wheel items
    wheelItemsLayer.classList.remove('switched');
    wheelItemsLayer.classList.add('switching');

    setTimeout(() => {
      artists = LINEUP[dayKey].artists;
      scrollPos = LINEUP[dayKey].defaultIndex;
      targetPos = scrollPos;
      velocity = 0;
      buildWheelItems();
      renderWheelFrame();

      wheelItemsLayer.classList.remove('switching');
      wheelItemsLayer.classList.add('switched');
    }, 150);
  }

  dayButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchDay(btn.dataset.day));
  });

  // -------------------------------------------------------------------------
  // Reminders & My Plan
  // -------------------------------------------------------------------------

  function toggleReminder(artist, btnEl) {
    const isNowReminded = !remindedIds.has(artist.id);
    if (isNowReminded) {
      remindedIds.add(artist.id);
      showToast(`Reminder set for ${artist.name}`);
    } else {
      remindedIds.delete(artist.id);
      showToast(`Removed ${artist.name} from My plan`);
    }

    btnEl.classList.toggle('reminded', isNowReminded);
    btnEl.setAttribute('aria-pressed', String(isNowReminded));
    btnEl.setAttribute(
      'aria-label',
      isNowReminded ? `Remove reminder for ${artist.name}` : `Set reminder for ${artist.name}`
    );
    btnEl.innerHTML = bellIconSvg(isNowReminded);
    btnEl.classList.remove('ringing');
    void btnEl.offsetWidth;
    btnEl.classList.add('ringing');

    updatePlanBadge();
    if (currentView === 'plan') {
      renderPlanView();
    }
  }

  function updatePlanBadge() {
    const count = remindedIds.size;
    planBadgeEl.textContent = String(count);
    planBadgeEl.hidden = count === 0;
  }

  function findArtistById(id) {
    for (const dayKey of Object.keys(LINEUP)) {
      const found = LINEUP[dayKey].artists.find((a) => a.id === id);
      if (found) return { ...found, dayLabel: LINEUP[dayKey].label };
    }
    return null;
  }

  function renderPlanView() {
    planListEl.innerHTML = '';
    if (remindedIds.size === 0) {
      planListEl.innerHTML = `
        <div class="plan-empty">
          <strong>No sets saved yet</strong>
          <span>Tap the bell icon on any centered artist in Lineup to get a reminder before they start.</span>
        </div>
      `;
      return;
    }

    for (const id of remindedIds) {
      const item = findArtistById(id);
      if (!item) continue;

      const card = document.createElement('div');
      card.className = 'plan-card';
      card.innerHTML = `
        <img class="plan-avatar" src="${item.image}" alt="${item.name}" />
        <div class="plan-info">
          <div class="plan-artist">${item.name}</div>
          <div class="plan-meta">${item.dayLabel} · ${item.time} · ${item.stage}</div>
        </div>
        <button class="plan-remove" type="button" aria-label="Remove ${item.name}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </button>
      `;

      const img = card.querySelector('.plan-avatar');
      img.onerror = () => {
        img.onerror = null;
        img.src = createFallbackSvg(item.name, item.accent || '#EC6827');
      };

      card.querySelector('.plan-remove').addEventListener('click', () => {
        remindedIds.delete(id);
        updatePlanBadge();
        renderPlanView();
        // Sync bell state in wheel if visible
        const node = itemNodes.find((n) => n.artist.id === id);
        if (node) {
          node.bellBtn.classList.remove('reminded');
          node.bellBtn.innerHTML = bellIconSvg(false);
        }
      });

      planListEl.appendChild(card);
    }
  }

  // -------------------------------------------------------------------------
  // Bottom Navigation & Map Shortcuts
  // -------------------------------------------------------------------------

  function switchView(viewName) {
    if (viewName === currentView || !views[viewName]) return;
    currentView = viewName;

    navItems.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    Object.entries(views).forEach(([key, el]) => {
      el.classList.toggle('active', key === viewName);
    });

    const titles = { lineup: 'Lineup', map: 'Festival Map', plan: 'My plan' };
    pageTitleEl.textContent = titles[viewName];
    dayTabsEl.classList.toggle('hidden', viewName !== 'lineup');

    if (viewName === 'plan') {
      renderPlanView();
    }
  }

  navItems.forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Tap stage in Map view -> jump back to Lineup and focus an artist at that stage
  document.querySelectorAll('.map-zone').forEach((zone) => {
    zone.addEventListener('click', () => {
      const stage = zone.dataset.stage;
      switchView('lineup');
      const idx = artists.findIndex((a) => a.stage === stage);
      if (idx >= 0) {
        velocity = 0;
        targetPos = idx;
        showToast(`Showing ${stage} stage`);
      }
    });
  });

  moreBtn.addEventListener('click', () => {
    if (currentView !== 'lineup') {
      switchView('lineup');
      return;
    }
    // Quick action: jump back to live / featured artist
    velocity = 0;
    targetPos = LINEUP[currentDay].defaultIndex;
    showToast(`Jumped to featured set`);
  });

  // -------------------------------------------------------------------------
  // Initialization
  // -------------------------------------------------------------------------

  function init() {
    updateGeometry();
    positionDayPill(false);
    buildWheelItems();
    renderWheelFrame();
    updatePlanBadge();
    requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => {
    updateGeometry();
    positionDayPill(false);
  });

  init();
})();
