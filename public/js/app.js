/* ============================================================
   ISLAND NUTRITION - FRONTEND JAVASCRIPT
   ============================================================ */

// ===== SECURITY & FORMATTING HELPERS =====
function escHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHexColor(val, fallback = '#10b981') {
  if (!val || typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(trimmed) ? trimmed : fallback;
}

// ===== THEME CONTROLLER =====
const THEME_STORAGE_KEY = 'in_theme_v2';

function getCurrentTheme() {
  try {
    if (localStorage.getItem('in_theme') !== null) {
      localStorage.removeItem('in_theme');
    }
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch (e) {}
  return 'dark';
}

function applyTheme(theme, save = true) {
  document.documentElement.setAttribute('data-theme', theme);
  if (save) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (e) {}
  }

  // Update theme toggle buttons and icons
  const isDark = theme === 'dark';
  const sunIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
  const moonIcon = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

  document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
    btn.setAttribute('aria-label', isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme');
    btn.setAttribute('title', isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme');
    const icon = btn.querySelector('.theme-toggle-icon');
    if (icon) {
      icon.innerHTML = isDark ? sunIcon : moonIcon;
    }
  });

  // Update dynamic theme logos
  const logoBlack = '/assets/images/island-logo-black.png';
  const logoWhite = '/assets/images/island-logo-white.png';

  document.querySelectorAll('.theme-logo').forEach(img => {
    if (img.classList.contains('logo-dark-variant')) {
      img.src = logoBlack;
    } else if (img.classList.contains('logo-white-variant')) {
      img.src = logoWhite;
    } else {
      img.src = isDark ? logoWhite : logoBlack;
    }
  });

  // Update mobile browser chrome status bar color
  try {
    let metaTheme = document.querySelector('meta[name="theme-color"]');
    if (!metaTheme) {
      metaTheme = document.createElement('meta');
      metaTheme.name = 'theme-color';
      document.head.appendChild(metaTheme);
    }
    metaTheme.content = isDark ? '#070709' : '#ffffff';
  } catch (e) {}
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || getCurrentTheme();
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next, true);
}

function initTheme() {
  const current = getCurrentTheme();
  applyTheme(current, false);

  document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
    btn.removeEventListener('click', toggleTheme);
    btn.addEventListener('click', toggleTheme);
  });
}

// Immediate initial run to prevent flash
try {
  applyTheme(getCurrentTheme(), false);
} catch (e) {}

// ===== INITIALIZE COMMON UI =====
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initNavbar();
  initNavSearch();
  initSiteSettings();
  initDynamicStats();
  initContactPrefill();
  initScrollAnimations();
  initBackToTop();
});

async function initDynamicStats() {
  const prodStatEls = document.querySelectorAll('[data-dynamic-stat="products"]');
  const catStatEls = document.querySelectorAll('[data-dynamic-stat="categories"]');
  if (!prodStatEls.length && !catStatEls.length) return;
  try {
    const [prods, cats] = await Promise.all([
      prodStatEls.length ? api('/api/products') : Promise.resolve(null),
      catStatEls.length ? api('/api/categories') : Promise.resolve(null)
    ]);
    if (Array.isArray(prods) && prods.length > 0) {
      prodStatEls.forEach(el => { el.textContent = String(prods.length); });
    }
    if (Array.isArray(cats) && cats.length > 0) {
      catStatEls.forEach(el => { el.textContent = String(cats.length); });
    }
  } catch (_) {}
}

function initContactPrefill() {
  const form = document.getElementById('contact-form');
  if (!form) return;
  const params = new URLSearchParams(window.location.search);
  const productName = (params.get('product') || '').trim();
  if (!productName) return;
  const topicSel = document.getElementById('contact-topic');
  const msgEl = document.getElementById('contact-message');
  if (topicSel) topicSel.value = 'Product Information';
  if (msgEl && !msgEl.value.trim()) {
    msgEl.value = `Hello Island Nutrition team, I would like more information about ${productName}.`;
  }
}

function initNavbar() {
  const navbar = document.querySelector('.navbar');
  const navToggle = document.querySelector('.nav-toggle');
  const navLinks = document.querySelector('.nav-links');

  // Scroll effect (throttled with rAF for 60fps scrolling). Keep subpage navbars solid at all times.
  if (navbar) {
    const isHeroPage = document.body.classList.contains('home-video-hero');
    let scrollTicking = false;
    const syncNavScroll = () => {
      if (!isHeroPage || window.scrollY > 50) {
        navbar.classList.add('scrolled');
      } else {
        navbar.classList.remove('scrolled');
      }
    };
    window.addEventListener('scroll', () => {
      if (!scrollTicking) {
        scrollTicking = true;
        window.requestAnimationFrame(() => {
          syncNavScroll();
          scrollTicking = false;
        });
      }
    }, { passive: true });
    syncNavScroll();
  }

  // Mobile toggle
  if (navToggle && navLinks) {
    navToggle.setAttribute('aria-expanded', 'false');
    const toggleMenu = (open) => {
      const isOpen = open !== undefined ? open : !navLinks.classList.contains('open');
      navToggle.classList.toggle('active', isOpen);
      navToggle.setAttribute('aria-expanded', String(isOpen));
      navLinks.classList.toggle('open', isOpen);
      document.body.style.overflow = isOpen ? 'hidden' : '';
      document.body.classList.toggle('menu-open', isOpen);
    };

    navToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMenu();
    });

    // Close on link click
    navLinks.querySelectorAll('.nav-link').forEach(link => {
      link.addEventListener('click', () => {
        toggleMenu(false);
      });
    });

    // Close on backdrop click (clicking empty space in fullscreen mobile nav)
    navLinks.addEventListener('click', (e) => {
      if (e.target === navLinks) {
        toggleMenu(false);
      }
    });

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && navLinks.classList.contains('open')) {
        toggleMenu(false);
      }
    });

    // Reset when resizing back to desktop
    window.addEventListener('resize', () => {
      if (window.innerWidth > 992 && navLinks.classList.contains('open')) {
        toggleMenu(false);
      }
    });
  }

  // Active link
  const currentPath = window.location.pathname;
  document.querySelectorAll('.nav-link').forEach(link => {
    const href = link.getAttribute('href');
    if (href === currentPath || (href !== '/' && currentPath.startsWith(href))) {
      link.classList.add('active');
    }
  });
}

// ===== DYNAMIC SITE SETTINGS (Footer & Contact Wiring) =====
function parseInstagramSetting(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let val = raw.trim();
  if (!val || val === '#') return null;

  const urlMatch = val.match(/^https?:\/\/(?:www\.)?instagram\.com\/([^/?#]+)/i);
  if (urlMatch && urlMatch[1]) {
    val = urlMatch[1];
  }
  val = val.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!val || !/^[A-Za-z0-9._]{1,60}$/.test(val)) return null;

  return {
    username: val,
    handle: `@${val}`,
    url: `https://www.instagram.com/${encodeURIComponent(val)}/`
  };
}

function parseFacebookSetting(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const val = raw.trim();
  if (!val || val === '#') return null;

  if (/^https?:\/\/(?:www\.|m\.)?(?:facebook|fb)\.com\//i.test(val)) {
    return { url: val, label: 'Facebook' };
  }
  const handle = val.replace(/^@+/, '').replace(/\/+$/, '').trim();
  if (!handle || !/^[A-Za-z0-9._-]{1,80}$/.test(handle)) return null;
  return {
    url: `https://www.facebook.com/${encodeURIComponent(handle)}/`,
    label: `Facebook (@${handle})`
  };
}

async function initSiteSettings() {
  try {
    const settings = await api('/api/settings');
    if (!settings || typeof settings !== 'object') return;

    if (settings.site_description) {
      document.querySelectorAll('.footer-brand p').forEach(el => {
        el.textContent = settings.site_description;
      });
    }

    const email = (settings.contact_email && settings.contact_email !== 'info@islandnutrition.com')
      ? settings.contact_email.trim()
      : (settings.contact_email === '' ? '' : 'info@island-nutrition.co');
    const phone = (settings.contact_phone && settings.contact_phone !== '+1 (555) 123-4567')
      ? settings.contact_phone.trim()
      : '';

    const fb = parseFacebookSetting(settings.facebook);
    const ig = parseInstagramSetting(settings.instagram);
    const isValidSocialUrl = (u) => u && u !== '#' && /^https?:\/\//i.test(u.trim());

    document.querySelectorAll('.footer-col').forEach(col => {
      const ul = col.querySelector('ul');
      if (!ul) return;

      // Render circular outlined social icons directly beneath Connect and above email
      const socialLinks = [];
      if (fb) {
        socialLinks.push(`<a href="${escHTML(fb.url)}" target="_blank" rel="noopener noreferrer" class="footer-social-circle" aria-label="${escHTML(fb.label)}" title="${escHTML(fb.label)}"><i class="fa-brands fa-facebook-f" aria-hidden="true"></i></a>`);
      }
      if (ig) {
        socialLinks.push(`<a href="${escHTML(ig.url)}" target="_blank" rel="noopener noreferrer" class="footer-social-circle" aria-label="Instagram (${escHTML(ig.handle)})" title="Instagram (${escHTML(ig.handle)})"><i class="fa-brands fa-instagram" aria-hidden="true"></i></a>`);
      }
      if (isValidSocialUrl(settings.twitter)) {
        socialLinks.push(`<a href="${escHTML(settings.twitter.trim())}" target="_blank" rel="noopener noreferrer" class="footer-social-circle" aria-label="X / Twitter" title="X / Twitter"><i class="fa-brands fa-x-twitter" aria-hidden="true"></i></a>`);
      }

      let circlesEl = col.querySelector('.footer-social-circles');
      if (socialLinks.length > 0) {
        if (!circlesEl) {
          circlesEl = document.createElement('div');
          circlesEl.className = 'footer-social-circles';
          circlesEl.setAttribute('aria-label', 'Social media');
          col.insertBefore(circlesEl, ul);
        }
        circlesEl.innerHTML = socialLinks.join('');
      } else if (circlesEl) {
        circlesEl.remove();
      }

      const items = [];
      if (email) {
        items.push(`<li><a href="mailto:${escHTML(email)}">${escHTML(email)}</a></li>`);
      }
      if (phone) {
        items.push(`<li><a href="tel:${escHTML(phone.replace(/\s+/g, ''))}">${escHTML(phone)}</a></li>`);
      }
      items.push(`<li><a href="/contact.html">Wholesale &amp; Inquiries</a></li>`);
      ul.innerHTML = items.join('');
    });
  } catch (e) {}
}

// ===== GLOBAL NAV SEARCH & SPOTLIGHT (ULTRA-CLEAN & LIGHTNING FAST) =====
let searchCatalog = [];
let searchCatalogLoaded = false;

async function preloadSearchCatalog() {
  if (searchCatalogLoaded) return;
  try {
    const data = await api('/api/products');
    if (Array.isArray(data)) {
      searchCatalog = expandProductsByFlavors(data);
      searchCatalogLoaded = true;
    }
  } catch (e) {}
}

function initNavSearch() {
  // Preload products in background for 0ms instant search
  preloadSearchCatalog();

  let backdrop = document.querySelector('.search-modal-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.className = 'search-modal-backdrop';
    backdrop.id = 'search-modal-backdrop';
    backdrop.innerHTML = `
      <div class="search-modal" role="dialog" aria-modal="true" aria-label="Search Supplements">
        <div class="search-modal-header">
          <i class="fa-solid fa-magnifying-glass search-modal-icon"></i>
          <input type="text" class="search-modal-input" id="nav-search-input" aria-label="Search supplements, categories, or flavors" placeholder="Search supplements, categories, flavors..." autocomplete="off" spellcheck="false">
          <button type="button" class="search-modal-clear" id="nav-search-clear" aria-label="Clear query" style="display:none;"><i class="fa-solid fa-xmark"></i></button>
          <button type="button" class="search-kbd" id="nav-search-close" aria-label="Close search" title="Close (Esc)">ESC</button>
        </div>
        <div class="search-modal-body" id="nav-search-results"></div>
        <div class="search-modal-footer">
          <div class="search-footer-hints">
            <span><kbd class="search-kbd">↑</kbd><kbd class="search-kbd">↓</kbd> navigate</span>
            <span><kbd class="search-kbd">↵</kbd> select</span>
            <span><kbd class="search-kbd">esc</kbd> close</span>
          </div>
          <a href="/products.html" class="search-footer-link" id="nav-search-view-all">All Products &rarr;</a>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
  }

  const input = document.getElementById('nav-search-input');
  const clearBtn = document.getElementById('nav-search-clear');
  const closeBtn = document.getElementById('nav-search-close');
  const resultsContainer = document.getElementById('nav-search-results');
  const viewAllLink = document.getElementById('nav-search-view-all');

  let selectedIndex = -1;

  function renderDefaultView() {
    selectedIndex = -1;
    const popularTags = ['Performance Enhancer / PWO', 'Fat Burner', 'Protein', 'Creatine', 'Gainer', 'Vitamins'];
    const suggested = searchCatalog.slice(0, 4);

    let html = `
      <div class="search-section-header">Categories</div>
      <div class="search-tags-row">
        ${popularTags.map(t => `<button type="button" class="search-tag" data-search="${escHTML(t)}">${escHTML(t)}</button>`).join('')}
      </div>
    `;

    if (suggested.length > 0) {
      html += `<div class="search-section-header">Popular Products</div>`;
      html += suggested.map(p => renderProductRow(p)).join('');
    }

    resultsContainer.innerHTML = html;
  }

  function renderProductRow(p) {
    const img = p.primary_image ? `${escHTML(p.primary_image)}?v=22.0` : '/assets/images/island-logo-white.png';
    const spec = p.flavor_name ? `${p.flavor_name} • ${p.weight || ''}` : (p.weight || '');
    const flavorParam = (p.is_flavor_variant && p.flavor_index !== undefined)
      ? `&flavor=${encodeURIComponent(p.flavor_index)}`
      : '';
    const safeDotColor = sanitizeHexColor(p.flavor_color, '#10b981');
    return `
      <a href="/product.html?id=${encodeURIComponent(p.id)}${flavorParam}" class="search-result-row" data-id="${escHTML(p.id)}">
        <div class="search-row-thumb">
          <img src="${img}" alt="${escHTML(p.name)}" loading="lazy">
        </div>
        <div class="search-row-info">
          <div class="search-row-title">
            ${escHTML(p.name)}${p.flavor_name ? ` <span class="search-row-flavor"><span class="search-flavor-dot" style="background:${safeDotColor};"></span>${escHTML(p.flavor_name)}</span>` : ''}
          </div>
          <div class="search-row-meta">
            <span class="search-row-badge">${escHTML(p.category_name || 'Supplement')}</span>
            ${spec ? `<span>${escHTML(spec)}</span>` : ''}
          </div>
        </div>
        <i class="fa-solid fa-arrow-right search-row-arrow"></i>
      </a>
    `;
  }

  function openSearch(initialQuery = '') {
    backdrop.classList.add('open');
    document.body.style.overflow = 'hidden';
    preloadSearchCatalog().then(() => {
      if (initialQuery) {
        input.value = initialQuery;
        if (clearBtn) clearBtn.style.display = 'flex';
        executeSearch(initialQuery);
      } else {
        input.value = '';
        if (clearBtn) clearBtn.style.display = 'none';
        renderDefaultView();
      }
    });
    setTimeout(() => input.focus(), 30);
  }

  function closeSearch() {
    backdrop.classList.remove('open');
    document.body.style.overflow = '';
  }

  function openSearchBtnHandler(e) {
    e.preventDefault();
    openSearch();
  }

  // Attach search triggers
  document.querySelectorAll('.nav-search-btn').forEach(btn => {
    btn.removeEventListener('click', openSearchBtnHandler);
    btn.addEventListener('click', openSearchBtnHandler);
  });

  if (closeBtn) closeBtn.addEventListener('click', closeSearch);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeSearch();
  });

  // Hotkeys (Cmd+K / Ctrl+K, Escape)
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (backdrop.classList.contains('open')) closeSearch();
      else openSearch();
    } else if (e.key === 'Escape' && backdrop.classList.contains('open')) {
      closeSearch();
    }
  });

  // Clear query
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      input.value = '';
      clearBtn.style.display = 'none';
      input.focus();
      renderDefaultView();
    });
  }

  // Delegated click for tags
  resultsContainer.addEventListener('click', (e) => {
    const tag = e.target.closest('.search-tag');
    if (tag) {
      const q = tag.getAttribute('data-search');
      input.value = q;
      if (clearBtn) clearBtn.style.display = 'flex';
      input.focus();
      executeSearch(q);
    }
  });

  // Instant 0ms In-Memory Search
  function executeSearch(query) {
    selectedIndex = -1;
    const q = query.trim().toLowerCase();
    if (!q) {
      renderDefaultView();
      if (viewAllLink) viewAllLink.href = '/products.html';
      return;
    }

    if (viewAllLink) viewAllLink.href = `/products.html?search=${encodeURIComponent(query.trim())}`;

    const matches = searchCatalog.filter(p => {
      const name = (p.name || '').toLowerCase();
      const cat = [p.category_name || '', ...(Array.isArray(p.category_names) ? p.category_names : [])].join(' ').toLowerCase();
      const flv = (p.flavor_name || p.flavor_names || '').toLowerCase();
      const desc = (p.description || '').toLowerCase();
      return name.includes(q) || cat.includes(q) || flv.includes(q) || desc.includes(q);
    });

    if (matches.length === 0) {
      resultsContainer.innerHTML = `
        <div class="search-empty-state">
          No products found for "<strong>${escHTML(query.trim())}</strong>"
        </div>
      `;
      return;
    }

    resultsContainer.innerHTML = `
      <div class="search-section-header">${matches.length} Result${matches.length === 1 ? '' : 's'}</div>
      ${matches.slice(0, 7).map(p => renderProductRow(p)).join('')}
    `;
  }

  // Keystroke listener — 0ms INSTANT filtering as user types
  input.addEventListener('input', (e) => {
    const q = e.target.value;
    if (clearBtn) clearBtn.style.display = q.length > 0 ? 'flex' : 'none';
    executeSearch(q);
  });

  // Keyboard navigation (Up, Down, Enter)
  input.addEventListener('keydown', (e) => {
    const rows = resultsContainer.querySelectorAll('.search-result-row');
    if (!rows.length) {
      if (e.key === 'Enter') {
        const q = input.value.trim();
        window.location.href = q ? `/products.html?search=${encodeURIComponent(q)}` : '/products.html';
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = (selectedIndex + 1) % rows.length;
      updateRowHighlight(rows);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = (selectedIndex - 1 + rows.length) % rows.length;
      updateRowHighlight(rows);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIndex >= 0 && rows[selectedIndex]) {
        rows[selectedIndex].click();
      } else {
        const q = input.value.trim();
        window.location.href = q ? `/products.html?search=${encodeURIComponent(q)}` : '/products.html';
      }
    }
  });

  function updateRowHighlight(rows) {
    rows.forEach((row, idx) => {
      if (idx === selectedIndex) {
        row.classList.add('selected');
        row.scrollIntoView({ block: 'nearest' });
      } else {
        row.classList.remove('selected');
      }
    });
  }
}

// ===== SCROLL ANIMATIONS (High Performance Singleton Observer) =====
let scrollObserver = null;
function initScrollAnimations() {
  if (!scrollObserver) {
    scrollObserver = new IntersectionObserver((entries, obs) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('animated');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
  }

  document.querySelectorAll('.animate-on-scroll:not(.animated)').forEach(el => {
    if (el.closest('.carousel-track') || el.closest('.carousel-viewport')) {
      el.classList.add('animated');
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.98 && rect.bottom > 0) {
      el.classList.add('animated');
      return;
    }
    scrollObserver.observe(el);
  });
}

// ===== BACK TO TOP =====
function initBackToTop() {
  const btn = document.querySelector('.back-to-top');
  if (!btn) return;

  let bttTicking = false;
  window.addEventListener('scroll', () => {
    if (!bttTicking) {
      bttTicking = true;
      window.requestAnimationFrame(() => {
        if (window.scrollY > 500) {
          btn.classList.add('visible');
        } else {
          btn.classList.remove('visible');
        }
        bttTicking = false;
      });
    }
  }, { passive: true });

  btn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

// ===== SERVINGS / COUNT FORMATTER =====
function formatServings(servings) {
  if (!servings) return '';
  const s = String(servings).trim();
  if (/capsule|tablet|softgel|serving/i.test(s)) {
    return s;
  }
  return `${s} Servings`;
}

// ===== API HELPER (In-Memory + Persistent localStorage SWR Cache + In-Flight Deduplication) =====
const _apiCache = new Map();
const _inflightApi = new Map();
const _prefetchedProducts = new Set();
const STORAGE_CACHE_PREFIX = 'in_cache_v2_';
const CACHE_FRESH_TTL = 300000;   // 5 minutes fresh
const CACHE_STALE_TTL = 1800000;  // 30 minutes stale-while-revalidate window

function getCacheBustTs() {
  try {
    return parseInt(localStorage.getItem('in_cache_bust') || '0', 10) || 0;
  } catch (e) {
    return 0;
  }
}

window.addEventListener('storage', (e) => {
  if (e.key === 'in_cache_bust') {
    _apiCache.clear();
    _prefetchedProducts.clear();
    searchCatalogLoaded = false;
  }
});

function readStoredCache(url, bustTs) {
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_PREFIX + url);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.ts <= bustTs || Date.now() - parsed.ts > CACHE_STALE_TTL) {
      localStorage.removeItem(STORAGE_CACHE_PREFIX + url);
      return null;
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

function writeStoredCache(url, entry) {
  _apiCache.set(url, entry);
  try {
    localStorage.setItem(STORAGE_CACHE_PREFIX + url, JSON.stringify(entry));
  } catch (_) {}
}

async function fetchAndCacheGet(url, options = {}) {
  if (_inflightApi.has(url)) return _inflightApi.get(url);
  const promise = (async () => {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...options.headers },
      ...options
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    writeStoredCache(url, { ts: Date.now(), data });
    return data;
  })().finally(() => {
    _inflightApi.delete(url);
  });
  _inflightApi.set(url, promise);
  return promise;
}

function prefetchProductDetail(productId) {
  if (!productId || _prefetchedProducts.has(String(productId))) return;
  _prefetchedProducts.add(String(productId));
  api(`/api/products/${encodeURIComponent(productId)}`).catch(() => {});
}

async function api(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const bustTs = getCacheBustTs();

  if (method === 'GET') {
    // 1. Check in-memory Map
    if (_apiCache.has(url)) {
      const mem = _apiCache.get(url);
      if (mem && mem.ts > bustTs && Date.now() - mem.ts < CACHE_FRESH_TTL) {
        return mem.data;
      }
      _apiCache.delete(url);
    }
    // 2. Check persistent localStorage (0ms cross-page & repeat-visit rendering with silent SWR)
    const stored = readStoredCache(url, bustTs);
    if (stored) {
      _apiCache.set(url, stored);
      if (Date.now() - stored.ts >= CACHE_FRESH_TTL) {
        fetchAndCacheGet(url, options).catch(() => {});
      }
      return stored.data;
    }
    try {
      return await fetchAndCacheGet(url, options);
    } catch (err) {
      console.error('API Error:', err);
      throw err;
    }
  }

  try {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...options.headers },
      ...options
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  } catch (err) {
    console.error('API Error:', err);
    throw err;
  }
}

// ===== TOAST =====
let _toastTimer = null;
function showToast(message, type = 'success') {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  if (_toastTimer) clearTimeout(_toastTimer);
  toast.textContent = message;
  toast.className = `toast ${type}`;
  requestAnimationFrame(() => toast.classList.add('show'));
  _toastTimer = setTimeout(() => toast.classList.remove('show'), 3600);
}

// Helper: Detect heavy mass gainers / high-capacity buckets (4000g, 4kg, >=3000g, Mass Gainers)
function clampImageScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  const unit = n > 3 ? n / 100 : n;
  return Math.min(1.6, Math.max(0.6, Math.round(unit * 100) / 100));
}

function imageScaleForPath(images, imagePath, fallback) {
  const list = Array.isArray(images) ? images : [];
  const match = imagePath ? list.find(img => img.image_path === imagePath) : null;
  return clampImageScale(match && match.display_scale != null ? match.display_scale : fallback);
}

function isHeavyProduct(product) {
  if (!product) return false;
  if (/capsule|tablet|softgel|caps|pill/i.test(product.weight || '')) return false;
  const weightStr = String(product.weight || '').toLowerCase();
  const weightMatch = weightStr.match(/(\d+(?:\.\d+)?)\s*(g|kg)\b/i);
  if (weightMatch) {
    const val = parseFloat(weightMatch[1]);
    const unit = weightMatch[2].toLowerCase();
    const grams = unit === 'kg' ? val * 1000 : val;
    if (grams >= 3000) return true;
  }
  const nameStr = String(product.name || '').toLowerCase();
  const catStr = String(product.category_name || '').toLowerCase();
  if (nameStr.includes('gainer') || catStr.includes('mass') || catStr.includes('gainer')) {
    return true;
  }
  return false;
}

// ===== FLAVOR EXPANDER (Supports both Separate Per-Flavor Pages & Multi-Flavor Products) =====
function expandProductsByFlavors(products) {
  if (!Array.isArray(products)) return [];
  const expanded = [];

  products.forEach(p => {
    const flavors = Array.isArray(p.flavors) ? p.flavors : [];
    const images = Array.isArray(p.images) ? p.images : [];

    if (flavors.length > 1) {
      flavors.forEach((f, idx) => {
        const flavorImage = f.image_path || (images[idx] && images[idx].image_path) || p.primary_image;
        expanded.push({
          ...p,
          flavor_index: idx,
          flavor_name: f.flavor_name,
          flavor_color: f.color_code || '#ffffff',
          primary_image: flavorImage,
          image_scale: imageScaleForPath(images, flavorImage, images[idx] && images[idx].display_scale),
          display_name: p.name,
          display_flavor: f.flavor_name,
          all_flavors: flavors,
          is_flavor_variant: true,
          sibling_count: flavors.length - 1
        });
      });
    } else if (flavors.length === 1) {
      const flavorImage = p.primary_image || flavors[0].image_path || (images[0] && images[0].image_path);
      expanded.push({
        ...p,
        flavor_index: 0,
        flavor_name: flavors[0].flavor_name,
        flavor_color: flavors[0].color_code || '#ffffff',
        primary_image: flavorImage,
        image_scale: imageScaleForPath(images, flavorImage),
        display_name: p.name,
        display_flavor: flavors[0].flavor_name,
        all_flavors: flavors,
        is_flavor_variant: false,
        sibling_count: 0
      });
    } else {
      expanded.push({
        ...p,
        display_name: p.name,
        image_scale: imageScaleForPath(images, p.primary_image),
        all_flavors: [],
        is_flavor_variant: false,
        sibling_count: 0
      });
    }
  });

  return expanded;
}

// ===== UNIFIED PRODUCT CARD GENERATOR =====
function renderProductCardHtml(product, i = 0) {
  const isUnflavored = /unflavour/i.test(product.name) ||
    (product.flavor_name && /unflavour/i.test(product.flavor_name));

  // 1. TOP-RIGHT BADGE: Customizable Color & Optional Text (Featured / NEW)
  let topRightBadgeHtml = '';
  const isNew = Boolean(product.is_new === 1 || product.is_new === true || product.is_new === '1');
  const customBadgeText = product.badge_text ? product.badge_text.trim() : '';
  const badgeText = customBadgeText || (isNew ? 'NEW' : (product.is_featured ? 'Featured' : ''));

  if (badgeText) {
    const safeBadgeColor = product.badge_color ? sanitizeHexColor(product.badge_color, null) : null;
    const badgeDotColor = safeBadgeColor || (isNew ? '#10b981' : null);
    const customStyle = safeBadgeColor
      ? `style="border-color:${safeBadgeColor}55; box-shadow:0 4px 14px ${safeBadgeColor}33;"`
      : '';
    const dotHtml = badgeDotColor
      ? `<span class="badge-dot" style="background:${badgeDotColor};"></span>`
      : `<span class="badge-dot badge-dot--default"></span>`;

    topRightBadgeHtml = `
      <span class="product-custom-badge" ${customStyle}>
        ${dotHtml}
        ${escHTML(badgeText)}
      </span>
    `;
  }

  // 2. TOP-LEFT BADGE: Dedicated Flavor Badge representing THIS card's specific flavor
  let flavorBadgeHtml = '';
  if (product.flavor_name) {
    const safeFlvColor = sanitizeHexColor(product.flavor_color, '#10b981');
    flavorBadgeHtml = `
      <span class="product-flavor-badge">
        <span class="flavor-dot" style="background:${safeFlvColor};"></span>
        ${escHTML(product.flavor_name)}
      </span>
    `;
  } else if (isUnflavored) {
    flavorBadgeHtml = `
      <span class="product-flavor-badge">
        <span class="flavor-dot" style="background:#94a3b8;"></span>
        Unflavoured
      </span>
    `;
  }

  const isHeavy = isHeavyProduct(product);
  const giantCardClass = isHeavy ? ' product-card--giant' : '';
  const giantImgClass = isHeavy ? ' product-img--giant' : '';
  const cardName = product.display_name || product.name;
  const flavorParam = (product.is_flavor_variant && product.flavor_index !== undefined)
    ? `&flavor=${encodeURIComponent(product.flavor_index)}`
    : '';
  const animClass = `animate-on-scroll stagger-${(i % 12) + 1}`;
  const altText = product.flavor_name ? `${cardName} - ${product.flavor_name}` : cardName;

  return `
    <a href="/product.html?id=${encodeURIComponent(product.id)}${flavorParam}" class="product-card ${animClass}${giantCardClass}">
      ${topRightBadgeHtml}
      ${flavorBadgeHtml}
      <div class="product-card-image">
        ${product.primary_image
          ? `<img src="${escHTML(product.primary_image)}?v=22.0" alt="${escHTML(altText)}" class="${giantImgClass}" style="--img-scale:${clampImageScale(product.image_scale)}" loading="lazy" decoding="async">`
          : `<div class="no-image"><i class="fa-solid fa-box"></i></div>`
        }
      </div>
      <div class="product-card-info">
        ${product.category_name ? `<div class="product-card-category">${escHTML(product.category_name)}</div>` : ''}
        <div class="product-card-name">${escHTML(cardName)}</div>
        <div class="product-card-meta">
          ${product.weight ? `<span class="product-card-tag">${escHTML(product.weight)}</span>` : ''}
          ${product.servings ? `<span class="product-card-tag">${escHTML(formatServings(product.servings))}</span>` : ''}
        </div>
      </div>
    </a>
  `;
}

// ===== ALL PRODUCTS PAGE (Catalog Grid & Category Filter Pills) =====
async function loadProductsPage() {
  const grid = document.getElementById('products-grid');
  const filtersContainer = document.getElementById('category-filters');
  const searchInput = document.getElementById('search-input');
  const searchClearBtn = document.getElementById('search-clear-btn');
  const titleEl = document.getElementById('page-title');
  const subtitleEl = document.getElementById('page-subtitle');
  if (!grid) return;

  try {
    grid.innerHTML = '<div class="loading-spinner" style="grid-column:1/-1"><div class="spinner"></div></div>';

    const [rawProducts, categories] = await Promise.all([
      api('/api/products'),
      api('/api/categories')
    ]);
    const products = expandProductsByFlavors(rawProducts);

    const params = new URLSearchParams(window.location.search);
    const initialCategory = params.get('category') || params.get('cat') || 'all';
    const initialSearch = params.get('search') || '';

    let activeCategory = initialCategory;
    let searchQuery = initialSearch;

    if (searchInput && initialSearch) {
      searchInput.value = initialSearch;
      if (searchClearBtn) searchClearBtn.style.display = 'flex';
    }

    function productMatchesCategory(p, catKey) {
      if (String(p.category_id) === String(catKey) || p.category_slug === catKey) return true;
      if (Array.isArray(p.category_ids) && p.category_ids.some(id => String(id) === String(catKey))) return true;
      if (Array.isArray(p.category_slugs) && p.category_slugs.includes(catKey)) return true;
      return false;
    }

    // Render Category Filter Pills
    if (filtersContainer) {
      const pillsHtml = [
        `<button type="button" class="filter-pill ${activeCategory === 'all' ? 'active' : ''}" data-category="all">
          All Products
        </button>`
      ];

      categories.forEach(cat => {
        const catProducts = products.filter(p => productMatchesCategory(p, cat.id) || productMatchesCategory(p, cat.slug));
        if (catProducts.length > 0) {
          const isActive = (String(activeCategory) === String(cat.id) || activeCategory === cat.slug);
          pillsHtml.push(`
            <button type="button" class="filter-pill ${isActive ? 'active' : ''}" data-category="${escHTML(cat.id)}" data-slug="${escHTML(cat.slug || '')}">
              ${escHTML(cat.name)}
            </button>
          `);
        }
      });

      filtersContainer.innerHTML = pillsHtml.join('');

      filtersContainer.querySelectorAll('.filter-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          activeCategory = pill.getAttribute('data-category');
          const activeSlug = pill.getAttribute('data-slug') || '';
          filtersContainer.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          try {
            const nextUrl = new URL(window.location.href);
            if (activeCategory === 'all') nextUrl.searchParams.delete('category');
            else nextUrl.searchParams.set('category', activeSlug || activeCategory);
            nextUrl.searchParams.delete('cat');
            history.replaceState(null, '', nextUrl.pathname + nextUrl.search);
          } catch (_) {}
          renderFilteredGrid();
        });
      });
    }

    if (searchInput) {
      let debounceTimer;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          searchQuery = e.target.value.trim();
          if (searchClearBtn) {
            searchClearBtn.style.display = searchQuery.length > 0 ? 'flex' : 'none';
          }
          renderFilteredGrid();
        }, 150);
      });
    }

    if (searchClearBtn && searchInput) {
      searchClearBtn.addEventListener('click', () => {
        searchInput.value = '';
        searchQuery = '';
        searchClearBtn.style.display = 'none';
        searchInput.focus();
        renderFilteredGrid();
      });
    }

    function renderFilteredGrid() {
      let filtered = products;

      if (activeCategory !== 'all') {
        filtered = filtered.filter(p => productMatchesCategory(p, activeCategory));
      }

      if (searchQuery.length > 0) {
        const q = searchQuery.toLowerCase();
        filtered = filtered.filter(p => {
          const nameMatch = p.name && p.name.toLowerCase().includes(q);
          const allCatNames = [p.category_name || '', ...(Array.isArray(p.category_names) ? p.category_names : [])].join(' ').toLowerCase();
          const catMatch = allCatNames.includes(q);
          const descMatch = (p.short_description && p.short_description.toLowerCase().includes(q)) ||
                            (p.description && p.description.toLowerCase().includes(q));
          const flavorMatch = (p.flavor_name && p.flavor_name.toLowerCase().includes(q)) ||
                              (p.flavor_names && p.flavor_names.toLowerCase().includes(q));
          return nameMatch || catMatch || descMatch || flavorMatch;
        });
      }

      if (titleEl) {
        if (searchQuery.length > 0) {
          titleEl.textContent = 'SEARCH RESULTS';
        } else if (activeCategory === 'all') {
          titleEl.textContent = 'ALL PRODUCTS';
        } else {
          const selectedCat = categories.find(c => String(c.id) === String(activeCategory) || c.slug === activeCategory);
          titleEl.textContent = (selectedCat ? selectedCat.name : 'PRODUCTS').toUpperCase();
        }
      }

      if (subtitleEl) {
        if (searchQuery.length > 0) {
          subtitleEl.textContent = `Showing products matching "${searchQuery}"`;
        } else if (activeCategory !== 'all') {
          const selectedCat = categories.find(c => String(c.id) === String(activeCategory) || c.slug === activeCategory);
          subtitleEl.textContent = selectedCat?.description || `Explore our quality ${selectedCat?.name || ''} collection`;
        } else {
          subtitleEl.textContent = 'Explore our complete range of quality sports nutrition supplements';
        }
      }

      if (filtered.length === 0) {
        grid.innerHTML = `
          <div class="empty-state" style="grid-column: 1/-1">
            <div class="empty-state-icon"><i class="fa-solid fa-magnifying-glass"></i></div>
            <h3>No Products Found</h3>
            <p>No products match your current selection${searchQuery ? ` for "${escHTML(searchQuery)}"` : ''}.</p>
            <button type="button" class="btn btn-secondary mt-6" id="reset-catalog-btn">
              <i class="fa-solid fa-rotate-left" style="margin-right:6px;"></i> Show All Products
            </button>
          </div>
        `;
        document.getElementById('reset-catalog-btn')?.addEventListener('click', () => {
          activeCategory = 'all';
          searchQuery = '';
          if (searchInput) searchInput.value = '';
          if (searchClearBtn) searchClearBtn.style.display = 'none';
          if (filtersContainer) {
            filtersContainer.querySelectorAll('.filter-pill').forEach(p => {
              p.classList.toggle('active', p.getAttribute('data-category') === 'all');
            });
          }
          renderFilteredGrid();
        });
        return;
      }

      grid.innerHTML = filtered.map((product, i) => renderProductCardHtml(product, i)).join('');
      initScrollAnimations();
    }

    renderFilteredGrid();
  } catch (err) {
    console.error('Error loading products page:', err);
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><p>Failed to load products. Please try refreshing.</p></div>';
  }
}

// ===== CATEGORY PAGE (Products in category) =====
async function loadCategoryProducts() {
  const grid = document.getElementById('products-grid');
  const titleEl = document.getElementById('category-title');
  const breadcrumbName = document.getElementById('breadcrumb-category');
  if (!grid) return;

  const params = new URLSearchParams(window.location.search);
  const categoryId = params.get('id') || params.get('slug');
  if (!categoryId) {
    window.location.href = '/products.html';
    return;
  }

  try {
    grid.innerHTML = '<div class="loading-spinner" style="grid-column:1/-1"><div class="spinner"></div></div>';
    const data = await api(`/api/categories/${encodeURIComponent(categoryId)}`);

    if (titleEl) titleEl.textContent = data.name;
    if (breadcrumbName) breadcrumbName.textContent = data.name;

    document.title = `${data.name} - Island Nutrition`;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && data.description) metaDesc.setAttribute('content', data.description);

    if (!data.products || data.products.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1">
          <div class="empty-state-icon"><i class="fa-solid fa-boxes-stacked"></i></div>
          <h3>No Products Yet</h3>
          <p>Products in this category will appear here soon.</p>
        </div>
      `;
      return;
    }

    const products = expandProductsByFlavors(data.products || []);
    grid.innerHTML = products.map((product, i) => renderProductCardHtml(product, i)).join('');

    initScrollAnimations();
  } catch (err) {
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><p>Failed to load products</p></div>';
  }
}

// ===== PRODUCT DETAIL PAGE =====
async function loadProductDetail() {
  const container = document.getElementById('product-detail');
  if (!container) return;

  const params = new URLSearchParams(window.location.search);
  const productId = params.get('id') || params.get('slug');
  if (!productId) {
    window.location.href = '/products.html';
    return;
  }

  try {
    container.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
    const product = await api(`/api/products/${encodeURIComponent(productId)}`);

    const hasDistinctSingleFlavor = Array.isArray(product.flavors)
      && product.flavors.length === 1
      && product.flavors[0].flavor_name
      && !String(product.name).toLowerCase().includes(String(product.flavors[0].flavor_name).toLowerCase());
    const displayTitleName = hasDistinctSingleFlavor
      ? `${product.name} (${product.flavors[0].flavor_name})`
      : product.name;
    document.title = `${displayTitleName} - Island Nutrition`;

    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && (product.short_description || product.description)) {
      metaDesc.setAttribute('content', (product.short_description || product.description).slice(0, 200));
    }

    const sortedImages = [...(product.images || [])].sort((a, b) => (a.sort_order - b.sort_order) || (a.id - b.id));
    let initialImgIndex = sortedImages.findIndex(img => img.is_primary == 1);
    if (initialImgIndex < 0) initialImgIndex = 0;
    const primaryImage = sortedImages[initialImgIndex] || null;

    window.__productImages = sortedImages.map(img => `${img.image_path}?v=22.0`);
    window.__productImageScales = sortedImages.map(img => clampImageScale(img.display_scale));
    window.__galleryIndex = initialImgIndex;

    const productCategoriesList = (Array.isArray(product.category_ids) && Array.isArray(product.category_names) && product.category_ids.length > 0)
      ? product.category_ids.map((cid, idx) => ({ id: cid, name: product.category_names[idx] || '' })).filter(c => c.name)
      : (product.category_name ? [{ id: product.category_id, name: product.category_name }] : []);

    const nfObj = product.nutrition_facts || null;
    const hasNutrition = Boolean((nfObj && Array.isArray(nfObj.tables) && nfObj.tables.length > 0) || (Array.isArray(product.specs) && product.specs.length > 0));
    const hasIngredients = Boolean(product.ingredients && String(product.ingredients).trim());
    const hasUsage = Boolean(
      (product.usage_instructions && String(product.usage_instructions).trim())
      || (nfObj && ((Array.isArray(nfObj.quickGuide) && nfObj.quickGuide.length > 0) || nfObj.storageEn || nfObj.storageSv))
    );
    const activeTab = hasNutrition ? 'nutrition' : (hasIngredients ? 'ingredients' : 'usage');

    container.innerHTML = `
      <div class="product-detail-grid">
        <!-- Gallery with Slideshow -->
        <div class="product-gallery">
          <div class="product-gallery-main">
            ${sortedImages.length > 1 ? `
              <button type="button" class="gallery-arrow gallery-arrow-left" onclick="galleryPrev()" aria-label="Previous image">
                <i class="fa-solid fa-chevron-left"></i>
              </button>
            ` : ''}
            <div class="product-gallery-stage">
              <img id="main-product-image"
                src="${primaryImage ? `${escHTML(primaryImage.image_path)}?v=22.0` : '/assets/images/island-logo-white.png'}"
                alt="${escHTML(product.name)}"
                style="--img-scale:${window.__productImageScales[initialImgIndex] || 1}">
            </div>
            ${sortedImages.length > 1 ? `
              <button type="button" class="gallery-arrow gallery-arrow-right" onclick="galleryNext()" aria-label="Next image">
                <i class="fa-solid fa-chevron-right"></i>
              </button>
            ` : ''}
          </div>
          ${sortedImages.length > 1 ? `
            <div class="product-gallery-thumbs">
              ${sortedImages.map((img, i) => `
                <button type="button" class="product-gallery-thumb ${i === initialImgIndex ? 'active' : ''}"
                     onclick="galleryGoTo(${i})" aria-label="View product image ${i + 1}">
                  <img src="${escHTML(img.image_path)}?v=22.0" alt="${escHTML(product.name)} view ${i + 1}">
                </button>
              `).join('')}
            </div>
          ` : ''}
        </div>

        <!-- Info -->
        <div class="product-info">
          <div class="product-breadcrumb">
            <a href="/">Home</a>
            <span class="separator">/</span>
            <a href="/products.html">Products</a>
            <span class="separator">/</span>
            <a href="/category.html?id=${encodeURIComponent(product.category_id)}">${escHTML(product.category_name)}</a>
            <span class="separator">/</span>
            <span>${escHTML(product.name)}</span>
          </div>

          <div class="product-category-links">
            ${productCategoriesList.map(cat => `
              <a href="/category.html?id=${encodeURIComponent(cat.id)}" class="product-category-link">
                ${escHTML(cat.name)}
              </a>
            `).join('')}
          </div>

          <h1>${escHTML(product.name)}</h1>

          ${product.description ? renderBilingual(product.description, 'product-description') : ''}

          ${product.weight || product.servings ? `
            <div class="product-meta-grid">
              ${product.weight ? `
                <div class="product-meta-item">
                  <div class="product-meta-label">${/capsule|tablet|softgel|caps|pill/i.test(product.weight) ? 'Quantity / Form' : 'Net Weight'}</div>
                  <div class="product-meta-value">${escHTML(product.weight)}</div>
                </div>
              ` : ''}
              ${product.servings ? `
                <div class="product-meta-item">
                  <div class="product-meta-label">Servings</div>
                  <div class="product-meta-value">${escHTML(formatServings(product.servings))}</div>
                </div>
              ` : ''}
            </div>
          ` : ''}

          ${product.flavors && product.flavors.length > 0 ? `
            <div class="product-flavors">
              <h3>${product.flavors.length === 1 ? 'Flavor' : 'Available Flavors'}</h3>
              <div class="flavor-tags">
                ${product.flavors.map((f, idx) => `
                  <button type="button" class="flavor-tag ${idx === 0 ? 'active' : ''}" onclick="switchFlavor(${idx}, this)"
                        data-flavor-index="${idx}">
                    <span class="flavor-dot" style="background:${sanitizeHexColor(f.color_code, '#ffffff')}"></span>
                    ${escHTML(f.flavor_name)}
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="product-inquiry-cta-wrap">
            <a href="/contact.html?product=${encodeURIComponent(displayTitleName)}" class="btn btn-secondary product-inquiry-cta">
              <i class="fa-regular fa-envelope"></i>
              <span>Inquire About This Product</span>
              <i class="fa-solid fa-arrow-right"></i>
            </a>
          </div>

          <!-- Tabs -->
          ${(hasNutrition || hasIngredients || hasUsage) ? `
            <div class="product-tabs">
              <div class="tab-header" role="tablist" aria-label="Product details">
                ${hasNutrition ? `<button type="button" role="tab" aria-selected="${activeTab === 'nutrition'}" aria-controls="tab-nutrition" class="tab-btn ${activeTab === 'nutrition' ? 'active' : ''}" onclick="switchTab('nutrition', this)">Nutrition Facts</button>` : ''}
                ${hasIngredients ? `<button type="button" role="tab" aria-selected="${activeTab === 'ingredients'}" aria-controls="tab-ingredients" class="tab-btn ${activeTab === 'ingredients' ? 'active' : ''}" onclick="switchTab('ingredients', this)">Ingredients</button>` : ''}
                ${hasUsage ? `<button type="button" role="tab" aria-selected="${activeTab === 'usage'}" aria-controls="tab-usage" class="tab-btn ${activeTab === 'usage' ? 'active' : ''}" onclick="switchTab('usage', this)">How to Use</button>` : ''}
              </div>

              ${hasNutrition ? `
                <div class="tab-content ${activeTab === 'nutrition' ? 'active' : ''}" id="tab-nutrition" role="tabpanel">
                  ${renderNutritionFactsLabel(product)}
                </div>
              ` : ''}

              ${hasIngredients ? `
                <div class="tab-content ${activeTab === 'ingredients' ? 'active' : ''}" id="tab-ingredients" role="tabpanel">
                  ${renderIngredientsTab(product)}
                </div>
              ` : ''}

              ${hasUsage ? `
                <div class="tab-content ${activeTab === 'usage' ? 'active' : ''}" id="tab-usage" role="tabpanel">
                  ${renderUsageTab(product)}
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
      </div>

      ${product.related && product.related.length > 0 ? `
        <div class="related-section">
          <div class="section-header">
            <span class="section-label">More Products</span>
            <h2 class="section-title">You May Also Like</h2>
          </div>
          <div class="products-grid">
            ${expandProductsByFlavors(product.related || []).slice(0, 4).map((p, i) => renderProductCardHtml(p, i)).join('')}
          </div>
        </div>
      ` : ''}
    `;

    initScrollAnimations();

    // Keyboard navigation for multi-image galleries
    if (sortedImages.length > 1 && !window.__productGalleryKeysBound) {
      window.__productGalleryKeysBound = true;
      window.addEventListener('keydown', (e) => {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
        if (document.querySelector('.search-modal-backdrop.open')) return;
        if (e.key === 'ArrowLeft') galleryPrev();
        else if (e.key === 'ArrowRight') galleryNext();
      });
    }

    // Activate requested flavor deep-link (?flavor=index or ?flavor=Name)
    const flavorParam = params.get('flavor');
    if (flavorParam !== null && flavorParam !== undefined) {
      let targetIdx = parseInt(flavorParam, 10);
      if (isNaN(targetIdx) && Array.isArray(product.flavors)) {
        targetIdx = product.flavors.findIndex(
          f => f.flavor_name && f.flavor_name.toLowerCase() === flavorParam.toLowerCase().trim()
        );
      }
      if (!isNaN(targetIdx) && targetIdx >= 0) {
        const flavorTags = document.querySelectorAll('.flavor-tag');
        if (targetIdx < flavorTags.length) {
          flavorTags.forEach((t, i) => t.classList.toggle('active', i === targetIdx));
        }
        if (targetIdx < sortedImages.length && targetIdx !== initialImgIndex) {
          galleryGoTo(targetIdx);
        }
      }
    }
  } catch (err) {
    container.innerHTML = '<div class="empty-state"><p>Product not found</p><a href="/products.html" class="btn btn-primary mt-8">Browse Products</a></div>';
  }
}

// ===== PRODUCT GALLERY SLIDESHOW =====
window.__galleryIndex = 0;

function galleryGoTo(index) {
  if (!window.__productImages || window.__productImages.length === 0) return;
  const total = window.__productImages.length;
  if (index < 0) index = total - 1;
  if (index >= total) index = 0;
  window.__galleryIndex = index;

  const mainImg = document.getElementById('main-product-image');
  if (mainImg) {
    mainImg.style.opacity = '0';
    setTimeout(() => {
      mainImg.src = window.__productImages[index];
      mainImg.style.setProperty('--img-scale', String((window.__productImageScales && window.__productImageScales[index]) || 1));
      mainImg.style.opacity = '1';
    }, 180);
  }

  const thumbs = document.querySelectorAll('.product-gallery-thumb');
  thumbs.forEach((t, i) => t.classList.toggle('active', i === index));

  // Keep single-flavor tag active across all gallery slides (Tub + Directions + Nutrition Facts);
  // on multi-flavor products, sync active flavor pill when viewing a mapped flavor slide (0..flavors.length-1).
  const flavorTags = document.querySelectorAll('.flavor-tag');
  if (flavorTags.length > 1 && index < flavorTags.length) {
    flavorTags.forEach((t, i) => t.classList.toggle('active', i === index));
  } else if (flavorTags.length === 1) {
    flavorTags[0].classList.add('active');
  }
}

function galleryPrev() {
  galleryGoTo(window.__galleryIndex - 1);
}

function galleryNext() {
  galleryGoTo(window.__galleryIndex + 1);
}

function switchFlavor(index, flavorEl) {
  const flavorTags = document.querySelectorAll('.flavor-tag');
  flavorTags.forEach((t, i) => t.classList.toggle('active', i === index || t === flavorEl));
  if (window.__productImages && index < window.__productImages.length) {
    galleryGoTo(index);
  }
}

function buildNutritionFromSpecs(product) {
  const specs = Array.isArray(product && product.specs) ? product.specs : [];
  if (!specs.length) return null;

  const splitRows = specs.map(s => {
    const rawName = String(s.spec_name || '').trim();
    const isSub = /^[-–—]\s*/.test(rawName) || /^(of which|varav)\b/i.test(rawName);
    const cleaned = rawName.replace(/^[-–—]\s*/, '').trim();
    const slashIdx = cleaned.indexOf(' / ');
    const name = slashIdx > 0 ? cleaned.slice(0, slashIdx).trim() : cleaned;
    const nameSv = slashIdx > 0 ? cleaned.slice(slashIdx + 3).trim() : '';
    const values = String(s.spec_value || '').split(/\s*·\s*/).map(v => v.trim()).filter(Boolean);
    const lower = name.toLowerCase();
    return {
      name,
      nameSv: nameSv && nameSv.toLowerCase() !== name.toLowerCase() ? nameSv : '',
      indent: isSub ? 1 : 0,
      values: values.length ? values : ['—'],
      bold: !isSub && ['energy', 'fat', 'carbohydrate', 'protein', 'salt'].includes(lower),
      isEnergy: lower === 'energy',
      highlight: lower === 'protein'
    };
  });

  const maxCols = Math.max(...splitRows.map(r => r.values.length), 1);
  const hasPercentCol = maxCols >= 2 && splitRows.some(r => /%/.test(r.values[r.values.length - 1] || ''));
  const hasEnergy = splitRows.some(r => r.isEnergy);

  let columns = ['Per Serving'];
  if (maxCols === 2) {
    columns = hasPercentCol ? ['Per Serving', '% NRV*'] : (hasEnergy ? ['Per Serving', 'Per 100 g'] : ['Per Serving', 'Per 100 g / % NRV']);
  } else if (maxCols >= 3) {
    columns = ['Per Serving', '2 Servings', '% NRV*'];
  }

  splitRows.forEach(r => {
    while (r.values.length < columns.length) r.values.push('—');
  });

  return {
    title: 'Nutrition Facts',
    subtitle: 'Näringsvärde',
    servingSize: '',
    servingsPerContainer: product.servings || '',
    netWeight: product.weight || '',
    tables: [{
      kind: hasEnergy ? 'nutrition' : 'active',
      heading: hasEnergy ? 'Nutritional Values' : 'Active Ingredients',
      headingSv: hasEnergy ? 'Näringsvärde' : 'Aktiva ingredienser',
      columns,
      rows: splitRows
    }],
    footnotes: hasPercentCol ? ['* NRV = Nutrient Reference Value / DRI = Dagligt referensintag. — = No established NRV/DRI.'] : [],
    caffeineNote: '',
    allergens: ''
  };
}

function formatEnergyCell(val) {
  const s = String(val || '').trim();
  const match = s.match(/^([\d.,\s]+kJ)\s*\/\s*([\d.,\s]+kcal)$/i);
  if (match) {
    return `<span class="nf-energy-kcal">${escHTML(match[2].trim())}</span><span class="nf-energy-kj">${escHTML(match[1].trim())}</span>`;
  }
  return escHTML(s);
}

function renderNutritionFactsLabel(product) {
  const nf = (product && product.nutrition_facts && Array.isArray(product.nutrition_facts.tables) && product.nutrition_facts.tables.length)
    ? product.nutrition_facts
    : buildNutritionFromSpecs(product);
  if (!nf) return '';

  const servingsCount = nf.servingsPerContainer || product.servings || '';
  const netWeight = nf.netWeight || product.weight || '';
  const servingSize = nf.servingSize || '';
  const defaultStyle = nf.tableStyle === 'horizontal' ? 'horizontal' : 'grid';

  const tablesHtml = nf.tables.map((table, tableIdx) => {
    const cols = Array.isArray(table.columns) && table.columns.length ? table.columns : ['Per Serving'];
    const nrvColIdx = cols.findIndex(c => /NRV|DRI|%/i.test(c));
    const firstColLabel = table.firstColumnLabel
      || (table.kind === 'nutrition' ? 'Nutrient / Näringsämne' : 'Active / Aktiv');
    const styleClass = (table.style || defaultStyle) === 'horizontal'
      ? 'nf-table--horizontal'
      : 'nf-table--grid';

    const showBanner = nf.tables.length > 1 || (tableIdx === 0 && table.heading && table.heading.toLowerCase() !== (nf.title || 'nutrition facts').toLowerCase());
    const bannerHtml = showBanner
      ? `<div class="nf-section-banner">
           <span class="nf-section-title">${escHTML(table.heading || (table.kind === 'nutrition' ? 'Nutrition Facts' : 'Active Ingredients'))}</span>
           ${table.headingSv ? `<span class="nf-section-title-sv">${escHTML(table.headingSv)}</span>` : ''}
         </div>`
      : '';

    const rowsHtml = (table.rows || []).map(row => {
      const classes = [];
      if (row.isEnergy) classes.push('nf-row--energy');
      if (row.bold) classes.push('nf-row--bold');
      if (row.highlight) classes.push('nf-row--highlight');
      if (row.indent) classes.push('nf-row--indent');

      const valsHtml = cols.map((_, cIdx) => {
        const rawVal = (row.values && row.values[cIdx] !== undefined) ? row.values[cIdx] : '—';
        const isNrv = cIdx === nrvColIdx;
        const isEmpty = rawVal === '—' || rawVal === '-' || rawVal === '';
        if (row.isEnergy && !isNrv) {
          return `<td class="nf-col-val">${formatEnergyCell(rawVal)}</td>`;
        }
        if (isNrv) {
          return `<td class="nf-col-nrv ${isEmpty ? 'nf-col-nrv--empty' : ''}">${escHTML(rawVal)}</td>`;
        }
        return `<td class="nf-col-val">${escHTML(rawVal)}</td>`;
      }).join('');

      return `
        <tr class="${classes.join(' ')}">
          <td>
            <div class="nf-name-wrap">
              <span class="nf-name-main">
                <span class="nf-name-en">${escHTML(row.name)}</span>
                ${row.note ? `<span class="nf-note-badge">${escHTML(row.note)}</span>` : ''}
              </span>
              ${row.nameSv ? `<span class="nf-name-sv">${escHTML(row.nameSv)}</span>` : ''}
            </div>
          </td>
          ${valsHtml}
        </tr>
      `;
    }).join('');

    return `
      <div class="nf-table-block">
        ${bannerHtml}
        <div class="nf-table-wrap">
          <table class="nf-table ${styleClass}">
            <thead>
              <tr>
                <th scope="col">${escHTML(firstColLabel)}</th>
                ${cols.map(col => `<th scope="col">${escHTML(col)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }).join('');

  const hasMeta = Boolean(servingsCount || netWeight || servingSize);
  const hasFooter = Boolean((nf.footnotes && nf.footnotes.length) || nf.caffeineNote || nf.allergens);

  return `
    <div class="nf-label" role="region" aria-label="Nutrition Facts">
      <div class="nf-header">
        <h3 class="nf-title">${escHTML(nf.title || 'Nutrition Facts')}</h3>
        <span class="nf-subtitle">${escHTML(nf.subtitle || 'NÄRINGSVÄRDE')}</span>
      </div>

      ${hasMeta ? `
        <div class="nf-meta">
          ${(servingsCount || netWeight) ? `
            <div class="nf-meta-row">
              <span>${servingsCount ? `${escHTML(formatServings(servingsCount))} per container` : 'Package size'}</span>
              ${netWeight ? `<span class="nf-meta-weight">${/capsule|tablet|softgel/i.test(netWeight) ? escHTML(netWeight) : `Net Wt. ${escHTML(netWeight)}`}</span>` : ''}
            </div>
          ` : ''}
          ${servingSize ? `
            <div class="nf-meta-row nf-meta-row--serving">
              <span>Serving size</span>
              <span>${escHTML(servingSize)}</span>
            </div>
          ` : ''}
        </div>
      ` : ''}

      <div class="nf-bar-thick" aria-hidden="true"></div>
      ${tablesHtml}

      ${hasFooter ? `
        <div class="nf-bar-medium" aria-hidden="true"></div>
        <div class="nf-footer">
          ${nf.footnotes && nf.footnotes.length ? `
            <div class="nf-footnotes">
              ${nf.footnotes.map(note => `<p class="nf-footnote">${escHTML(note)}</p>`).join('')}
            </div>
          ` : ''}
          ${nf.caffeineNote ? `
            <div class="nf-caffeine-box">
              <i class="fa-solid fa-bolt"></i>
              <span>${escHTML(nf.caffeineNote)}</span>
            </div>
          ` : ''}
          ${nf.allergens ? `
            <div class="nf-allergen-box">
              <span class="nf-allergen-tag">Allergens:</span>
              <span>${escHTML(nf.allergens)}</span>
            </div>
          ` : ''}
        </div>
      ` : ''}
    </div>
  `;
}

function getQuickGuideIconHtml(iconKey) {
  const map = {
    scoop: 'fa-solid fa-spoon',
    shaker: 'fa-solid fa-bottle-water',
    sunmoon: 'fa-solid fa-circle-half-stroke',
    workout: 'fa-solid fa-dumbbell',
    capsule: 'fa-solid fa-capsules',
    tablet: 'fa-solid fa-tablets',
    clock: 'fa-regular fa-clock'
  };
  return `<i class="${map[iconKey] || 'fa-regular fa-clock'}"></i>`;
}

function renderQuickUsageGuide(quickGuide) {
  if (!Array.isArray(quickGuide) || !quickGuide.length) return '';
  return `
    <div class="usage-quick-guide" aria-label="Quick usage guide">
      ${quickGuide.map(step => `
        <div class="usage-guide-card">
          <div class="usage-guide-icon">${getQuickGuideIconHtml(step.icon)}</div>
          ${step.label ? `<div class="usage-guide-label">${escHTML(step.label)}</div>` : ''}
          ${step.detail ? `<div class="usage-guide-detail">${escHTML(step.detail)}</div>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}

function stripStorageFromUsageText(raw) {
  return String(raw || '')
    .split(/\n{2,}/)
    .filter(p => !/^(Storage:|Förvaring:|Keep out of reach of young children\.|Förvaras utom räckhåll för små barn\.)/i.test(p.trim()))
    .join('\n\n')
    .trim();
}

function renderUsageTab(product) {
  const nf = (product && product.nutrition_facts) || {};
  const guideHtml = renderQuickUsageGuide(nf.quickGuide);

  let usageRaw = String(product.usage_instructions || '').trim();
  if (usageRaw) {
    const parts = usageRaw.split(/\nSvenska\n/);
    const enClean = stripStorageFromUsageText(parts[0]);
    const svClean = parts.length > 1 ? stripStorageFromUsageText(parts.slice(1).join('\nSvenska\n')) : '';
    usageRaw = svClean ? `${enClean}\n\nSvenska\n${svClean}` : enClean;
  }

  const directionsHtml = usageRaw ? renderBilingual(usageRaw, 'tab-text') : '';
  return `${guideHtml}${directionsHtml}`;
}

function renderIngredientsTab(product) {
  const nf = (product && product.nutrition_facts) || {};
  const allergenHtml = nf.allergens ? `
    <div class="ingredients-allergen-banner" role="note">
      <i class="fa-solid fa-triangle-exclamation"></i>
      <div><strong>Allergen Information:</strong> ${escHTML(nf.allergens)}</div>
    </div>
  ` : '';
  return `${allergenHtml}${renderBilingual(product.ingredients, 'tab-text')}`;
}

function renderBilingual(text, className) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const parts = raw.split(/\nSvenska\n/);
  const swedish = parts.slice(1).join('\nSvenska\n').trim();
  const english = parts[0].trim();
  if (!swedish) return `<div class="${className}">${escHTML(raw)}</div>`;
  return `
    ${english ? `<div class="lang-block"><span class="lang-label">English</span><div class="${className}">${escHTML(english)}</div></div>` : ''}
    <div class="lang-block"><span class="lang-label">Svenska</span><div class="${className}">${escHTML(swedish)}</div></div>
  `;
}

function switchTab(tabName, btn) {
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => {
    b.classList.remove('active');
    b.setAttribute('aria-selected', 'false');
  });

  const tab = document.getElementById(`tab-${tabName}`);
  if (tab) tab.classList.add('active');
  if (btn) {
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
  }
}

// ===== FEATURED CAROUSEL SLIDERS (Home Page) =====
function setupCarousel(viewportId, trackId, prevBtnId, nextBtnId, dotsId, autoInterval = 4000) {
  const viewport = document.getElementById(viewportId);
  const track = document.getElementById(trackId);
  const prevBtn = document.getElementById(prevBtnId);
  const nextBtn = document.getElementById(nextBtnId);
  const dotsContainer = document.getElementById(dotsId);

  if (!viewport || !track) return;

  const items = track.children;
  if (!items || items.length <= 1) return;

  function getStep() {
    const firstItem = items[0];
    if (firstItem) {
      const style = window.getComputedStyle(track);
      const gap = parseFloat(style.gap) || 0;
      return (firstItem.offsetWidth + gap);
    }
    return viewport.clientWidth;
  }

  function scrollNext() {
    const maxScroll = viewport.scrollWidth - viewport.clientWidth;
    if (viewport.scrollLeft >= maxScroll - 15) {
      viewport.scrollTo({ left: 0, behavior: 'smooth' });
    } else {
      viewport.scrollBy({ left: getStep(), behavior: 'smooth' });
    }
  }

  function scrollPrev() {
    if (viewport.scrollLeft <= 15) {
      viewport.scrollTo({ left: viewport.scrollWidth - viewport.clientWidth, behavior: 'smooth' });
    } else {
      viewport.scrollBy({ left: -getStep(), behavior: 'smooth' });
    }
  }

  if (nextBtn) nextBtn.addEventListener('click', scrollNext);
  if (prevBtn) prevBtn.addEventListener('click', scrollPrev);

  function updateDots() {
    if (!dotsContainer) return;
    const maxScroll = viewport.scrollWidth - viewport.clientWidth;
    if (maxScroll <= 0) {
      dotsContainer.innerHTML = '';
      return;
    }
    const isSingleCard = window.innerWidth <= 768;
    const step = Math.max(1, getStep());
    const pageCount = isSingleCard
      ? Math.min(items.length, 8)
      : Math.max(2, Math.ceil(viewport.scrollWidth / (viewport.clientWidth * 0.8)));

    if (dotsContainer.children.length !== pageCount) {
      dotsContainer.innerHTML = Array.from({ length: pageCount }, (_, i) =>
        `<button type="button" class="carousel-dot ${i === 0 ? 'active' : ''}" data-page="${i}" aria-label="Page ${i + 1}"></button>`
      ).join('');

      dotsContainer.querySelectorAll('.carousel-dot').forEach(dot => {
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          const page = parseInt(dot.getAttribute('data-page'), 10);
          const target = isSingleCard ? (step * page) : ((maxScroll / (pageCount - 1)) * page);
          viewport.scrollTo({ left: target, behavior: 'smooth' });
        });
      });
    }

    const activeIndex = isSingleCard
      ? Math.min(pageCount - 1, Math.max(0, Math.round(viewport.scrollLeft / step)))
      : Math.min(pageCount - 1, Math.max(0, Math.round((viewport.scrollLeft / maxScroll) * (pageCount - 1))));

    const dots = dotsContainer.querySelectorAll('.carousel-dot');
    dots.forEach((d, i) => {
      d.classList.toggle('active', i === activeIndex);
    });
  }

  let dotsTicking = false;
  viewport.addEventListener('scroll', () => {
    if (!dotsTicking) {
      dotsTicking = true;
      window.requestAnimationFrame(() => {
        updateDots();
        dotsTicking = false;
      });
    }
  }, { passive: true });

  setTimeout(updateDots, 350);
  window.addEventListener('resize', updateDots);

  // Mouse Drag Support
  let isDown = false;
  let startX = 0;
  let scrollLeft = 0;
  let hasMoved = false;

  viewport.addEventListener('mousedown', (e) => {
    isDown = true;
    hasMoved = false;
    startX = e.pageX - viewport.offsetLeft;
    scrollLeft = viewport.scrollLeft;
  });

  viewport.addEventListener('mouseleave', () => { isDown = false; });
  viewport.addEventListener('mouseup', () => { isDown = false; });

  viewport.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    e.preventDefault();
    const x = e.pageX - viewport.offsetLeft;
    const walk = (x - startX) * 1.4;
    if (Math.abs(walk) > 6) hasMoved = true;
    viewport.scrollLeft = scrollLeft - walk;
  });

  track.addEventListener('click', (e) => {
    if (hasMoved) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Autoplay with Hover Pause (Desktop only)
  let timer = null;
  function startAutoplay() {
    if (autoInterval <= 0 || window.innerWidth <= 768) return;
    stopAutoplay();
    timer = setInterval(scrollNext, autoInterval);
  }

  function stopAutoplay() {
    if (timer) clearInterval(timer);
  }

  viewport.addEventListener('mouseenter', stopAutoplay);
  viewport.addEventListener('mouseleave', startAutoplay);
  viewport.addEventListener('touchstart', stopAutoplay, { passive: true });
  viewport.addEventListener('touchend', startAutoplay, { passive: true });

  startAutoplay();
}

async function loadFeaturedProducts() {
  const track = document.getElementById('featured-products');
  if (!track) return;

  try {
    // Share the single deduplicated /api/products catalog fetch across hero, stats & featured
    const allProducts = await api('/api/products');
    let rawProducts = Array.isArray(allProducts)
      ? allProducts.filter(p => p.is_featured == 1 || p.is_featured === true || p.is_new == 1 || p.is_new === true || (p.badge_text && String(p.badge_text).trim().toUpperCase() === 'NEW'))
      : [];
    if (!rawProducts.length && Array.isArray(allProducts)) {
      rawProducts = allProducts.slice(0, 8);
    }
    if (!rawProducts || rawProducts.length === 0) return;

    const products = expandProductsByFlavors(rawProducts);

    products.sort((a, b) => {
      const aIsNew = (a.is_new == 1 || a.is_new === true || a.is_new === '1' || (a.badge_text && a.badge_text.trim().toUpperCase() === 'NEW')) ? 1 : 0;
      const bIsNew = (b.is_new == 1 || b.is_new === true || b.is_new === '1' || (b.badge_text && b.badge_text.trim().toUpperCase() === 'NEW')) ? 1 : 0;
      if (aIsNew !== bIsNew) return bIsNew - aIsNew;
      return (a.sort_order || 0) - (b.sort_order || 0);
    });

    renderProductCards(track, products);
    setupCarousel('products-viewport', 'featured-products', 'prod-prev-btn', 'prod-next-btn', 'prod-carousel-dots', 4200);
  } catch (err) {
    console.error('Failed to load featured products:', err);
  }
}

function renderProductCards(container, products) {
  container.innerHTML = products.map((product, i) => renderProductCardHtml(product, i)).join('');

  // Hover/focus prefetch so clicking any product opens its detail page instantly
  container.querySelectorAll('a.product-card[href*="id="]').forEach(card => {
    const m = card.getAttribute('href')?.match(/[?&]id=([^&]+)/);
    if (!m) return;
    const pid = decodeURIComponent(m[1]);
    card.addEventListener('pointerenter', () => prefetchProductDetail(pid), { once: true, passive: true });
    card.addEventListener('focus', () => prefetchProductDetail(pid), { once: true, passive: true });
  });

  if (container.classList.contains('carousel-track') || container.closest('.carousel-viewport')) {
    container.querySelectorAll('.product-card').forEach(c => {
      c.classList.remove('animate-on-scroll');
      c.style.opacity = '1';
      c.style.transform = 'none';
      c.style.visibility = 'visible';
    });
  } else {
    initScrollAnimations();
  }
}

// ===== CONTACT & INQUIRY FORMS =====
async function handleInquirySubmit(e) {
  e.preventDefault();
  const form = e.target;
  const submitBtn = form.querySelector('.inquiry-submit-btn') || form.querySelector('button[type="submit"]');
  const originalHtml = submitBtn ? submitBtn.innerHTML : '<span>SUBMIT</span>';

  const formData = new FormData(form);
  const topic = (formData.get('topic') || form.querySelector('[name="topic"]')?.value || '').trim();
  const rawMessage = (formData.get('message') || form.querySelector('[name="message"]')?.value || '').trim();

  const payload = {
    name: (formData.get('name') || form.querySelector('[name="name"]')?.value || '').trim(),
    phone: (formData.get('phone') || form.querySelector('[name="phone"]')?.value || '').trim(),
    email: (formData.get('email') || form.querySelector('[name="email"]')?.value || '').trim(),
    company: (formData.get('company') || form.querySelector('[name="company"]')?.value || '').trim(),
    website: (formData.get('website') || form.querySelector('[name="website"]')?.value || '').trim(),
    message: topic && rawMessage ? `[${topic}] ${rawMessage}` : rawMessage
  };

  if (!payload.name || !payload.email || !rawMessage) {
    showToast('Please fill out all required fields (*)', 'error');
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:8px;"></i> SENDING...';
  }

  try {
    const res = await fetch('/api/inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) throw new Error(data.error || 'Unable to submit inquiry. Please try again.');

    showToast('Thank you! Your inquiry has been received. Our team will contact you shortly.', 'success');
    form.reset();

    if (submitBtn) {
      submitBtn.innerHTML = '<i class="fa-solid fa-check" style="margin-right:8px;"></i> SENT!';
      setTimeout(() => {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHtml;
      }, 2200);
    }
  } catch (err) {
    console.error('Inquiry submit failed:', err);
    showToast(err.message || 'Unable to send your message right now. Please check your connection and try again.', 'error');
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalHtml;
    }
  }
}

window.handleInquirySubmit = handleInquirySubmit;
window.handleContactSubmit = handleInquirySubmit;

// ===== HELPER: Hex to RGBA =====
function hexToRgba(hex, alpha) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return `rgba(6, 214, 160, ${alpha})`;
  let c = hex.substring(1);
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  const num = parseInt(c, 16);
  if (isNaN(num)) return `rgba(6, 214, 160, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ===== FLAGSHIP SHOWCASE HERO SLIDER =====
async function initHeroSlider() {
  const hero = document.getElementById('hero');
  const stage = document.getElementById('hero-stage');
  const productNameEl = document.getElementById('hero-product-name');
  if (!hero || !stage || !productNameEl) return;

  let products = [];
  try {
    const allProducts = await api('/api/products');
    const heroProducts = Array.isArray(allProducts) ? allProducts.filter(p => p.is_hero == 1 || p.is_hero === true) : [];
    if (heroProducts.length > 0) {
      products = heroProducts;
    } else {
      const featured = Array.isArray(allProducts) ? allProducts.filter(p => p.is_featured == 1 || p.is_featured === true) : [];
      products = featured.length > 0 ? featured : (Array.isArray(allProducts) ? allProducts.slice(0, 6) : []);
    }
  } catch (err) {
    console.error('Failed to load hero slider products:', err);
    return;
  }

  if (!products || products.length === 0) return;

  let currentIndex = 0;
  const slideDuration = 5500;
  let isPaused = false;
  let enterCleanupTimer = null;

  const titlePrefixEl = document.getElementById('hero-title-prefix');
  const badgeTextEl = document.getElementById('hero-badge-text');
  const badgeDotEl = document.getElementById('hero-badge-dot');
  const badgeEl = document.getElementById('hero-badge');
  const descEl = document.getElementById('hero-product-desc');
  const specsRowEl = document.getElementById('hero-specs-row');
  const primaryCta = document.getElementById('hero-primary-cta');
  const productImg = document.getElementById('hero-product-img');
  const productLink = document.getElementById('hero-product-link');
  const auraGlow = document.getElementById('hero-aura-glow');
  const backdropGlow = document.getElementById('hero-backdrop-glow');
  const chipTopText = document.getElementById('hero-chip-top-text');
  const chipBottomText = document.getElementById('hero-chip-bottom-text');
  const dotsContainer = document.getElementById('hero-slider-dots');
  const currSlideEl = document.getElementById('hero-curr-slide');
  const totalSlidesEl = document.getElementById('hero-total-slides');
  const progressBar = document.getElementById('hero-progress-bar');
  const prevBtn = document.getElementById('hero-prev-btn');
  const nextBtn = document.getElementById('hero-next-btn');

  if (totalSlidesEl) totalSlidesEl.textContent = String(products.length).padStart(2, '0');

  const exploreBtn = document.getElementById('hero-explore-all-btn');
  if (exploreBtn) {
    exploreBtn.addEventListener('click', (e) => {
      e.preventDefault();
      window.location.href = '/products.html';
    });
  }

  // Render Dots
  if (dotsContainer) {
    dotsContainer.classList.toggle('hero-slider-dots--compact', products.length > 6);
    dotsContainer.innerHTML = products.map((_, i) =>
      `<button type="button" class="hero-dot ${i === 0 ? 'active' : ''}" data-index="${i}" aria-label="Go to slide ${i + 1}"></button>`
    ).join('');

    dotsContainer.querySelectorAll('.hero-dot').forEach(dot => {
      dot.addEventListener('click', () => {
        const idx = parseInt(dot.getAttribute('data-index'), 10);
        if (idx !== currentIndex) {
          goToSlide(idx);
        }
      });
    });
  }

  function getProductColor(p) {
    if (p.flavors && p.flavors.length > 0 && p.flavors[0].color_code) {
      const raw = sanitizeHexColor(p.flavors[0].color_code, '');
      if (raw) {
        let hex = raw.slice(1);
        if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        // Skip muddy dark browns, near-blacks, grays, or near-whites so the hero badge & aura always look crisp
        if (lum >= 0.34 && lum <= 0.88 && sat >= 0.35) {
          return raw;
        }
      }
    }
    const catSlug = (p.category_slug || '').toLowerCase();
    if (catSlug.includes('pre-workout') || catSlug.includes('performance') || catSlug.includes('pwo')) return '#84cc16';
    if (catSlug.includes('fat-burner')) return '#ef4444';
    if (catSlug.includes('whey') || catSlug.includes('protein')) return '#06d6a0';
    if (catSlug.includes('mass') || catSlug.includes('gainer')) return '#f59e0b';
    if (catSlug.includes('creatine')) return '#f97316';
    if (catSlug.includes('amino')) return '#eab308';
    return '#06d6a0';
  }

  function renderSlide(index, isInitial = false) {
    const p = products[index];
    if (!p) return;

    const accentColor = getProductColor(p);

    function applySlideData() {
      if (titlePrefixEl) titlePrefixEl.textContent = p.category_name ? p.category_name.toUpperCase() : 'QUALITY SUPPLEMENT';
      if (productNameEl) {
        productNameEl.textContent = p.name;
        const is2Line = (p.name && p.name.length > 22) || (p.name && p.name.includes('\n'));
        productNameEl.classList.toggle('hero-title-2line', Boolean(is2Line));
      }
      if (badgeTextEl) {
        badgeTextEl.textContent = `${p.category_name || 'Flagship'} • ${p.badge_text || (p.is_new ? 'NEW RELEASE' : 'TOP RATED')}`;
      }

      const cleanDesc = p.short_description || p.description || '';
      if (descEl) descEl.textContent = cleanDesc.length > 220 ? cleanDesc.substring(0, 217) + '...' : cleanDesc;

      const activeFlavor = (p.flavors && p.flavors.length > 1) ? p.flavors[0].flavor_name : null;
      const flavorQuery = activeFlavor ? `&flavor=${encodeURIComponent(activeFlavor)}` : '';
      const targetUrl = `/product.html?id=${encodeURIComponent(p.id)}${flavorQuery}`;
      if (primaryCta) primaryCta.href = targetUrl;
      if (productLink) productLink.href = targetUrl;

      const chipTopEl = document.getElementById('hero-chip-top');
      const chipBottomEl = document.getElementById('hero-chip-bottom');
      if (chipTopEl) {
        chipTopEl.onclick = () => { window.location.href = targetUrl; };
      }
      if (chipBottomEl) {
        chipBottomEl.onclick = () => { window.location.href = targetUrl; };
      }

      if (productImg && p.primary_image) {
        productImg.src = `${p.primary_image}?v=22.0`;
        productImg.alt = p.name;
        productImg.style.setProperty('--img-scale', String(imageScaleForPath(p.images, p.primary_image)));
        productImg.classList.toggle('hero-img--giant', isHeavyProduct(p));
      }

      if (specsRowEl) {
        const specItems = [];
        if (p.servings) {
          specItems.push(`<div class="hero-spec-pill"><i class="fa-solid fa-fire-flame-curved"></i> <span>${escHTML(formatServings(p.servings))}</span></div>`);
        }
        if (p.weight) {
          const isPill = /capsule|tablet|softgel|caps|pill/i.test(p.weight);
          specItems.push(`<div class="hero-spec-pill"><i class="fa-solid ${isPill ? 'fa-pills' : 'fa-weight-scale'}"></i> <span>${escHTML(p.weight)}</span></div>`);
        }
        if (p.flavors && p.flavors.length > 0) {
          const flv = p.flavors[0];
          const safeDot = sanitizeHexColor(flv.color_code, accentColor);
          specItems.push(`
            <div class="hero-spec-pill flavor-spec">
              <span class="flavor-dot" style="background:${safeDot};"></span>
              <span>${p.flavors.length > 1 ? p.flavors.length + ' Flavors' : escHTML(flv.flavor_name)}</span>
            </div>
          `);
        } else {
          specItems.push(`<div class="hero-spec-pill"><i class="fa-solid fa-award"></i> <span>Halal Suitable</span></div>`);
        }
        specsRowEl.innerHTML = specItems.join('');
      }

      if (chipTopText) {
        chipTopText.textContent = p.badge_text ? `${p.badge_text} Formula` : 'Swedish Quality';
      }
      if (chipBottomText) {
        chipBottomText.textContent = (p.flavors && p.flavors.length > 0)
          ? p.flavors[0].flavor_name
          : '100% Pure Potency';
      }

      if (auraGlow) {
        auraGlow.style.background = `radial-gradient(circle, ${hexToRgba(accentColor, 0.35)} 0%, ${hexToRgba(accentColor, 0.08)} 55%, transparent 70%)`;
      }
      if (backdropGlow) {
        backdropGlow.style.background = `radial-gradient(circle, ${hexToRgba(accentColor, 0.22)} 0%, transparent 70%)`;
      }
      if (badgeEl) {
        badgeEl.style.borderColor = hexToRgba(accentColor, 0.45);
        badgeEl.style.boxShadow = `0 4px 16px ${hexToRgba(accentColor, 0.18)}`;
      }
      if (badgeDotEl) {
        badgeDotEl.style.background = accentColor;
        badgeDotEl.style.boxShadow = `0 0 10px ${accentColor}`;
      }

      if (currSlideEl) currSlideEl.textContent = String(index + 1).padStart(2, '0');
      const dots = dotsContainer ? dotsContainer.querySelectorAll('.hero-dot') : [];
      dots.forEach((d, i) => {
        d.classList.toggle('active', i === index);
      });
    }

    if (isInitial) {
      applySlideData();
      return;
    }

    const animElements = [productNameEl, titlePrefixEl, descEl, specsRowEl, productImg];
    if (enterCleanupTimer) clearTimeout(enterCleanupTimer);
    animElements.forEach(el => {
      if (el) {
        el.classList.remove('slide-enter');
        el.classList.add('slide-exit');
      }
    });

    setTimeout(() => {
      applySlideData();

      animElements.forEach(el => {
        if (el) {
          el.classList.remove('slide-exit');
          el.classList.add('slide-enter');
        }
      });

      enterCleanupTimer = setTimeout(() => {
        animElements.forEach(el => {
          if (el) el.classList.remove('slide-enter');
        });
      }, 420);
    }, 180);
  }

  let slideTimer = null;
  function startProgressBar() {
    if (slideTimer) clearTimeout(slideTimer);
    if (progressBar) {
      progressBar.style.transition = 'none';
      progressBar.style.width = '0%';
      void progressBar.offsetWidth;
      if (!isPaused) {
        progressBar.style.transition = `width ${slideDuration}ms linear`;
        progressBar.style.width = '100%';
      }
    }
    if (!isPaused) {
      slideTimer = setTimeout(() => {
        nextSlide();
      }, slideDuration);
    }
  }

  function preloadNextSlide(idx) {
    const nextProd = products[(idx + 1) % products.length];
    if (nextProd && nextProd.primary_image) {
      const img = new Image();
      img.src = `${nextProd.primary_image}?v=22.0`;
    }
  }

  function goToSlide(index) {
    currentIndex = (index + products.length) % products.length;
    renderSlide(currentIndex);
    preloadNextSlide(currentIndex);
    startProgressBar();
  }

  function nextSlide() {
    goToSlide(currentIndex + 1);
  }

  function prevSlide() {
    goToSlide(currentIndex - 1);
  }

  if (nextBtn) nextBtn.addEventListener('click', nextSlide);
  if (prevBtn) prevBtn.addEventListener('click', prevSlide);

  hero.addEventListener('mouseenter', () => {
    isPaused = true;
    if (slideTimer) clearTimeout(slideTimer);
    if (progressBar) {
      const computed = window.getComputedStyle(progressBar);
      progressBar.style.transition = 'none';
      progressBar.style.width = computed.width;
    }
  });

  hero.addEventListener('mouseleave', () => {
    if (isPaused) {
      isPaused = false;
      startProgressBar();
    }
  });

  let touchStartX = 0;
  let touchEndX = 0;
  hero.addEventListener('touchstart', (e) => {
    if (e.changedTouches && e.changedTouches[0]) {
      touchStartX = e.changedTouches[0].screenX;
    }
  }, { passive: true });

  hero.addEventListener('touchend', (e) => {
    if (e.changedTouches && e.changedTouches[0]) {
      touchEndX = e.changedTouches[0].screenX;
      const diff = touchEndX - touchStartX;
      if (Math.abs(diff) > 40) {
        if (diff < 0) nextSlide();
        else prevSlide();
      }
    }
  }, { passive: true });

  renderSlide(0, true);
  preloadNextSlide(0);
  startProgressBar();
}

// ===== HERO BACKGROUND VIDEO (Adaptive 1080p/720p, Zero-Flash, Battery-Aware) =====
function initHeroBackgroundVideo() {
  const video = document.getElementById('hero-bg-video');
  const hero = document.getElementById('hero');
  if (!video || !hero) return;

  const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReducedMotion) return;

  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  const isMobileViewport = window.innerWidth <= 768;

  const desktopMp4 = video.getAttribute('data-src-desktop-mp4') || '';
  const mobileMp4 = video.getAttribute('data-src-mobile-mp4') || desktopMp4;

  let sourceLoaded = false;

  function loadAdaptiveSource() {
    if (sourceLoaded) return;
    sourceLoaded = true;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;

    const primarySrc = (isMobileViewport || saveData) ? mobileMp4 : desktopMp4;
    if (primarySrc) {
      video.src = primarySrc;
      video.addEventListener('error', () => {
        if (desktopMp4 && video.getAttribute('data-fallback-tried') !== '1' && primarySrc !== desktopMp4) {
          video.setAttribute('data-fallback-tried', '1');
          video.src = desktopMp4;
          video.load();
          video.play().catch(() => {});
        }
      });
      video.load();
    }
  }

  function revealVideo() {
    video.classList.add('is-ready');
  }

  video.addEventListener('playing', revealVideo);
  video.addEventListener('loadeddata', () => {
    if (!video.paused) revealVideo();
  });

  function safePlay() {
    loadAdaptiveSource();
    const p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  }

  // Start streaming background MP4 right after initial hero poster/product paint so it never competes with critical load
  let videoStarted = false;
  const startHeroVideo = () => {
    if (videoStarted) return;
    videoStarted = true;
    safePlay();
  };
  if (document.readyState === 'complete') {
    setTimeout(startHeroVideo, 150);
  } else {
    window.addEventListener('load', () => setTimeout(startHeroVideo, 100), { once: true });
    setTimeout(startHeroVideo, 900);
  }

  // Pause automatically when hero leaves viewport (saves GPU/battery while browsing)
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      if (videoStarted && entry.isIntersecting && !document.hidden) {
        safePlay();
      } else if (!entry.isIntersecting && !video.paused) {
        video.pause();
      }
    }, { threshold: 0.1 });
    observer.observe(hero);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (!video.paused) video.pause();
    } else {
      const rect = hero.getBoundingClientRect();
      if (videoStarted && rect.bottom > 0 && rect.top < window.innerHeight) {
        safePlay();
      }
    }
  });
}
