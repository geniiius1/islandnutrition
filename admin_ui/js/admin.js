/* ============================================================
   ISLAND NUTRITION - ADMIN PANEL JAVASCRIPT
   ============================================================ */

// ===== STATE =====
const VALID_ADMIN_PAGES = ['dashboard', 'categories', 'products', 'inquiries', 'settings', 'security'];
let currentPage = 'dashboard';
let adminCsrfToken = '';
let adminMeta = { username: '', totpEnabled: false, adminBase: '/in-portal', adminPathLocked: false };
let categories = [];
let products = [];
let newProductFiles = [];
let removeCategoryImage = false;
let allInquiries = [];
let currentInquiryFilter = 'all';
let adminToastTimer = null;
let productFormDirty = false;
let activeProductEditorTab = 'basics';
let activePreviewMode = 'card';
let pendingProductCategoryFilter = '';
let pendingProductEditorId = null;
let pendingProductEditorTab = 'basics';
let pendingOpenNewProduct = false;
let pendingOpenNewCategory = false;
let _confirmResolver = null;

function getAdminBase() {
  const meta = document.querySelector('meta[name="admin-base"]');
  const val = meta && meta.content ? meta.content.trim().replace(/\/+$/, '') : '';
  if (val && val !== '{{ADMIN_BASE}}') return val;
  if (adminMeta && adminMeta.adminBase) return adminMeta.adminBase;
  const firstSeg = window.location.pathname.split('/').filter(Boolean)[0];
  return firstSeg ? `/${firstSeg}` : '/in-portal';
}

function adminLoginUrl() {
  return `${getAdminBase()}/login`;
}

function adminHomeUrl() {
  return `${getAdminBase()}/`;
}

// ===== HELPER: Check if currently on the login page =====
function isLoginPage() {
  return Boolean(
    document.querySelector('.login-page') ||
    document.getElementById('login-username') ||
    window.location.pathname.endsWith('/login') ||
    window.location.pathname.endsWith('/login.html')
  );
}

function getPageFromHash() {
  const raw = (window.location.hash || '').replace(/^#/, '').trim().toLowerCase();
  return VALID_ADMIN_PAGES.includes(raw) ? raw : 'dashboard';
}

// Broadcast cache invalidation to open showroom tabs immediately
function invalidateShowroomCache() {
  try {
    localStorage.setItem('in_cache_bust', String(Date.now()));
  } catch (_) {}
  try {
    Object.keys(sessionStorage).forEach(k => {
      if (k.startsWith('in_cache_')) sessionStorage.removeItem(k);
    });
  } catch (_) {}
}

// ===== INITIALIZATION =====
document.addEventListener('DOMContentLoaded', () => {
  syncAdminTheme();
  const themeBtn = document.getElementById('admin-theme-btn');
  if (themeBtn) themeBtn.addEventListener('click', toggleAdminTheme);

  if (isLoginPage()) {
    checkLoginAuth();
  } else {
    initSidebar();
    initGlobalAdminListeners();
    checkAuth();
  }
});

function currentAdminTheme() {
  const theme = document.documentElement.getAttribute('data-theme');
  return theme === 'light' ? 'light' : 'dark';
}

function syncAdminTheme() {
  const theme = currentAdminTheme();
  const isDark = theme === 'dark';
  const btn = document.getElementById('admin-theme-btn');
  if (btn) {
    btn.innerHTML = isDark
      ? '<i class="fa-solid fa-sun"></i>'
      : '<i class="fa-solid fa-moon"></i>';
    btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    btn.title = isDark ? 'Light mode' : 'Dark mode';
  }
  const logo = document.getElementById('admin-logo');
  if (logo) {
    logo.src = isDark
      ? '/assets/images/island-logo-white.png'
      : '/assets/images/island-logo-black.png';
  }
}

function toggleAdminTheme() {
  const next = currentAdminTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.removeItem('in_theme');
    localStorage.setItem('in_theme_v2', next);
  } catch (e) {}
  syncAdminTheme();
}

function initGlobalAdminListeners() {
  window.addEventListener('hashchange', () => {
    const targetPage = getPageFromHash();
    if (targetPage !== currentPage) {
      navigateTo(targetPage, false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const confirmModal = document.getElementById('admin-confirm-modal');
      if (confirmModal && confirmModal.classList.contains('open')) {
        resolveAdminConfirm(false);
        return;
      }
      const catModal = document.getElementById('category-modal');
      if (catModal && catModal.classList.contains('open')) {
        closeCategoryModal();
      }
    }

    // Ctrl+S / Cmd+S quick save for open Product or Settings form
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') {
      const prodForm = document.getElementById('product-form');
      if (prodForm && prodForm.offsetParent !== null) {
        e.preventDefault();
        prodForm.requestSubmit();
        return;
      }
      const settingsForm = document.getElementById('settings-form');
      if (settingsForm && settingsForm.offsetParent !== null) {
        e.preventDefault();
        settingsForm.requestSubmit();
      }
    }
  });

  // Wire reusable Confirmation Modal once
  const modal = document.getElementById('admin-confirm-modal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) resolveAdminConfirm(false);
    });
    document.getElementById('admin-confirm-close')?.addEventListener('click', () => resolveAdminConfirm(false));
    document.getElementById('admin-confirm-cancel')?.addEventListener('click', () => resolveAdminConfirm(false));
    document.getElementById('admin-confirm-ok')?.addEventListener('click', () => resolveAdminConfirm(true));
  }
}

function adminConfirm({ title = 'Confirm Action', message = 'Are you sure?', confirmText = 'Confirm', danger = false } = {}) {
  const modal = document.getElementById('admin-confirm-modal');
  if (!modal) return Promise.resolve(window.confirm(message));

  document.getElementById('admin-confirm-title').textContent = title;
  document.getElementById('admin-confirm-message').textContent = message;
  const okBtn = document.getElementById('admin-confirm-ok');
  okBtn.textContent = confirmText;
  okBtn.className = danger ? 'btn-admin btn-admin-danger-solid' : 'btn-admin btn-admin-primary';

  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => okBtn.focus());

  return new Promise(resolve => {
    _confirmResolver = resolve;
  });
}

function resolveAdminConfirm(result) {
  const modal = document.getElementById('admin-confirm-modal');
  if (modal) {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }
  if (_confirmResolver) {
    const fn = _confirmResolver;
    _confirmResolver = null;
    fn(Boolean(result));
  }
}

function togglePasswordField(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  if (btn) {
    btn.innerHTML = showing
      ? '<i class="fa-regular fa-eye"></i>'
      : '<i class="fa-regular fa-eye-slash"></i>';
    btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    btn.title = showing ? 'Show password' : 'Hide password';
  }
}

function splitBilingualText(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) return { en: '', sv: '' };
  const parts = text.split(/\nSvenska\n/);
  return {
    en: (parts[0] || '').trim(),
    sv: parts.slice(1).join('\nSvenska\n').trim()
  };
}

function joinBilingualText(en, sv) {
  const e = String(en || '').trim();
  const s = String(sv || '').trim();
  if (e && s) return `${e}\n\nSvenska\n${s}`;
  return e || s;
}

async function copyToClipboard(text, label = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    showAdminToast(`${label}: ${text}`, 'success');
  } catch (_) {
    showAdminToast('Could not copy automatically', 'error');
  }
}

function markProductFormDirty(isDirty = true) {
  productFormDirty = isDirty;
  const badge = document.getElementById('studio-dirty-badge');
  if (badge) badge.hidden = !isDirty;
}

function quickAddProductFromHeader() {
  if (currentPage === 'products' && document.getElementById('product-form-container')) {
    showProductForm(null, 'basics');
    return;
  }
  pendingOpenNewProduct = true;
  navigateTo('products');
}

function quickAddCategoryFromDashboard() {
  pendingOpenNewCategory = true;
  navigateTo('categories');
}

function quickEditProductFromDashboard(id, tab = 'basics') {
  pendingProductEditorId = id;
  pendingProductEditorTab = tab;
  navigateTo('products');
}

function openProductsForCategory(catId) {
  pendingProductCategoryFilter = String(catId || '');
  navigateTo('products');
}

// ===== AUTH =====
async function checkAuth() {
  try {
    const res = await fetch('/api/admin/check', { cache: 'no-store' });
    const data = await res.json();
    if (!data.authenticated) {
      window.location.href = adminLoginUrl();
      return;
    }
    adminCsrfToken = data.csrfToken || '';
    adminMeta = {
      username: data.username || '',
      totpEnabled: Boolean(data.totpEnabled),
      adminBase: data.adminBase || getAdminBase(),
      adminPathLocked: Boolean(data.adminPathLocked)
    };
    const usernameEl = document.getElementById('admin-username');
    if (usernameEl) usernameEl.textContent = data.username;
    fetchInquiriesBadge();
    navigateTo(getPageFromHash(), false);
  } catch {
    window.location.href = adminLoginUrl();
  }
}

async function fetchInquiriesBadge() {
  try {
    const stats = await fetchAPI('/api/admin/stats');
    if (stats && stats.unreadInquiries !== undefined) {
      updateInquiriesBadge(stats.unreadInquiries);
    }
  } catch (_) {
    // Non-blocking
  }
}

function updateInquiriesBadge(count) {
  const badge = document.getElementById('sidebar-inquiries-badge');
  if (!badge) return;
  const num = parseInt(count, 10) || 0;
  if (num > 0) {
    badge.textContent = num > 99 ? '99+' : num;
    badge.style.display = 'inline-flex';
  } else {
    badge.style.display = 'none';
  }
}

async function checkLoginAuth() {
  try {
    const res = await fetch('/api/admin/check', { cache: 'no-store' });
    const data = await res.json();
    if (data.authenticated) {
      window.location.href = data.adminBase ? `${data.adminBase}/` : adminHomeUrl();
    }
  } catch {
    // Stay on login page
  }
}

function resetLoginToCredentials() {
  const credForm = document.getElementById('login-credentials-form');
  const totpForm = document.getElementById('login-2fa-form');
  const errorEl = document.getElementById('login-error');
  if (errorEl) errorEl.style.display = 'none';
  if (totpForm) {
    totpForm.style.display = 'none';
    totpForm.reset();
  }
  if (credForm) credForm.style.display = 'block';
  const submitBtn = document.getElementById('login-submit-btn');
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Sign In to Dashboard';
  }
  document.getElementById('login-password')?.focus();
}

async function handleLogin(e) {
  e.preventDefault();
  const errorEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit-btn') || e.target.querySelector('button[type="submit"]');
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;

  if (errorEl) errorEl.style.display = 'none';

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in...';
    }
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Login failed');

    if (data.requires2fa) {
      const credForm = document.getElementById('login-credentials-form');
      const totpForm = document.getElementById('login-2fa-form');
      if (credForm) credForm.style.display = 'none';
      if (totpForm) totpForm.style.display = 'block';
      setTimeout(() => document.getElementById('login-2fa-code')?.focus(), 40);
      return;
    }

    window.location.href = data.adminBase ? `${data.adminBase}/` : adminHomeUrl();
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = err.message || 'Login failed';
      errorEl.style.display = 'block';
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In to Dashboard';
    }
  }
}

async function handleVerify2fa(e) {
  e.preventDefault();
  const errorEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-2fa-submit-btn');
  const code = (document.getElementById('login-2fa-code')?.value || '').trim();

  if (errorEl) errorEl.style.display = 'none';

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Verifying...';
    }
    const res = await fetch('/api/admin/login/verify-2fa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Verification failed');
    window.location.href = data.adminBase ? `${data.adminBase}/` : adminHomeUrl();
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = err.message || 'Verification failed';
      errorEl.style.display = 'block';
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Verify & Sign In';
    }
    document.getElementById('login-2fa-code')?.select();
  }
}

async function logout() {
  try {
    const res = await fetch('/api/admin/logout', {
      method: 'POST',
      headers: adminCsrfToken ? { 'X-CSRF-Token': adminCsrfToken } : {}
    });
    const data = await res.json().catch(() => ({}));
    window.location.href = data.adminBase ? `${data.adminBase}/login` : adminLoginUrl();
    return;
  } catch (_) {}
  window.location.href = adminLoginUrl();
}

// ===== SIDEBAR =====
function initSidebar() {
  const toggle = document.querySelector('.sidebar-toggle');
  const sidebar = document.querySelector('.admin-sidebar');
  const overlay = document.querySelector('.sidebar-overlay');

  if (toggle && sidebar && overlay) {
    toggle.addEventListener('click', () => {
      sidebar.classList.toggle('open');
      overlay.classList.toggle('open');
    });
  }

  if (overlay && sidebar) {
    overlay.addEventListener('click', () => {
      sidebar.classList.remove('open');
      overlay.classList.remove('open');
    });
  }
}

// ===== NAVIGATION =====
async function navigateTo(page, updateHash = true) {
  if (!VALID_ADMIN_PAGES.includes(page)) page = 'dashboard';

  if (productFormDirty && page !== currentPage) {
    const leave = await adminConfirm({
      title: 'Unsaved Changes',
      message: 'You have unsaved edits in the product editor. Leave without saving?',
      confirmText: 'Leave Anyway',
      danger: true
    });
    if (!leave) return;
    productFormDirty = false;
  }

  currentPage = page;

  if (updateHash && window.location.hash !== `#${page}`) {
    history.replaceState(null, '', `#${page}`);
  }

  document.querySelectorAll('.sidebar-link').forEach(l => l.classList.remove('active'));
  const activeLink = document.querySelector(`[data-page="${page}"]`);
  if (activeLink) activeLink.classList.add('active');

  const sidebar = document.querySelector('.admin-sidebar');
  const overlay = document.querySelector('.sidebar-overlay');
  if (sidebar) sidebar.classList.remove('open');
  if (overlay) overlay.classList.remove('open');

  const headerTitle = document.getElementById('header-title');
  const content = document.getElementById('admin-content');

  switch (page) {
    case 'dashboard':
      if (headerTitle) headerTitle.textContent = 'Home';
      loadDashboard(content);
      break;
    case 'categories':
      if (headerTitle) headerTitle.textContent = 'Categories';
      loadCategoriesPage(content);
      break;
    case 'products':
      if (headerTitle) headerTitle.textContent = 'Products';
      loadProductsPage(content);
      break;
    case 'inquiries':
      if (headerTitle) headerTitle.textContent = 'Messages';
      loadInquiriesPage(content);
      break;
    case 'settings':
      if (headerTitle) headerTitle.textContent = 'Settings';
      loadSettingsPage(content);
      break;
    case 'security':
      if (headerTitle) headerTitle.textContent = 'Security & Access';
      loadSecurityPage(content);
      break;
  }
}

// ===== DASHBOARD =====
async function loadDashboard(container) {
  try {
    const stats = await fetchAPI('/api/admin/stats');
    if (!stats) return;
    if (stats.unreadInquiries !== undefined) {
      updateInquiriesBadge(stats.unreadInquiries);
    }

    const totalProds = Number(stats.products) || 0;
    const nfReady = Number(stats.nutritionReadyCount) || 0;
    const unreadCount = Number(stats.unreadInquiries) || 0;
    const securityTipHtml = (adminMeta.username && adminMeta.username.toLowerCase() === 'admin')
      ? `
        <div class="security-tip-banner">
          <div>
            <strong style="display:flex;align-items:center;gap:8px;font-size:0.92rem;">
              <i class="fa-solid fa-shield-halved" style="color:#f59e0b;"></i>
              Quick Security Tip: Customize your admin username &amp; portal link
            </strong>
            <p>Your private portal is active at <code>${escHTML(getAdminBase())}/login</code>. Rename the default <strong>admin</strong> username or turn on optional 2FA in seconds.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn-admin btn-admin-secondary" onclick="copyToClipboard(window.location.origin + getAdminBase() + '/login', 'Portal login link copied')">
              <i class="fa-regular fa-copy"></i> Copy Link
            </button>
            <button type="button" class="btn-admin btn-admin-primary" onclick="navigateTo('security')">
              <i class="fa-solid fa-shield-halved"></i> Open Security
            </button>
          </div>
        </div>
      `
      : '';

    container.innerHTML = `
      ${securityTipHtml}
      <div class="dash-welcome-bar">
        <div>
          <h2 class="dash-welcome-title">Catalog Control Center</h2>
          <p class="dash-welcome-sub">Manage products, build Nutrition Facts tables, and respond to customer inquiries in seconds.</p>
        </div>
        <div class="dash-welcome-actions">
          <button type="button" class="btn-admin btn-admin-primary" onclick="quickAddProductFromHeader()">
            <i class="fa-solid fa-plus"></i> New Product
          </button>
          <button type="button" class="btn-admin btn-admin-secondary" onclick="quickAddCategoryFromDashboard()">
            <i class="fa-solid fa-folder-plus"></i> New Category
          </button>
          <button type="button" class="btn-admin btn-admin-secondary" onclick="navigateTo('security')">
            <i class="fa-solid fa-shield-halved"></i> Security
          </button>
        </div>
      </div>

      <div class="kpi-grid">
        <button type="button" class="kpi-card" onclick="navigateTo('products')">
          <div class="kpi-top">
            <span class="kpi-label">Catalog Products</span>
            <span class="kpi-icon"><i class="fa-solid fa-boxes-stacked"></i></span>
          </div>
          <div class="kpi-value">${totalProds}</div>
          <div class="kpi-foot"><span class="kpi-pill kpi-pill--bronze"><i class="fa-solid fa-table-cells"></i> ${nfReady}/${totalProds} Nutrition Labels</span></div>
        </button>

        <button type="button" class="kpi-card" onclick="navigateTo('products')">
          <div class="kpi-top">
            <span class="kpi-label">Homepage Showcase</span>
            <span class="kpi-icon"><i class="fa-solid fa-star"></i></span>
          </div>
          <div class="kpi-value">${Number(stats.heroCount) || 0} <span class="kpi-unit">Hero</span></div>
          <div class="kpi-foot"><span class="kpi-pill">${Number(stats.featuredCount) || 0} Featured on carousel</span></div>
        </button>

        <button type="button" class="kpi-card" onclick="navigateTo('categories')">
          <div class="kpi-top">
            <span class="kpi-label">Categories</span>
            <span class="kpi-icon"><i class="fa-solid fa-folder-open"></i></span>
          </div>
          <div class="kpi-value">${Number(stats.categories) || 0}</div>
          <div class="kpi-foot"><span class="kpi-pill">Organize storefront navigation</span></div>
        </button>

        <button type="button" class="kpi-card ${unreadCount > 0 ? 'kpi-card--alert' : ''}" onclick="navigateTo('inquiries')">
          <div class="kpi-top">
            <span class="kpi-label">Customer Messages</span>
            <span class="kpi-icon"><i class="fa-solid fa-envelope"></i></span>
          </div>
          <div class="kpi-value">${unreadCount > 0 ? unreadCount : Number(stats.inquiries) || 0}</div>
          <div class="kpi-foot">
            ${unreadCount > 0
              ? `<span class="kpi-pill kpi-pill--emerald">${unreadCount} unread waiting</span>`
              : `<span class="kpi-pill">All caught up · ${Number(stats.inquiries) || 0} total</span>`}
          </div>
        </button>
      </div>

      <div class="dashboard-split-grid">
        <!-- Recent Products (Clickable -> Edit straight away!) -->
        <div class="admin-card">
          <div class="admin-card-header">
            <div>
              <h3 class="admin-card-title"><i class="fa-solid fa-boxes-stacked" style="margin-right:8px; font-size:0.9rem; color:var(--admin-text-muted);"></i> Quick Edit Products</h3>
              <p class="card-lead">Click any product to jump straight into its editor.</p>
            </div>
            <button type="button" class="btn-admin btn-admin-secondary" onclick="navigateTo('products')">View All</button>
          </div>
          ${stats.recentProducts && stats.recentProducts.length > 0 ? `
            <ul class="activity-list dash-product-list">
              ${stats.recentProducts.map(p => `
                <li class="activity-item dash-product-row" onclick="quickEditProductFromDashboard(${Number(p.id)})">
                  ${p.primary_image
                    ? `<img class="dash-prod-thumb" src="${escHTML(p.primary_image)}" alt="${escHTML(p.name)}" loading="lazy">`
                    : `<span class="dash-prod-thumb dash-prod-thumb--empty"><i class="fa-solid fa-box"></i></span>`
                  }
                  <div class="activity-text">
                    <strong>${escHTML(p.name)}</strong>
                    <div class="dash-prod-meta">${escHTML(p.category_name || 'Showroom')}${p.weight ? ` · ${escHTML(p.weight)}` : ''}${p.servings ? ` · ${escHTML(p.servings)} srv` : ''}</div>
                  </div>
                  <span class="dash-row-action">Edit <i class="fa-solid fa-chevron-right"></i></span>
                </li>
              `).join('')}
            </ul>
          ` : `
            <div style="padding: 40px; text-align: center; color: var(--admin-text-muted);">
              <p>No products yet. Click "New Product" above to add your first supplement.</p>
            </div>
          `}
        </div>

        <!-- Recent Inquiries -->
        <div class="admin-card">
          <div class="admin-card-header">
            <div>
              <div style="display:flex; align-items:center; gap:8px;">
                <h3 class="admin-card-title"><i class="fa-solid fa-inbox" style="margin-right:8px; font-size:0.9rem; color:#10b981;"></i> Latest Messages</h3>
                ${unreadCount > 0 ? `<span class="inquiry-status-pill unread" style="font-size:0.7rem; padding:2px 8px;">${unreadCount} Unread</span>` : ''}
              </div>
              <p class="card-lead">Wholesale and product questions from the storefront.</p>
            </div>
            <button type="button" class="btn-admin btn-admin-secondary" onclick="navigateTo('inquiries')">Open Inbox</button>
          </div>
          ${stats.recentInquiries && stats.recentInquiries.length > 0 ? `
            <ul class="activity-list">
              ${stats.recentInquiries.map(inq => `
                <li class="activity-item" style="cursor:pointer;" onclick="navigateTo('inquiries')">
                  <span class="activity-dot" style="background:${inq.status === 'unread' ? '#10b981' : '#a1a1aa'}; box-shadow:${inq.status === 'unread' ? '0 0 8px rgba(16,185,129,0.6)' : 'none'};"></span>
                  <span class="activity-text">
                    <strong>${escHTML(inq.name)}</strong>${inq.company ? ` <span class="inquiry-company-tag">${escHTML(inq.company)}</span>` : ''}
                    ${inq.message ? `<div style="font-size:0.78rem; color:var(--admin-text-muted); margin-top:3px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">"${escHTML(inq.message)}"</div>` : ''}
                  </span>
                  <span class="activity-time">${formatDate(inq.created_at)}</span>
                </li>
              `).join('')}
            </ul>
          ` : `
            <div style="padding: 40px; text-align: center; color: var(--admin-text-muted);">
              <p style="font-size: 1.5rem; margin-bottom: 6px;"><i class="fa-regular fa-envelope"></i></p>
              <p>No inquiries yet. Messages from the contact form will appear here.</p>
            </div>
          `}
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = '<p>Failed to load dashboard</p>';
  }
}

// ===== CATEGORIES PAGE =====
async function loadCategoriesPage(container) {
  try {
    categories = (await fetchAPI('/api/categories')) || [];

    container.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header">
          <h3 class="admin-card-title">All Categories (${categories.length})</h3>
          <button type="button" class="btn-admin btn-admin-primary" onclick="showCategoryModal()"><i class="fa-solid fa-plus" style="margin-right:6px;"></i> Add Category</button>
        </div>
        ${categories.length > 0 ? `
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th style="width:70px;">Image</th>
                  <th>Name</th>
                  <th>Products</th>
                  <th>Order</th>
                  <th style="text-align:right;">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${categories.map(cat => `
                  <tr>
                    <td>
                      ${cat.image || cat.preview_image
                        ? `<img class="table-image" src="${escHTML(cat.image || cat.preview_image)}" alt="${escHTML(cat.name)}" loading="lazy">`
                        : '<div class="table-image" style="display:flex;align-items:center;justify-content:center;font-size:1.2rem;color:var(--admin-text-muted);"><i class="fa-solid fa-folder"></i></div>'
                      }
                    </td>
                    <td><strong>${escHTML(cat.name)}</strong></td>
                    <td>
                      <button type="button" class="admin-count-pill admin-count-pill--link" onclick="openProductsForCategory(${Number(cat.id)})" title="View products in ${escHTML(cat.name)}">
                        ${Number(cat.product_count) || 0} products <i class="fa-solid fa-arrow-right"></i>
                      </button>
                    </td>
                    <td>${Number(cat.sort_order) || 0}</td>
                    <td style="text-align:right;">
                      <div class="table-actions" style="justify-content:flex-end;">
                        <a href="/category.html?id=${Number(cat.id)}" target="_blank" rel="noopener noreferrer" class="btn-table btn-table-view" title="View Category in Showroom">
                          <i class="fa-solid fa-arrow-up-right-from-square"></i>
                        </a>
                        <button type="button" class="btn-table btn-table-edit" onclick="showCategoryModal(${Number(cat.id)})"><i class="fa-solid fa-pen-to-square"></i> Edit</button>
                        <button type="button" class="btn-table btn-table-delete" onclick="deleteCategory(${Number(cat.id)})" title="Delete Category"><i class="fa-solid fa-trash-can"></i></button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <div style="padding: 60px 20px; text-align: center; color: var(--admin-text-muted);">
            <p style="font-size: 2rem; margin-bottom: 8px;"><i class="fa-solid fa-folder-open"></i></p>
            <p>No categories yet. Click "Add Category" to get started.</p>
          </div>
        `}
      </div>

      <!-- Category Modal -->
      <div class="modal-overlay" id="category-modal">
        <div class="modal">
          <div class="modal-header">
            <h3 class="modal-title" id="category-modal-title">Add Category</h3>
            <button type="button" class="modal-close" onclick="closeCategoryModal()" aria-label="Close modal"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <form id="category-form" onsubmit="saveCategory(event)">
            <div class="modal-body">
              <input type="hidden" id="category-id">
              <div class="form-group">
                <label for="category-name">Category Name *</label>
                <input type="text" id="category-name" required placeholder="e.g., Whey Protein">
              </div>
              <div class="form-group">
                <label for="category-description">Description</label>
                <textarea id="category-description" placeholder="Brief description of this category..."></textarea>
              </div>
              <div class="form-group">
                <label>Category Image</label>
                <div class="image-upload-area" id="category-image-upload">
                  <div class="image-upload-icon"><i class="fa-solid fa-cloud-arrow-up"></i></div>
                  <div class="image-upload-text">Click or drag to upload</div>
                  <div class="image-upload-hint">JPG, PNG, or WebP. The photo is saved as you upload it.</div>
                  <input type="file" id="category-image" accept="image/jpeg,image/png,image/gif,image/webp">
                </div>
                <div class="image-preview-grid" id="category-image-preview"></div>
              </div>
              <div class="form-group">
                <label for="category-order">Sort Order</label>
                <input type="number" id="category-order" value="0" min="0">
                <div class="form-hint">Lower numbers appear first</div>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn-admin btn-admin-secondary" onclick="closeCategoryModal()">Cancel</button>
              <button type="submit" class="btn-admin btn-admin-primary" id="category-submit-btn">Save Category</button>
            </div>
          </form>
        </div>
      </div>
    `;

    const modalOverlay = document.getElementById('category-modal');
    if (modalOverlay) {
      modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) closeCategoryModal();
      });
    }

    setupCategoryImageUpload('category-image', 'category-image-upload', 'category-image-preview');
    if (pendingOpenNewCategory) {
      pendingOpenNewCategory = false;
      showCategoryModal();
    }
  } catch (err) {
    container.innerHTML = '<p>Failed to load categories</p>';
  }
}

function showCategoryModal(id = null) {
  const modal = document.getElementById('category-modal');
  const title = document.getElementById('category-modal-title');
  const form = document.getElementById('category-form');
  const preview = document.getElementById('category-image-preview');
  const fileInput = document.getElementById('category-image');

  removeCategoryImage = false;
  if (preview) preview.innerHTML = '';
  if (fileInput) fileInput.value = '';

  if (id) {
    const cat = categories.find(c => Number(c.id) === Number(id));
    if (!cat) return;
    title.textContent = 'Edit Category';
    document.getElementById('category-id').value = cat.id;
    document.getElementById('category-name').value = cat.name || '';
    document.getElementById('category-description').value = cat.description || '';
    document.getElementById('category-order').value = cat.sort_order || 0;

    if (cat.image) {
      preview.innerHTML = `
        <div class="image-preview-item">
          <img src="${escHTML(cat.image)}" alt="Category image">
          <button type="button" class="image-preview-remove" onclick="clearCategoryImagePreview()" title="Remove Custom Category Image"><i class="fa-solid fa-xmark"></i></button>
        </div>
      `;
    } else if (cat.preview_image) {
      preview.innerHTML = `
        <div style="display:flex; align-items:center; gap:12px; font-size:0.78rem; color:var(--admin-text-muted);">
          <div class="image-preview-item" style="width:72px; height:72px; opacity:0.85;">
            <img src="${escHTML(cat.preview_image)}" alt="Auto preview">
          </div>
          <span>Using automatic preview from the first product in this category. Upload an image above to override.</span>
        </div>
      `;
    }
  } else {
    title.textContent = 'Add Category';
    form.reset();
    document.getElementById('category-id').value = '';
  }

  modal.classList.add('open');
}

function clearCategoryImagePreview() {
  const preview = document.getElementById('category-image-preview');
  const fileInput = document.getElementById('category-image');
  if (preview) preview.innerHTML = '';
  if (fileInput) fileInput.value = '';
  removeCategoryImage = true;
}

function closeCategoryModal() {
  const modal = document.getElementById('category-modal');
  if (modal) modal.classList.remove('open');
}

async function saveCategory(e) {
  e.preventDefault();
  const id = document.getElementById('category-id').value;
  const submitBtn = document.getElementById('category-submit-btn');
  const formData = new FormData();
  formData.append('name', document.getElementById('category-name').value.trim());
  formData.append('description', document.getElementById('category-description').value.trim());
  formData.append('sort_order', document.getElementById('category-order').value);

  const fileInput = document.getElementById('category-image');
  if (fileInput && fileInput.files[0]) {
    formData.append('image', fileInput.files[0]);
  } else if (id && removeCategoryImage) {
    formData.append('remove_image', '1');
  }

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';
    }
    const url = id ? `/api/admin/categories/${id}` : '/api/admin/categories';
    const method = id ? 'PUT' : 'POST';
    await fetchMutate(url, { method, body: formData });

    invalidateShowroomCache();
    showAdminToast(id ? 'Category updated!' : 'Category created!', 'success');
    closeCategoryModal();
    loadCategoriesPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save Category';
    }
  }
}

async function deleteCategory(id) {
  const cat = categories.find(c => Number(c.id) === Number(id));
  const name = cat ? cat.name : `#${id}`;
  const confirmed = await adminConfirm({
    title: 'Delete Category',
    message: `Delete "${name}" and all products inside it? This cannot be undone.`,
    confirmText: 'Delete Category',
    danger: true
  });
  if (!confirmed) return;

  try {
    await fetchMutate(`/api/admin/categories/${id}`, { method: 'DELETE' });
    invalidateShowroomCache();
    showAdminToast('Category deleted', 'success');
    loadCategoriesPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
  }
}

// ===== PRODUCTS PAGE =====
async function loadProductsPage(container) {
  try {
    const [prodList, catList] = await Promise.all([
      fetchAPI('/api/products'),
      fetchAPI('/api/categories')
    ]);
    products = prodList || [];
    categories = catList || [];

    container.innerHTML = `
      <div class="admin-card" id="products-list-card" style="margin-bottom: 24px;">
        <div class="admin-card-header">
          <div>
            <h3 class="admin-card-title">Products <span class="admin-count-pill" id="admin-product-count-badge">${products.length}</span></h3>
            <p class="card-lead">Click Hero or Featured pills to toggle homepage visibility instantly, click a label badge to edit tables, or duplicate any product.</p>
          </div>
          <button type="button" class="btn-admin btn-admin-primary" onclick="showProductForm(null, 'basics')"><i class="fa-solid fa-plus" style="margin-right:6px;"></i> Add Product</button>
        </div>

        <!-- Filter, Search & Sort Toolbar -->
        <div class="admin-filter-bar">
          <div class="admin-search-wrap">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="admin-product-search" class="admin-search-input" placeholder="Search by product name, flavor, or size..." oninput="filterAdminProducts()">
          </div>

          <div class="admin-filter-controls">
            <select id="admin-category-filter" class="admin-filter-select" onchange="filterAdminProducts()">
              <option value="">All Categories (${categories.length})</option>
              ${categories.map(c => `
                <option value="${Number(c.id)}">${escHTML(c.name)}</option>
              `).join('')}
            </select>

            <select id="admin-status-filter" class="admin-filter-select" onchange="filterAdminProducts()">
              <option value="">All Statuses</option>
              <option value="hero">Hero Slider</option>
              <option value="featured">Featured Row</option>
              <option value="badge">Has Corner Badge</option>
              <option value="no-nf">Missing Nutrition Table</option>
            </select>

            <select id="admin-sort-filter" class="admin-filter-select" onchange="sortAndRenderAdminProducts()">
              <option value="default">Sort: Storefront Order</option>
              <option value="name-asc">Sort: Name (A–Z)</option>
              <option value="newest">Sort: Newest First</option>
              <option value="category">Sort: Category</option>
            </select>

            <button type="button" class="btn-admin btn-admin-secondary btn-clear-filters" id="btn-clear-filters" onclick="clearProductFilters()" style="display:none; padding:8px 12px; font-size:0.8rem;">
              <i class="fa-solid fa-rotate-left"></i> Reset
            </button>
          </div>

          <div class="admin-filter-stats" id="admin-filter-stats">
            Showing <strong id="admin-shown-count">${products.length}</strong> of ${products.length}
          </div>
        </div>

        ${products.length > 0 ? `
          <div class="admin-table-wrap">
            <table class="admin-table" id="admin-products-table">
              <thead>
                <tr>
                  <th style="width:72px;">Photo</th>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Nutrition Label</th>
                  <th>Homepage (1-Click)</th>
                  <th style="text-align:right;">Actions</th>
                </tr>
              </thead>
              <tbody id="admin-products-tbody">
                ${renderProductRows(products)}
              </tbody>
            </table>
          </div>
          <div id="admin-no-results" style="display:none; padding: 50px 20px; text-align: center; color: var(--admin-text-muted);">
            <p style="font-size: 2rem; margin-bottom: 8px;"><i class="fa-solid fa-filter-circle-xmark"></i></p>
            <p style="font-size: 1rem; color:var(--admin-text); font-weight:600; margin-bottom:4px;">No matching products</p>
            <p style="font-size: 0.85rem; margin-bottom: 16px;">Try adjusting your search query or filters.</p>
            <button type="button" class="btn-admin btn-admin-secondary" onclick="clearProductFilters()">Clear All Filters</button>
          </div>
        ` : `
          <div style="padding: 60px 20px; text-align: center; color: var(--admin-text-muted);">
            <p style="font-size: 2rem; margin-bottom: 8px;"><i class="fa-solid fa-boxes-stacked"></i></p>
            <p>No products yet. ${categories.length === 0 ? 'Create a category first, then add products.' : 'Click "Add Product" to get started.'}</p>
          </div>
        `}
      </div>

      <div id="product-form-container" style="display:none;"></div>
    `;

    // Apply deep-link actions from Dashboard / Categories / Header
    if (pendingProductCategoryFilter) {
      const catSel = document.getElementById('admin-category-filter');
      if (catSel) catSel.value = pendingProductCategoryFilter;
      pendingProductCategoryFilter = '';
      filterAdminProducts();
    }
    if (pendingOpenNewProduct) {
      pendingOpenNewProduct = false;
      showProductForm(null, 'basics');
    } else if (pendingProductEditorId) {
      const targetId = pendingProductEditorId;
      const targetTab = pendingProductEditorTab || 'basics';
      pendingProductEditorId = null;
      pendingProductEditorTab = 'basics';
      showProductForm(targetId, targetTab);
    }
  } catch (err) {
    container.innerHTML = '<p>Failed to load products</p>';
  }
}

function renderProductRows(list) {
  return list.map(p => {
    const catIds = Array.isArray(p.category_ids) && p.category_ids.length
      ? p.category_ids
      : (p.category_id ? [p.category_id] : []);
    const catNames = Array.isArray(p.category_names) && p.category_names.length
      ? p.category_names
      : (p.category_name ? [p.category_name] : ['None']);
    const searchBlob = `${p.name || ''} ${catNames.join(' ')} ${p.flavor_names || ''} ${p.weight || ''} ${p.servings || ''}`.toLowerCase();
    const nfSum = p.nutrition_summary || { tables: 0, rows: 0, style: '' };
    const hasNf = nfSum.tables > 0;

    return `
      <tr class="admin-product-row"
          data-id="${Number(p.id)}"
          data-category-id="${p.category_id || ''}"
          data-category-ids="${catIds.join(',')}"
          data-featured="${p.is_featured ? '1' : '0'}"
          data-hero="${p.is_hero ? '1' : '0'}"
          data-badge="${p.is_new || p.badge_text ? '1' : '0'}"
          data-has-nf="${hasNf ? '1' : '0'}"
          data-search="${escHTML(searchBlob)}">
        <td>
          ${p.primary_image
            ? `<img class="table-image" src="${escHTML(p.primary_image)}" alt="${escHTML(p.name)}" loading="lazy">`
            : '<div class="table-image table-image--empty"><i class="fa-solid fa-box"></i></div>'
          }
        </td>
        <td>
          <div class="product-cell-name product-cell-link" onclick="showProductForm(${Number(p.id)}, 'basics')">${escHTML(p.name)}</div>
          <div class="product-cell-meta">
            ${p.flavor_names ? escHTML(p.flavor_names) : 'Unflavoured'}
            ${p.weight ? ` · ${escHTML(p.weight)}` : ''}
            ${p.servings ? ` · ${escHTML(String(p.servings).toLowerCase().includes('serving') ? p.servings : p.servings + ' servings')}` : ''}
          </div>
        </td>
        <td>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">
            ${catNames.map(cn => `<span class="admin-category-tag">${escHTML(cn)}</span>`).join('')}
          </div>
        </td>
        <td>
          <button type="button" class="nf-status-pill ${hasNf ? 'is-ready' : 'is-empty'}" onclick="showProductForm(${Number(p.id)}, 'nutrition')" title="Edit Nutrition Facts tables">
            <i class="fa-solid ${hasNf ? 'fa-table-cells' : 'fa-plus'}"></i>
            ${hasNf ? `${nfSum.tables} Table${nfSum.tables > 1 ? 's' : ''} · ${nfSum.rows} row${nfSum.rows === 1 ? '' : 's'}` : 'Add Table'}
          </button>
        </td>
        <td>
          <div class="quick-toggle-group">
            <button type="button" class="quick-toggle-pill ${p.is_hero ? 'active-hero' : ''}" onclick="quickToggleProductFlag(${Number(p.id)}, 'is_hero', this)" title="Toggle Homepage Hero Slider">
              <span class="qt-dot"></span> Hero
            </button>
            <button type="button" class="quick-toggle-pill ${p.is_featured ? 'active-featured' : ''}" onclick="quickToggleProductFlag(${Number(p.id)}, 'is_featured', this)" title="Toggle Featured Carousel">
              <span class="qt-dot"></span> Featured
            </button>
          </div>
        </td>
        <td style="text-align:right;">
          <div class="table-actions" style="justify-content:flex-end;">
            <a href="/product.html?id=${Number(p.id)}" target="_blank" rel="noopener noreferrer" class="btn-table btn-table-view" title="Open on live website">
              <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </a>
            <button type="button" class="btn-table btn-table-view" onclick="duplicateProduct(${Number(p.id)})" title="Duplicate product (clones tables, flavor & photo)">
              <i class="fa-regular fa-copy"></i>
            </button>
            <button type="button" class="btn-table btn-table-edit" onclick="showProductForm(${Number(p.id)}, 'basics')">
              <i class="fa-solid fa-pen-to-square"></i> Edit
            </button>
            <button type="button" class="btn-table btn-table-delete" onclick="deleteProduct(${Number(p.id)})" title="Delete Product">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

async function quickToggleProductFlag(id, field, btn) {
  const prod = products.find(p => Number(p.id) === Number(id));
  if (!prod) return;
  const nextVal = prod[field] ? 0 : 1;
  btn.disabled = true;
  try {
    await fetchMutate(`/api/admin/products/${id}/quick`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [field]: nextVal })
    });
    prod[field] = nextVal;
    const row = btn.closest('.admin-product-row');
    if (field === 'is_hero') {
      btn.classList.toggle('active-hero', Boolean(nextVal));
      if (row) row.dataset.hero = nextVal ? '1' : '0';
    } else if (field === 'is_featured') {
      btn.classList.toggle('active-featured', Boolean(nextVal));
      if (row) row.dataset.featured = nextVal ? '1' : '0';
    }
    invalidateShowroomCache();
    const label = field === 'is_hero' ? 'Hero slider' : 'Featured row';
    showAdminToast(`${prod.name}: ${nextVal ? 'Added to' : 'Removed from'} ${label}`, 'success');
    filterAdminProducts();
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function duplicateProduct(id) {
  const prod = products.find(p => Number(p.id) === Number(id));
  const name = prod ? prod.name : `#${id}`;
  try {
    showAdminToast(`Duplicating "${name}"...`, 'success');
    const res = await fetchMutate(`/api/admin/products/${id}/duplicate`, { method: 'POST' });
    invalidateShowroomCache();
    showAdminToast(`Created "${res.name}" — opening editor`, 'success');
    const freshList = await fetchAPI('/api/products');
    if (freshList) products = freshList;
    showProductForm(res.id, 'basics');
  } catch (err) {
    showAdminToast(err.message, 'error');
  }
}

function sortAndRenderAdminProducts() {
  const mode = document.getElementById('admin-sort-filter')?.value || 'default';
  const sorted = [...products];
  if (mode === 'name-asc') {
    sorted.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  } else if (mode === 'newest') {
    sorted.sort((a, b) => Number(b.id) - Number(a.id));
  } else if (mode === 'category') {
    sorted.sort((a, b) => String(a.category_name || '').localeCompare(String(b.category_name || '')) || String(a.name || '').localeCompare(String(b.name || '')));
  } else {
    sorted.sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || String(a.name || '').localeCompare(String(b.name || '')));
  }
  const tbody = document.getElementById('admin-products-tbody');
  if (tbody) tbody.innerHTML = renderProductRows(sorted);
  filterAdminProducts();
}

function filterAdminProducts() {
  const query = (document.getElementById('admin-product-search')?.value || '').trim().toLowerCase();
  const categoryId = document.getElementById('admin-category-filter')?.value || '';
  const status = document.getElementById('admin-status-filter')?.value || '';

  const rows = document.querySelectorAll('#admin-products-tbody .admin-product-row');
  let visibleCount = 0;

  rows.forEach(row => {
    const rowSearch = row.dataset.search || '';
    const rowCat = row.dataset.categoryId || '';
    const rowCatIds = (row.dataset.categoryIds || rowCat).split(',').filter(Boolean);
    const isFeatured = row.dataset.featured === '1';
    const isHero = row.dataset.hero === '1';
    const isBadged = row.dataset.badge === '1';
    const hasNf = row.dataset.hasNf === '1';

    const matchesQuery = !query || rowSearch.includes(query);
    const matchesCat = !categoryId || rowCat === categoryId || rowCatIds.includes(categoryId);
    let matchesStatus = true;
    if (status === 'featured') matchesStatus = isFeatured;
    else if (status === 'hero') matchesStatus = isHero;
    else if (status === 'badge') matchesStatus = isBadged;
    else if (status === 'no-nf') matchesStatus = !hasNf;

    if (matchesQuery && matchesCat && matchesStatus) {
      row.style.display = '';
      visibleCount++;
    } else {
      row.style.display = 'none';
    }
  });

  const shownCountEl = document.getElementById('admin-shown-count');
  if (shownCountEl) shownCountEl.textContent = visibleCount;

  const noResultsEl = document.getElementById('admin-no-results');
  const tableEl = document.getElementById('admin-products-table');
  if (noResultsEl && tableEl) {
    if (visibleCount === 0 && rows.length > 0) {
      noResultsEl.style.display = 'block';
      tableEl.style.display = 'none';
    } else {
      noResultsEl.style.display = 'none';
      tableEl.style.display = '';
    }
  }

  const clearBtn = document.getElementById('btn-clear-filters');
  if (clearBtn) {
    clearBtn.style.display = (query || categoryId || status) ? 'inline-flex' : 'none';
  }
}

function clearProductFilters() {
  const searchInput = document.getElementById('admin-product-search');
  const catFilter = document.getElementById('admin-category-filter');
  const statusFilter = document.getElementById('admin-status-filter');
  const sortFilter = document.getElementById('admin-sort-filter');
  if (searchInput) searchInput.value = '';
  if (catFilter) catFilter.value = '';
  if (statusFilter) statusFilter.value = '';
  if (sortFilter) sortFilter.value = 'default';
  sortAndRenderAdminProducts();
}

function clampAdminImageScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  const unit = n > 3 ? n / 100 : n;
  return Math.min(1.6, Math.max(0.6, Math.round(unit * 100) / 100));
}

function readTileScale(tile) {
  const input = tile?.querySelector('.image-size-range');
  return clampAdminImageScale(input ? Number(input.value) / 100 : 1);
}

function setImageTileScale(input) {
  const tile = input.closest('.image-preview-item');
  if (!tile) return;
  const scale = clampAdminImageScale(Number(input.value) / 100);
  const img = tile.querySelector('.image-tile-stage img');
  const label = tile.querySelector('.image-size-value');
  if (img) img.style.setProperty('--img-scale', String(scale));
  if (label) label.textContent = `${Math.round(scale * 100)}%`;
  refreshProductLivePreview();
}

function buildProductImageTileHTML({ existingId = null, fileId = null, src = '', isPrimary = false, index = 0, scale = 1 }) {
  const dataAttr = existingId !== null
    ? `data-id="${Number(existingId)}"`
    : `data-file-id="${escHTML(fileId)}"`;

  const removeHandler = existingId !== null
    ? `removeExistingImage(this)`
    : `removeNewProductImage('${escHTML(fileId)}', this)`;

  const primaryMarkup = isPrimary
    ? `<span class="primary-badge-btn is-primary"><i class="fa-solid fa-star"></i> Primary</span>`
    : `<button type="button" class="primary-badge-btn set-primary" onclick="markTileAsPrimary(this)" title="Set as Primary Cover Image"><i class="fa-regular fa-star"></i> Primary</button>`;

  const safeScale = clampAdminImageScale(scale);
  const percent = Math.round(safeScale * 100);

  return `
    <div class="image-preview-item ${isPrimary ? 'primary' : ''}" ${dataAttr}>
      <div class="image-tile-stage">
        <div class="image-reorder-controls">
          <button type="button" class="image-move-btn move-left" onclick="moveImageTile(this, -1)" title="Move Left"><i class="fa-solid fa-arrow-left"></i></button>
          <button type="button" class="image-move-btn move-right" onclick="moveImageTile(this, 1)" title="Move Right"><i class="fa-solid fa-arrow-right"></i></button>
        </div>
        <img src="${escHTML(src)}" alt="Product image" style="--img-scale:${safeScale}">
        <span class="image-order-badge">#${index + 1}</span>
        ${primaryMarkup}
        <button type="button" class="image-preview-remove" onclick="${removeHandler}" title="Remove Image"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <label class="image-size-control">
        <span>Size</span>
        <input type="range" class="image-size-range" min="60" max="160" value="${percent}" oninput="setImageTileScale(this)">
        <span class="image-size-value">${percent}%</span>
      </label>
    </div>
  `;
}

async function showProductForm(id = null, initialTab = 'basics') {
  const container = document.getElementById('product-form-container');
  if (!container) return;

  newProductFiles = [];
  productFormDirty = false;
  activeProductEditorTab = ['basics', 'nutrition', 'usage'].includes(initialTab) ? initialTab : 'basics';
  activePreviewMode = activeProductEditorTab === 'nutrition' ? 'label' : (activeProductEditorTab === 'usage' ? 'usage' : 'card');

  let product = null;
  if (id) {
    try {
      product = await fetchAPI(`/api/products/${id}`);
      if (!product) return;
    } catch {
      showAdminToast('Failed to load product', 'error');
      return;
    }
  }

  const listCard = document.getElementById('products-list-card');
  if (listCard) listCard.style.display = 'none';

  const initialBadgeColor = sanitizeHexColor(product?.badge_color, '#10b981');
  const initialBadgeText = (product && product.badge_text) ? product.badge_text : 'NEW';
  const descBi = splitBilingualText(product ? product.description : '');
  const ingBi = splitBilingualText(product ? product.ingredients : '');
  const usageBi = splitBilingualText(product ? product.usage_instructions : '');

  // Other products with nutrition tables available for 1-click Copy Label
  const copyCandidates = (products || []).filter(p => (!product || Number(p.id) !== Number(product.id)) && p.nutrition_summary && p.nutrition_summary.tables > 0);
  const initTableCount = product && product.nutrition_facts && Array.isArray(product.nutrition_facts.tables)
    ? product.nutrition_facts.tables.length
    : (product && product.specs && product.specs.length ? 1 : 0);

  container.innerHTML = `
    <div class="admin-card product-studio-card">
      <!-- Top Focused Studio Bar -->
      <div class="studio-topbar">
        <div class="studio-topbar-left">
          <button type="button" class="btn-admin btn-admin-secondary studio-back-btn" onclick="hideProductForm()">
            <i class="fa-solid fa-arrow-left"></i> Back to Products
          </button>
          <div class="studio-title-wrap">
            <h3 class="admin-card-title" id="studio-heading-title">${product ? escHTML(product.name) : 'New Product'}</h3>
            <span class="studio-dirty-pill" id="studio-dirty-badge" hidden><i class="fa-solid fa-circle"></i> Unsaved changes</span>
          </div>
        </div>
        <div class="studio-topbar-actions">
          ${product ? `
            <button type="button" class="btn-admin btn-admin-secondary" onclick="duplicateProduct(${Number(product.id)})" title="Clone this product">
              <i class="fa-regular fa-copy"></i> <span>Duplicate</span>
            </button>
            <a href="/product.html?id=${Number(product.id)}" target="_blank" rel="noopener noreferrer" class="btn-admin btn-admin-secondary">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> <span>View live</span>
            </a>
          ` : ''}
          <button type="submit" form="product-form" class="btn-admin btn-admin-primary" id="product-submit-top-btn">
            <i class="fa-solid fa-floppy-disk"></i> ${product ? 'Save changes' : 'Create product'}
          </button>
        </div>
      </div>

      <!-- 3-Tab Studio Navigation -->
      <div class="studio-tabs-bar" role="tablist" aria-label="Product editor sections">
        <button type="button" role="tab" class="studio-tab ${activeProductEditorTab === 'basics' ? 'active' : ''}" data-editor-tab="basics" onclick="switchProductEditorTab('basics')">
          <span class="studio-tab-num">1</span>
          <i class="fa-solid fa-sliders"></i>
          <span>Basics &amp; Photos</span>
        </button>
        <button type="button" role="tab" class="studio-tab ${activeProductEditorTab === 'nutrition' ? 'active' : ''}" data-editor-tab="nutrition" onclick="switchProductEditorTab('nutrition')">
          <span class="studio-tab-num">2</span>
          <i class="fa-solid fa-table-cells"></i>
          <span>Nutrition Tables</span>
          <span class="studio-tab-badge" id="studio-nf-tab-count">${initTableCount}</span>
        </button>
        <button type="button" role="tab" class="studio-tab ${activeProductEditorTab === 'usage' ? 'active' : ''}" data-editor-tab="usage" onclick="switchProductEditorTab('usage')">
          <span class="studio-tab-num">3</span>
          <i class="fa-solid fa-list-check"></i>
          <span>How to Use &amp; Ingredients</span>
        </button>
      </div>

      <div class="product-editor-layout">
        <div class="product-editor-main">
        <form id="product-form" class="admin-form" onsubmit="saveProduct(event)" novalidate>
          <input type="hidden" id="product-id" value="${product ? Number(product.id) : ''}">

          <!-- TAB 1: BASICS, PLACEMENT, PHOTOS & FLAVORS -->
          <div class="studio-panel ${activeProductEditorTab === 'basics' ? 'active' : ''}" id="studio-panel-basics">
            ${!product ? `
              <section class="form-section starter-templates-section">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px;">
                  <div>
                    <h4 style="margin-bottom:2px;"><i class="fa-solid fa-wand-magic-sparkles" style="margin-right:6px;"></i>Quick Start Template (Optional)</h4>
                    <p class="section-help" style="margin-bottom:0;">Pre-fill the right pack format, nutrition table layout, and dosage icons in 1 click.</p>
                  </div>
                </div>
                <div class="starter-template-grid">
                  <button type="button" class="starter-template-btn" data-starter="protein" onclick="applyNewProductStarter('protein')">
                    <i class="fa-solid fa-jar"></i>
                    <span><strong>Protein / Gainer Tub</strong><small>Serving + 100 g table · 3-step powder icons</small></span>
                  </button>
                  <button type="button" class="starter-template-btn" data-starter="pwo" onclick="applyNewProductStarter('pwo')">
                    <i class="fa-solid fa-bolt"></i>
                    <span><strong>Pre-Workout / PWO</strong><small>1 &amp; 2 scoops + % DRI · caffeine notice</small></span>
                  </button>
                  <button type="button" class="starter-template-btn" data-starter="capsule" onclick="applyNewProductStarter('capsule')">
                    <i class="fa-solid fa-capsules"></i>
                    <span><strong>Capsules / Vitamins</strong><small>Active ingredients + % DRI · 2-step icons</small></span>
                  </button>
                </div>
              </section>
            ` : ''}
            <section class="form-section">
              <h4>Product Basics</h4>
              <p class="section-help">Core details displayed on catalog cards and the product page header.</p>
              <div class="form-row">
                <div class="form-group">
                  <label for="product-name">Product Name *</label>
                  <input type="text" id="product-name" required value="${product ? escHTML(product.name) : ''}" placeholder="e.g. Whey X3 Chocolate Muffin">
                </div>
                <div class="form-group">
                  <label for="product-category">Primary Category *</label>
                  <select id="product-category" required onchange="syncExtraCategoryChips()">
                    <option value="">Select Category</option>
                    ${categories.map(c => `
                      <option value="${Number(c.id)}" ${product && Number(product.category_id) === Number(c.id) ? 'selected' : ''}>${escHTML(c.name)}</option>
                    `).join('')}
                  </select>
                </div>
              </div>

              <div class="form-group">
                <label>Also Show in Additional Categories <span style="font-weight:400;opacity:0.7;">(optional)</span></label>
                <div class="extra-cat-chips" id="product-extra-categories">
                  ${categories.map(c => {
                    const isChecked = Boolean(
                      product && Array.isArray(product.category_ids)
                      && product.category_ids.some(id => Number(id) === Number(c.id))
                      && Number(product.category_id) !== Number(c.id)
                    );
                    return `
                      <label class="extra-cat-chip">
                        <input type="checkbox" class="extra-category-cb" value="${Number(c.id)}" ${isChecked ? 'checked' : ''}>
                        <span>${escHTML(c.name)}</span>
                      </label>
                    `;
                  }).join('')}
                </div>
              </div>

              <div class="form-row form-row-3">
                <div class="form-group">
                  <label for="product-weight">Net Weight / Quantity</label>
                  <input type="text" id="product-weight" value="${product ? escHTML(product.weight || '') : ''}" placeholder="2000 g or 60 capsules">
                </div>
                <div class="form-group">
                  <label for="product-servings">Servings</label>
                  <input type="text" id="product-servings" value="${product ? escHTML(product.servings || '') : ''}" placeholder="67">
                </div>
                <div class="form-group">
                  <label for="product-order">Sort Order</label>
                  <input type="number" id="product-order" value="${product ? (Number(product.sort_order) || 0) : 0}" min="0">
                </div>
              </div>

              <div class="form-group">
                <label for="product-short-desc">Short Summary Line</label>
                <input type="text" id="product-short-desc" value="${product ? escHTML(product.short_description || '') : ''}" placeholder="Brief tagline shown in hero showcase & search previews">
              </div>

              <div class="bilingual-grid">
                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-description-en"><span class="lang-tag">EN</span> Full Description (English)</label>
                  <textarea id="product-description-en" rows="4" placeholder="Product overview in English...">${escHTML(descBi.en)}</textarea>
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-description-sv"><span class="lang-tag">SV</span> Full Description (Svenska)</label>
                  <textarea id="product-description-sv" rows="4" placeholder="Produktbeskrivning på svenska (valfritt)...">${escHTML(descBi.sv)}</textarea>
                </div>
              </div>
            </section>

            <section class="form-section">
              <h4>Homepage Placement &amp; Corner Badge</h4>
              <p class="section-help">Choose whether this product appears in the homepage Hero Slider or Featured Carousel.</p>
              <div class="choice-grid">
                <label class="choice-card">
                  <input type="checkbox" id="product-hero" ${product && (product.is_hero === 1 || product.is_hero === true || product.is_hero === '1') ? 'checked' : ''}>
                  <span>
                    <strong>Hero Slider</strong>
                    <small>Featured in the main full-screen showcase at the top of the homepage.</small>
                  </span>
                </label>
                <label class="choice-card">
                  <input type="checkbox" id="product-featured" ${product && product.is_featured ? 'checked' : ''}>
                  <span>
                    <strong>Featured Row</strong>
                    <small>Highlighted in the featured carousel below the hero.</small>
                  </span>
                </label>
              </div>

              <details class="more-details" style="margin-top:10px;" ${product && (product.badge_text || product.is_new) ? 'open' : ''}>
                <summary><i class="fa-solid fa-tag" style="margin-right:6px;"></i> Custom Corner Badge (NEW / HOT / LIMITED)</summary>
                <div class="admin-badge-box" style="margin-top:8px;">
                  <div class="form-row">
                    <div class="form-group" style="margin-bottom:0;">
                      <div class="form-check" style="margin-top:6px;">
                        <input type="checkbox" id="product-new" ${product && (product.is_new === 1 || product.is_new === true || product.is_new === '1') ? 'checked' : ''} onchange="updateLiveBadgePreview()">
                        <label for="product-new" style="font-weight:600;">Show corner badge</label>
                      </div>
                      <div class="form-hint">Displayed top-right on catalog cards.</div>
                    </div>
                    <div class="form-group" style="margin-bottom:0;">
                      <label for="product-badge-text">Badge Text</label>
                      <input type="text" id="product-badge-text" value="${product ? escHTML(product.badge_text || '') : ''}" placeholder="NEW, LIMITED, HOT" oninput="updateLiveBadgePreview()">
                    </div>
                  </div>
                  <div style="margin-top:12px;">
                    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                      <div class="flavor-color-picker-wrap">
                        <input type="color" id="product-badge-color" value="${initialBadgeColor}" oninput="syncBadgeColor(this.value)">
                        <input type="text" id="product-badge-color-hex" class="flavor-hex-input" maxlength="7" value="${initialBadgeColor.toUpperCase()}" oninput="syncBadgeColor(this.value)">
                      </div>
                      <div class="admin-color-presets">
                        <span class="admin-preset-chip" onclick="setBadgePreset('#10b981', 'NEW')"><span class="preset-dot" style="background:#10b981;"></span> NEW</span>
                        <span class="admin-preset-chip" onclick="setBadgePreset('#f59e0b', 'HOT')"><span class="preset-dot" style="background:#f59e0b;"></span> HOT</span>
                        <span class="admin-preset-chip" onclick="setBadgePreset('#ef4444', 'SALE')"><span class="preset-dot" style="background:#ef4444;"></span> SALE</span>
                        <span class="admin-preset-chip" onclick="setBadgePreset('#06b6d4', 'FRESH')"><span class="preset-dot" style="background:#06b6d4;"></span> FRESH</span>
                        <span class="admin-preset-chip" onclick="setBadgePreset('#8b5cf6', 'LIMITED')"><span class="preset-dot" style="background:#8b5cf6;"></span> LIMITED</span>
                      </div>
                    </div>
                  </div>
                  <div class="admin-badge-preview-wrap" style="margin-top:12px;">
                    <span class="admin-badge-preview-label">Corner Preview</span>
                    <span id="admin-live-badge-preview" class="product-custom-badge" style="position:static; pointer-events:none; border-color:${initialBadgeColor}55; box-shadow:0 4px 14px ${initialBadgeColor}33;">
                      <span id="admin-live-badge-dot" class="badge-dot" style="background:${initialBadgeColor};"></span>
                      <span id="admin-live-badge-text">${escHTML(initialBadgeText)}</span>
                    </span>
                  </div>
                </div>
              </details>
            </section>

            <section class="form-section">
              <h4>Product Photos</h4>
              <p class="section-help">Saved at original full resolution with zero compression. Starred photo is the main catalog cover.</p>
              <div class="form-group" style="margin-bottom:0;">
                <div class="image-upload-area" id="product-image-upload">
                  <div class="image-upload-icon"><i class="fa-solid fa-cloud-arrow-up"></i></div>
                  <div class="image-upload-text">Click or drag &amp; drop product photos here</div>
                  <div class="image-upload-hint">PNG, WebP, or JPG — transparent backgrounds recommended</div>
                  <input type="file" id="product-images" accept="image/jpeg,image/png,image/gif,image/webp" multiple>
                </div>
                <div class="image-preview-grid" id="product-image-preview">
                  ${product && product.images ? product.images.map((img, idx) =>
                    buildProductImageTileHTML({
                      existingId: img.id,
                      src: img.image_path,
                      isPrimary: Boolean(img.is_primary),
                      index: idx,
                      scale: img.display_scale
                    })
                  ).join('') : ''}
                </div>
              </div>
            </section>

            <section class="form-section">
              <h4>Flavor Badge</h4>
              <p class="section-help">The flavor name and dot color shown on the top-left of catalog cards and the product page.</p>
              <div class="dynamic-rows" id="flavors-rows"></div>
              <button type="button" class="btn-add-row" onclick="addFlavorRow()"><i class="fa-solid fa-plus" style="margin-right:4px;"></i> Add Flavor</button>
              <div id="variant-sync-helper" class="variant-sync-banner"></div>
            </section>

            <div class="studio-step-footer">
              <span></span>
              <button type="button" class="btn-admin btn-admin-secondary" onclick="switchProductEditorTab('nutrition', true)">
                Next: Nutrition Tables <i class="fa-solid fa-arrow-right" style="margin-left:6px;"></i>
              </button>
            </div>
          </div>

          <!-- TAB 2: NUTRITION FACTS TABLE BUILDER -->
          <div class="studio-panel ${activeProductEditorTab === 'nutrition' ? 'active' : ''}" id="studio-panel-nutrition">
            <section class="form-section nf-builder-section">
              <div class="nf-builder-header">
                <div>
                  <h4>Nutrition Facts &amp; Active Ingredients Tables</h4>
                  <p class="section-help">Build tables identical to the printed packaging labels. Add columns, switch between Grid and Horizontal rules, or copy an existing product's layout in 1 click.</p>
                </div>
                <span class="nf-builder-pill"><i class="fa-solid fa-table-cells"></i> Full Table Privileges</span>
              </div>

              <!-- 1-Click Copy Tables From Another Product -->
              ${copyCandidates.length > 0 ? `
                <div class="nf-copy-bar">
                  <label for="nf-copy-source"><i class="fa-regular fa-clone"></i> Copy table from existing product:</label>
                  <select id="nf-copy-source">
                    <option value="">Choose a product to copy from...</option>
                    ${copyCandidates.map(cp => `<option value="${Number(cp.id)}">${escHTML(cp.name)} (${cp.nutrition_summary.tables} tbl · ${cp.nutrition_summary.rows} rows)</option>`).join('')}
                  </select>
                  <button type="button" class="nf-preset-btn nf-preset-btn--accent" onclick="nfCopyFromProduct()">
                    <i class="fa-solid fa-copy"></i> Copy Label
                  </button>
                </div>
              ` : ''}

              <!-- Quick-Create Table Templates -->
              <div class="nf-tables-toolbar">
                <div class="nf-subhead">Add New Table</div>
                <div class="nf-preset-bar">
                  <button type="button" class="nf-preset-btn nf-preset-btn--accent" onclick="nfAddTablePreset('nutrition')">
                    <i class="fa-solid fa-plus"></i> Nutrition Facts (Serving + 100 g)
                  </button>
                  <button type="button" class="nf-preset-btn nf-preset-btn--accent" onclick="nfAddTablePreset('active')">
                    <i class="fa-solid fa-plus"></i> Active Ingredients (Serving + % DRI)
                  </button>
                  <button type="button" class="nf-preset-btn" onclick="nfAddTablePreset('pwo')">
                    <i class="fa-solid fa-plus"></i> Pre-Workout (1 Scoop + 2 Scoops + % DRI)
                  </button>
                  <button type="button" class="nf-preset-btn" onclick="nfAddTablePreset('blank')">
                    <i class="fa-solid fa-table"></i> Blank Custom Table
                  </button>
                </div>
              </div>

              <!-- Editable Tables Container -->
              <div id="nf-tables-container" class="nf-tables-container"></div>

              <!-- Collapsible Label Header, Serving Size & Footnotes -->
              <details class="more-details" style="margin-top:16px;" open>
                <summary><i class="fa-solid fa-heading" style="margin-right:6px;"></i> Label Header, Serving Size &amp; Footnotes</summary>
                <div style="padding-top:10px;">
                  <div class="form-row">
                    <div class="form-group">
                      <label for="nf-title">Label Title</label>
                      <input type="text" id="nf-title" placeholder="Nutrition Facts" oninput="nfUpdateMeta('title', this.value)">
                    </div>
                    <div class="form-group">
                      <label for="nf-subtitle">Swedish Subtitle</label>
                      <input type="text" id="nf-subtitle" placeholder="NÄRINGSVÄRDE / AKTIVA INGREDIENSER" oninput="nfUpdateMeta('subtitle', this.value)">
                    </div>
                  </div>
                  <div class="form-row">
                    <div class="form-group">
                      <label for="nf-serving-size">Serving Size</label>
                      <input type="text" id="nf-serving-size" placeholder="e.g. 30 g (1 scoop) or 2 capsules" oninput="nfUpdateMeta('servingSize', this.value)">
                    </div>
                    <div class="form-group">
                      <label for="nf-caffeine">Caffeine / Special Advisory</label>
                      <input type="text" id="nf-caffeine" placeholder="e.g. Contains caffeine. Not recommended for children..." oninput="nfUpdateMeta('caffeineNote', this.value)">
                    </div>
                  </div>
                  <div class="form-group" style="margin-bottom:4px;">
                    <div class="nf-subhead-row" style="margin-bottom:6px;">
                      <label for="nf-footnotes" style="margin-bottom:0;">Footnotes &amp; EFSA Health Claims (one per line)</label>
                      <button type="button" class="nf-preset-btn" onclick="nfInsertStandardNrvNote()">
                        <i class="fa-solid fa-asterisk"></i> Insert DRI/NRV Note
                      </button>
                    </div>
                    <textarea id="nf-footnotes" rows="3" placeholder="DRI/NRV = dagligt referensintag / nutrient reference value. — = ej fastställt / not established." oninput="nfUpdateFootnotes(this.value)"></textarea>
                  </div>
                </div>
              </details>
            </section>

            <div class="studio-step-footer">
              <button type="button" class="btn-admin btn-admin-secondary" onclick="switchProductEditorTab('basics', true)">
                <i class="fa-solid fa-arrow-left" style="margin-right:6px;"></i> Back: Basics &amp; Photos
              </button>
              <button type="button" class="btn-admin btn-admin-secondary" onclick="switchProductEditorTab('usage', true)">
                Next: How to Use &amp; Ingredients <i class="fa-solid fa-arrow-right" style="margin-left:6px;"></i>
              </button>
            </div>
          </div>

          <!-- TAB 3: HOW TO USE, QUICK-GUIDE ICONS, STORAGE & INGREDIENTS -->
          <div class="studio-panel ${activeProductEditorTab === 'usage' ? 'active' : ''}" id="studio-panel-usage">
            <section class="form-section">
              <div class="nf-subhead-row" style="margin-bottom:10px;">
                <div>
                  <h4 style="margin-bottom:2px;">Quick-Guide Usage Icons</h4>
                  <p class="section-help" style="margin-bottom:0;">Visual dosage strip shown at the top of the storefront "How to Use" tab.</p>
                </div>
                <div class="nf-preset-bar">
                  <button type="button" class="nf-preset-btn" onclick="nfApplyQuickGuidePreset('powder')"><i class="fa-solid fa-spoon"></i> Powder 3-Step</button>
                  <button type="button" class="nf-preset-btn" onclick="nfApplyQuickGuidePreset('capsule')"><i class="fa-solid fa-capsules"></i> Capsule 2-Step</button>
                  <button type="button" class="nf-preset-btn nf-preset-btn--accent" onclick="nfAddQuickGuideStep()"><i class="fa-solid fa-plus"></i> Add Step</button>
                </div>
              </div>
              <div id="nf-quickguide-list" class="nf-quickguide-list" style="margin-bottom:14px;"></div>
            </section>

            <section class="form-section">
              <h4>How to Use</h4>
              <p class="section-help">Enter English and Swedish separately — they automatically format into clean bilingual sections on the website.</p>
              <div class="bilingual-grid">
                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-usage-en"><span class="lang-tag">EN</span> Directions (English)</label>
                  <textarea id="product-usage-en" rows="5" placeholder="Mix 1 scoop (30 g) with 300–400 ml water or milk...">${escHTML(usageBi.en)}</textarea>
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-usage-sv"><span class="lang-tag">SV</span> Användning (Svenska)</label>
                  <textarea id="product-usage-sv" rows="5" placeholder="Blanda 1 skopa (30 g) med 3–4 dl vatten eller mjölk...">${escHTML(usageBi.sv)}</textarea>
                </div>
              </div>
            </section>

            <section class="form-section">
              <h4>Ingredients &amp; Allergens</h4>
              <p class="section-help">Allergens automatically display as a highlighted callout on both the Nutrition Facts label and Ingredients tab.</p>
              <div class="form-group">
                <label for="nf-allergens">Allergen Warning</label>
                <input type="text" id="nf-allergens" placeholder="e.g. Contains MILK and SOY (leave blank if none)" oninput="nfUpdateMeta('allergens', this.value)">
              </div>
              <div class="bilingual-grid">
                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-ingredients-en"><span class="lang-tag">EN</span> Ingredients (English)</label>
                  <textarea id="product-ingredients-en" rows="5" placeholder="Full ingredient list in English...">${escHTML(ingBi.en)}</textarea>
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-ingredients-sv"><span class="lang-tag">SV</span> Ingredienser (Svenska)</label>
                  <textarea id="product-ingredients-sv" rows="5" placeholder="Ingrediensförteckning på svenska...">${escHTML(ingBi.sv)}</textarea>
                </div>
              </div>
            </section>

            <div class="studio-step-footer">
              <button type="button" class="btn-admin btn-admin-secondary" onclick="switchProductEditorTab('nutrition', true)">
                <i class="fa-solid fa-arrow-left" style="margin-right:6px;"></i> Back: Nutrition Tables
              </button>
              <span></span>
            </div>
          </div>

          <div class="form-actions">
            <span class="form-shortcut-hint"><kbd>Ctrl</kbd> + <kbd>S</kbd> to save</span>
            <div style="display:flex; gap:10px;">
              <button type="button" class="btn-admin btn-admin-secondary" onclick="hideProductForm()">Back to Products</button>
              <button type="submit" class="btn-admin btn-admin-primary" id="product-submit-btn">${product ? 'Save changes' : 'Create product'}</button>
            </div>
          </div>
        </form>
        </div>

        <!-- Sticky Right Live Preview Panel with 3-Mode Switcher -->
        <aside class="product-live-preview" aria-label="Live storefront preview">
          <div class="preview-mode-switcher" role="tablist" aria-label="Preview view">
            <button type="button" class="preview-mode-btn ${activePreviewMode === 'card' ? 'active' : ''}" data-preview-mode="card" onclick="switchStudioPreviewMode('card')">
              <i class="fa-regular fa-id-card"></i> Card
            </button>
            <button type="button" class="preview-mode-btn ${activePreviewMode === 'label' ? 'active' : ''}" data-preview-mode="label" onclick="switchStudioPreviewMode('label')">
              <i class="fa-solid fa-table-cells"></i> Label
            </button>
            <button type="button" class="preview-mode-btn ${activePreviewMode === 'usage' ? 'active' : ''}" data-preview-mode="usage" onclick="switchStudioPreviewMode('usage')">
              <i class="fa-solid fa-list-check"></i> Usage
            </button>
          </div>

          <!-- Preview Mode 1: Catalog Card -->
          <div class="preview-pane ${activePreviewMode === 'card' ? 'active' : ''}" id="preview-pane-card">
            <div class="product-card" id="live-preview-card">
              <span class="product-custom-badge" id="live-preview-badge" hidden></span>
              <span class="product-flavor-badge" id="live-preview-flavor" hidden></span>
              <div class="product-card-image" id="live-preview-image">
                <i class="fa-solid fa-box"></i>
              </div>
              <div class="product-card-info">
                <div class="product-card-category" id="live-preview-category">Category</div>
                <div class="product-card-name" id="live-preview-name">Product name</div>
                <div class="product-card-meta" id="live-preview-meta"></div>
              </div>
            </div>
            <p class="section-help">Live catalog card. Adjust Size slider on photos to scale how the tub/bottle sits.</p>
          </div>

          <!-- Preview Mode 2: Storefront Nutrition Facts Label -->
          <div class="preview-pane ${activePreviewMode === 'label' ? 'active' : ''}" id="preview-pane-label">
            <div id="nf-live-preview-box" class="nf-live-preview-box nf-live-preview-box--rail"></div>
          </div>

          <!-- Preview Mode 3: How to Use & Allergens -->
          <div class="preview-pane ${activePreviewMode === 'usage' ? 'active' : ''}" id="preview-pane-usage">
            <div id="usage-live-preview-box" class="nf-live-preview-box nf-live-preview-box--rail"></div>
          </div>
        </aside>
      </div>
    </div>
  `;

  container.style.display = 'block';
  setupMultiImageUpload('product-images', 'product-image-upload', 'product-image-preview');

  if (product && product.flavors && product.flavors.length > 0) {
    product.flavors.forEach(f => addFlavorRow(f.flavor_name, f.color_code));
  } else if (!product) {
    addFlavorRow('', '#10b981');
  }

  initNutritionBuilder(product);

  reindexAllImageBadges();
  reindexFlavorRows();
  syncExtraCategoryChips();
  updateLiveBadgePreview();
  const productForm = document.getElementById('product-form');
  if (productForm) {
    const onEdit = () => {
      markProductFormDirty(true);
      const heading = document.getElementById('studio-heading-title');
      const liveName = document.getElementById('product-name')?.value.trim();
      if (heading && liveName) heading.textContent = liveName;
      refreshProductLivePreview();
    };
    productForm.addEventListener('input', onEdit);
    productForm.addEventListener('change', onEdit);
  }
  refreshProductLivePreview();
  markProductFormDirty(false);

  requestAnimationFrame(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function switchProductEditorTab(tabName, scrollTop = false) {
  activeProductEditorTab = tabName;
  document.querySelectorAll('.studio-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.editorTab === tabName);
  });
  document.querySelectorAll('.studio-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `studio-panel-${tabName}`);
  });
  // Auto-sync sticky right preview to match what the admin is editing!
  if (tabName === 'nutrition') switchStudioPreviewMode('label');
  else if (tabName === 'usage') switchStudioPreviewMode('usage');
  else switchStudioPreviewMode('card');
  if (scrollTop) {
    document.querySelector('.product-studio-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function syncExtraCategoryChips() {
  const primaryId = Number(document.getElementById('product-category')?.value || 0);
  document.querySelectorAll('#product-extra-categories .extra-cat-chip').forEach(chip => {
    const cb = chip.querySelector('.extra-category-cb');
    if (!cb) return;
    const isPrimary = primaryId > 0 && Number(cb.value) === primaryId;
    chip.classList.toggle('is-primary-cat', isPrimary);
    cb.disabled = isPrimary;
    if (isPrimary) cb.checked = false;
    let tag = chip.querySelector('.extra-cat-primary-tag');
    if (isPrimary && !tag) {
      tag = document.createElement('span');
      tag.className = 'extra-cat-primary-tag';
      tag.textContent = 'Primary';
      chip.appendChild(tag);
    } else if (!isPrimary && tag) {
      tag.remove();
    }
  });
}

function applyNewProductStarter(kind) {
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  if (!nfBuilderState) nfBuilderState = createEmptyNfState();
  nfBuilderState.tables = [];
  nfBuilderState.allergens = '';
  nfBuilderState.caffeineNote = '';
  setVal('nf-allergens', '');
  setVal('nf-caffeine', '');

  if (kind === 'protein') {
    setVal('product-weight', '2000 g');
    setVal('product-servings', '67');
    setVal('nf-title', 'Nutrition Facts');
    setVal('nf-subtitle', 'NÄRINGSVÄRDE');
    setVal('nf-serving-size', '30 g');
    setVal('nf-allergens', 'Contains MILK.');
    setVal('product-usage-en', 'Directions: Mix 1 serving (30 g) with 300–400 ml water or milk. Use 1–2 times daily.');
    setVal('product-usage-sv', 'Användning: Blanda 1 portion (30 g) med 3–4 dl vatten eller mjölk. Använd 1–2 gånger per dag.');
    nfBuilderState.title = 'Nutrition Facts';
    nfBuilderState.subtitle = 'NÄRINGSVÄRDE';
    nfBuilderState.servingSize = '30 g';
    nfBuilderState.allergens = 'Contains MILK.';
    nfAddTablePreset('nutrition');
    nfApplyQuickGuidePreset('powder');
    showAdminToast('Loaded Protein / Gainer starter template', 'success');
  } else if (kind === 'pwo') {
    setVal('product-weight', '320 g');
    setVal('product-servings', '40');
    setVal('nf-title', 'Nutrition Facts');
    setVal('nf-subtitle', 'AKTIVA INGREDIENSER');
    setVal('nf-serving-size', 'approx. 8 g');
    setVal('nf-caffeine', 'Contains caffeine. Not recommended for children or pregnant women.');
    setVal('product-usage-en', 'Directions: Mix 1–2 scoops (8–16 g) with 300–400 ml cold water 30 minutes before training.');
    setVal('product-usage-sv', 'Användning: Blanda 1–2 skopor (8–16 g) med 3–4 dl kallt vatten 30 minuter före träning.');
    nfBuilderState.title = 'Nutrition Facts';
    nfBuilderState.subtitle = 'AKTIVA INGREDIENSER';
    nfBuilderState.servingSize = 'approx. 8 g';
    nfBuilderState.caffeineNote = 'Contains caffeine. Not recommended for children or pregnant women.';
    nfAddTablePreset('pwo');
    nfApplyQuickGuidePreset('powder');
    showAdminToast('Loaded Pre-Workout / PWO starter template', 'success');
  } else if (kind === 'capsule') {
    setVal('product-weight', '60 capsules');
    setVal('product-servings', '30');
    setVal('nf-title', 'Nutrition Facts');
    setVal('nf-subtitle', 'AKTIVA ÄMNEN');
    setVal('nf-serving-size', '2 capsules');
    setVal('product-usage-en', 'Recommended daily dose: 2 capsules daily with a meal. Do not exceed the recommended daily dose.');
    setVal('product-usage-sv', 'Rekommenderad daglig dos: 2 kapslar dagligen i samband med måltid. Den rekommenderade dagliga dosen får inte överskridas.');
    nfBuilderState.title = 'Nutrition Facts';
    nfBuilderState.subtitle = 'AKTIVA ÄMNEN';
    nfBuilderState.servingSize = '2 capsules';
    nfAddTablePreset('active');
    nfApplyQuickGuidePreset('capsule');
    showAdminToast('Loaded Capsules / Vitamins starter template', 'success');
  }

  document.querySelectorAll('.starter-template-btn').forEach(btn => {
    btn.classList.toggle('is-selected', btn.dataset.starter === kind);
  });
  markProductFormDirty(true);
  renderAdminNutritionPreview();
  refreshProductLivePreview();
}

function switchStudioPreviewMode(mode) {
  activePreviewMode = mode;
  document.querySelectorAll('.preview-mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.previewMode === mode);
  });
  document.querySelectorAll('.preview-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === `preview-pane-${mode}`);
  });
}

function refreshProductLivePreview() {
  const nameEl = document.getElementById('live-preview-name');
  if (!nameEl) return;

  const name = document.getElementById('product-name')?.value.trim() || 'Product name';
  const categorySelect = document.getElementById('product-category');
  const category = categorySelect?.selectedOptions?.[0]?.textContent?.trim();
  const categoryLabel = !category || categorySelect.value === '' ? 'Category' : category;
  const desc = document.getElementById('product-short-desc')?.value.trim() || '';
  const weight = document.getElementById('product-weight')?.value.trim() || '';
  const servings = document.getElementById('product-servings')?.value.trim() || '';
  const hero = document.getElementById('product-hero')?.checked;
  const featured = document.getElementById('product-featured')?.checked;
  const showBadge = document.getElementById('product-new')?.checked;
  const badgeText = document.getElementById('product-badge-text')?.value.trim() || '';
  const badgeColor = sanitizeHexColor(document.getElementById('product-badge-color')?.value, '#10b981');

  const flavorInput = document.querySelector('#flavors-rows .flavor-name-input');
  const flavorName = flavorInput?.value.trim() || '';
  const flavorColor = sanitizeHexColor(
    flavorInput?.closest('.flavor-edit-row')?.querySelector('.flavor-color-picker')?.value,
    '#10b981'
  );

  const primaryTile = document.querySelector('#product-image-preview .image-preview-item.primary')
    || document.querySelector('#product-image-preview .image-preview-item');
  const primaryImg = primaryTile?.querySelector('img');
  const imageScale = readTileScale(primaryTile);
  const imageBox = document.getElementById('live-preview-image');
  if (imageBox) {
    if (primaryImg && primaryImg.getAttribute('src')) {
      imageBox.innerHTML = `<img src="${escHTML(primaryImg.getAttribute('src'))}" alt="" style="--img-scale:${imageScale}">`;
    } else {
      imageBox.innerHTML = '<i class="fa-solid fa-box"></i>';
    }
  }

  nameEl.textContent = name;
  const categoryEl = document.getElementById('live-preview-category');
  if (categoryEl) categoryEl.textContent = categoryLabel;

  const flavorEl = document.getElementById('live-preview-flavor');
  if (flavorEl) {
    if (flavorName) {
      flavorEl.hidden = false;
      flavorEl.innerHTML = `<span class="flavor-dot" style="background:${flavorColor}"></span>${escHTML(flavorName)}`;
    } else {
      flavorEl.hidden = true;
      flavorEl.innerHTML = '';
    }
  }

  const badgeEl = document.getElementById('live-preview-badge');
  const badgeLabel = badgeText || (showBadge ? 'NEW' : (featured ? 'Featured' : ''));
  if (badgeEl) {
    if (badgeLabel) {
      const dotColor = badgeText ? badgeColor : (showBadge ? '#10b981' : 'var(--pv-accent)');
      badgeEl.hidden = false;
      badgeEl.innerHTML = `<span class="badge-dot" style="background:${dotColor}"></span>${escHTML(badgeLabel)}`;
      if (badgeText) {
        badgeEl.style.borderColor = `${badgeColor}55`;
        badgeEl.style.boxShadow = `0 4px 14px ${badgeColor}33`;
      } else {
        badgeEl.style.borderColor = '';
        badgeEl.style.boxShadow = '';
      }
    } else {
      badgeEl.hidden = true;
      badgeEl.innerHTML = '';
    }
  }

  const card = document.getElementById('live-preview-card');
  if (card) {
    const heavy = !/capsule|tablet|softgel|caps|pill/i.test(weight) && (
      /gainer|mass/i.test(`${name} ${categoryLabel}`) ||
      (() => {
        const match = String(weight).toLowerCase().match(/(\d+(?:\.\d+)?)\s*(g|kg)\b/);
        if (!match) return false;
        const grams = match[2] === 'kg' ? parseFloat(match[1]) * 1000 : parseFloat(match[1]);
        return grams >= 3000;
      })()
    );
    card.classList.toggle('product-card--giant', heavy);
  }

  const meta = [];
  if (weight) meta.push(`<span class="product-card-tag">${escHTML(weight)}</span>`);
  if (servings) {
    const label = /capsule|tablet|softgel|serving/i.test(servings) ? servings : `${servings} Servings`;
    meta.push(`<span class="product-card-tag">${escHTML(label)}</span>`);
  }
  const metaEl = document.getElementById('live-preview-meta');
  if (metaEl) metaEl.innerHTML = meta.join('');
  renderAdminNutritionPreview();
  void hero;
  void desc;
}

async function hideProductForm(force = false) {
  if (!force && productFormDirty) {
    const leave = await adminConfirm({
      title: 'Discard Unsaved Changes?',
      message: 'You have unsaved edits on this product. Return to Products without saving?',
      confirmText: 'Discard Changes',
      danger: true
    });
    if (!leave) return;
  }
  productFormDirty = false;
  const container = document.getElementById('product-form-container');
  if (container) {
    container.style.display = 'none';
    container.innerHTML = '';
  }
  const listCard = document.getElementById('products-list-card');
  if (listCard) listCard.style.display = '';
  newProductFiles = [];
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ===== NUTRITION FACTS TABLE BUILDER (Full Admin Privileges) =====
const DEFAULT_MANUFACTURER_LINE = '';
const NF_QUICK_ICONS = [
  { key: 'scoop', label: 'Scoop (Portion)', fa: 'fa-solid fa-spoon' },
  { key: 'shaker', label: 'Shaker / Water', fa: 'fa-solid fa-bottle-water' },
  { key: 'sunmoon', label: 'Anytime (Day/Night)', fa: 'fa-solid fa-circle-half-stroke' },
  { key: 'workout', label: 'Workout / Dumbbell', fa: 'fa-solid fa-dumbbell' },
  { key: 'capsule', label: 'Capsules / Softgels', fa: 'fa-solid fa-capsules' },
  { key: 'tablet', label: 'Tablets', fa: 'fa-solid fa-tablets' },
  { key: 'clock', label: 'Clock / Timing', fa: 'fa-regular fa-clock' }
];

let nfBuilderState = null;

function createEmptyNfState() {
  return {
    title: 'Nutrition Facts',
    subtitle: 'NÄRINGSVÄRDE',
    tableStyle: 'grid',
    servingSize: '',
    servingsPerContainer: '',
    netWeight: '',
    ean: '',
    manufacturer: DEFAULT_MANUFACTURER_LINE,
    storageEn: '',
    storageSv: '',
    quickGuide: [],
    tables: [],
    footnotes: [],
    caffeineNote: '',
    allergens: ''
  };
}

function hydrateNfFromLegacySpecs(product) {
  const base = createEmptyNfState();
  const specs = Array.isArray(product && product.specs) ? product.specs : [];
  if (!specs.length) return base;

  const rows = specs.map(s => {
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
      note: '',
      indent: isSub ? 1 : 0,
      bold: !isSub && ['energy', 'fat', 'carbohydrate', 'protein', 'salt'].includes(lower),
      isEnergy: lower === 'energy',
      highlight: lower === 'protein',
      values: values.length ? values : ['—']
    };
  });

  const maxCols = Math.max(...rows.map(r => r.values.length), 1);
  const hasPercent = maxCols >= 2 && rows.some(r => /%/.test(r.values[r.values.length - 1] || ''));
  const hasEnergy = rows.some(r => r.isEnergy);
  let columns = ['Per Serving'];
  if (maxCols === 2) {
    columns = hasPercent ? ['Per Serving', '% DRI/NRV'] : ['Per Serving', 'Per 100 g'];
  } else if (maxCols >= 3) {
    columns = ['1 Scoop', '2 Scoops', '% DRI/NRV'];
  }
  rows.forEach(r => { while (r.values.length < columns.length) r.values.push('—'); });

  base.servingsPerContainer = product.servings || '';
  base.netWeight = product.weight || '';
  base.subtitle = hasEnergy ? 'NÄRINGSVÄRDE' : 'AKTIVA INGREDIENSER';
  base.tables.push({
    kind: hasEnergy ? 'nutrition' : 'active',
    style: 'grid',
    firstColumnLabel: hasEnergy ? 'Nutrient / Näringsämne' : 'Active / Aktiv',
    heading: hasEnergy ? 'Nutrition Facts' : 'Active Ingredients',
    headingSv: hasEnergy ? 'Näringsvärde' : 'Aktiva ingredienser',
    columns,
    rows
  });
  return base;
}

function initNutritionBuilder(product) {
  if (product && product.nutrition_facts && typeof product.nutrition_facts === 'object') {
    const src = product.nutrition_facts;
    nfBuilderState = {
      ...createEmptyNfState(),
      ...JSON.parse(JSON.stringify(src)),
      quickGuide: Array.isArray(src.quickGuide) ? JSON.parse(JSON.stringify(src.quickGuide)) : [],
      tables: Array.isArray(src.tables) ? JSON.parse(JSON.stringify(src.tables)) : [],
      footnotes: Array.isArray(src.footnotes) ? [...src.footnotes] : []
    };
  } else if (product && Array.isArray(product.specs) && product.specs.length > 0) {
    nfBuilderState = hydrateNfFromLegacySpecs(product);
  } else {
    nfBuilderState = createEmptyNfState();
  }

  // Populate top-level label metadata inputs
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setVal('nf-title', nfBuilderState.title);
  setVal('nf-subtitle', nfBuilderState.subtitle);
  setVal('nf-serving-size', nfBuilderState.servingSize);
  setVal('nf-ean', nfBuilderState.ean);
  setVal('nf-allergens', nfBuilderState.allergens);
  setVal('nf-caffeine', nfBuilderState.caffeineNote);
  setVal('nf-storage-en', nfBuilderState.storageEn);
  setVal('nf-storage-sv', nfBuilderState.storageSv);
  setVal('nf-manufacturer', nfBuilderState.manufacturer);
  setVal('nf-footnotes', (nfBuilderState.footnotes || []).join('\n'));

  renderQuickGuideBuilder();
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfUpdateMeta(key, value) {
  if (!nfBuilderState) nfBuilderState = createEmptyNfState();
  nfBuilderState[key] = value;
  renderAdminNutritionPreview();
}

function nfUpdateFootnotes(raw) {
  if (!nfBuilderState) nfBuilderState = createEmptyNfState();
  nfBuilderState.footnotes = String(raw || '').split('\n').map(s => s.trim()).filter(Boolean);
  renderAdminNutritionPreview();
}

function nfInsertStandardNrvNote() {
  const ta = document.getElementById('nf-footnotes');
  if (!ta) return;
  const note = 'DRI/NRV = dagligt referensintag / nutrient reference value. — = ej fastställt / not established.';
  const lines = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lines.includes(note)) {
    lines.unshift(note);
    ta.value = lines.join('\n');
    nfUpdateFootnotes(ta.value);
  }
}

// --- Quick-Guide Steps Builder ---
function nfApplyQuickGuidePreset(preset) {
  if (!nfBuilderState) nfBuilderState = createEmptyNfState();
  if (preset === 'powder') {
    nfBuilderState.quickGuide = [
      { icon: 'scoop', label: '1 PORTION 30 g', detail: '1 SKOPA' },
      { icon: 'shaker', label: '3–4 dl WATER / MILK', detail: '3–4 dl VATTEN / MJÖLK' },
      { icon: 'sunmoon', label: 'ANYTIME', detail: 'NÄR SOM HELST' }
    ];
  } else {
    nfBuilderState.quickGuide = [
      { icon: 'capsule', label: '2× CAPSULES', detail: '2× KAPSLAR' },
      { icon: 'clock', label: 'DAILY', detail: 'DAGLIGEN' }
    ];
  }
  renderQuickGuideBuilder();
  renderAdminNutritionPreview();
}

function nfAddQuickGuideStep() {
  if (!nfBuilderState) nfBuilderState = createEmptyNfState();
  if (nfBuilderState.quickGuide.length >= 4) {
    showAdminToast('Maximum 4 quick-guide steps per product', 'error');
    return;
  }
  nfBuilderState.quickGuide.push({ icon: 'clock', label: '', detail: '' });
  renderQuickGuideBuilder();
  renderAdminNutritionPreview();
}

function nfRemoveQuickGuideStep(idx) {
  nfBuilderState.quickGuide.splice(idx, 1);
  renderQuickGuideBuilder();
  renderAdminNutritionPreview();
}

function nfMoveQuickGuideStep(idx, dir) {
  const target = idx + dir;
  if (target < 0 || target >= nfBuilderState.quickGuide.length) return;
  const arr = nfBuilderState.quickGuide;
  [arr[idx], arr[target]] = [arr[target], arr[idx]];
  renderQuickGuideBuilder();
  renderAdminNutritionPreview();
}

function nfUpdateQuickGuideField(idx, field, val) {
  if (!nfBuilderState.quickGuide[idx]) return;
  nfBuilderState.quickGuide[idx][field] = val;
  renderAdminNutritionPreview();
}

function renderQuickGuideBuilder() {
  const container = document.getElementById('nf-quickguide-list');
  if (!container || !nfBuilderState) return;
  const steps = nfBuilderState.quickGuide || [];
  if (!steps.length) {
    container.innerHTML = `<div class="nf-empty-hint">No quick-guide icon steps yet. Click a preset above or "+ Add Step".</div>`;
    return;
  }
  container.innerHTML = steps.map((step, i) => `
    <div class="nf-guide-row">
      <div class="row-move-controls">
        <button type="button" class="btn-move-row" onclick="nfMoveQuickGuideStep(${i}, -1)" ${i === 0 ? 'disabled' : ''} title="Move Up"><i class="fa-solid fa-arrow-up"></i></button>
        <button type="button" class="btn-move-row" onclick="nfMoveQuickGuideStep(${i}, 1)" ${i === steps.length - 1 ? 'disabled' : ''} title="Move Down"><i class="fa-solid fa-arrow-down"></i></button>
      </div>
      <select class="nf-guide-select" onchange="nfUpdateQuickGuideField(${i}, 'icon', this.value)" aria-label="Step icon">
        ${NF_QUICK_ICONS.map(ic => `<option value="${ic.key}" ${step.icon === ic.key ? 'selected' : ''}>${escHTML(ic.label)}</option>`).join('')}
      </select>
      <input type="text" value="${escHTML(step.label || '')}" placeholder="Top label (e.g. 1 PORTION 30 g)" oninput="nfUpdateQuickGuideField(${i}, 'label', this.value)">
      <input type="text" value="${escHTML(step.detail || '')}" placeholder="Bottom detail (e.g. 1 SKOPA)" oninput="nfUpdateQuickGuideField(${i}, 'detail', this.value)">
      <button type="button" class="btn-remove-row" onclick="nfRemoveQuickGuideStep(${i})" title="Remove step"><i class="fa-solid fa-xmark"></i></button>
    </div>
  `).join('');
}

// --- Multi-Table Manager ---
function nfAddTablePreset(preset) {
  if (!nfBuilderState) nfBuilderState = createEmptyNfState();
  let tbl;
  if (preset === 'nutrition') {
    tbl = {
      kind: 'nutrition',
      style: 'grid',
      firstColumnLabel: 'Nutrient / Näringsämne',
      heading: 'Nutrition Facts',
      headingSv: 'Näringsvärde',
      columns: ['Per Serving (30 g)', 'Per 100 g'],
      rows: [
        { name: 'Energy', nameSv: 'Energi', note: '', indent: 0, bold: true, isEnergy: true, highlight: false, values: ['490 kJ / 117 kcal', '1,633 kJ / 390 kcal'] },
        { name: 'Fat', nameSv: 'Fett', note: '', indent: 0, bold: true, isEnergy: false, highlight: false, values: ['1.5 g', '5.0 g'] },
        { name: 'of which saturates', nameSv: 'varav mättat fett', note: '', indent: 1, bold: false, isEnergy: false, highlight: false, values: ['0.9 g', '3.0 g'] },
        { name: 'Carbohydrate', nameSv: 'Kolhydrat', note: '', indent: 0, bold: true, isEnergy: false, highlight: false, values: ['3.0 g', '10.0 g'] },
        { name: 'of which sugars', nameSv: 'varav sockerarter', note: '', indent: 1, bold: false, isEnergy: false, highlight: false, values: ['1.8 g', '6.0 g'] },
        { name: 'Protein', nameSv: 'Protein', note: '', indent: 0, bold: true, isEnergy: false, highlight: true, values: ['22.0 g', '73.3 g'] },
        { name: 'Salt', nameSv: 'Salt', note: '', indent: 0, bold: true, isEnergy: false, highlight: false, values: ['0.25 g', '0.83 g'] }
      ]
    };
  } else if (preset === 'active') {
    tbl = {
      kind: 'active',
      style: 'grid',
      firstColumnLabel: 'Active / Aktiv',
      heading: 'Active Ingredients',
      headingSv: 'Aktiva ingredienser',
      columns: ['Per Serving', '% DRI/NRV'],
      rows: [
        { name: 'Vitamin C', nameSv: 'Vitamin C', note: '', indent: 0, bold: false, isEnergy: false, highlight: false, values: ['500 mg', '625%'] }
      ]
    };
    nfInsertStandardNrvNote();
  } else if (preset === 'pwo') {
    tbl = {
      kind: 'active',
      style: 'grid',
      firstColumnLabel: 'Active / Aktiv',
      heading: 'Active Ingredients',
      headingSv: 'Aktiva ingredienser',
      columns: ['1 Scoop (8 g)', '2 Scoops (16 g)', '% DRI/NRV'],
      rows: [
        { name: 'L-Citrulline Malate', nameSv: 'L-Citrullinmalat', note: '', indent: 0, bold: false, isEnergy: false, highlight: false, values: ['3,000 mg', '6,000 mg', '—'] },
        { name: 'Beta-Alanine', nameSv: 'Beta-alanin', note: '', indent: 0, bold: false, isEnergy: false, highlight: false, values: ['1,600 mg', '3,200 mg', '—'] },
        { name: 'Caffeine', nameSv: 'Koffein', note: '', indent: 0, bold: true, isEnergy: false, highlight: true, values: ['150 mg', '300 mg', '—'] }
      ]
    };
    nfInsertStandardNrvNote();
  } else {
    tbl = {
      kind: 'active',
      style: 'grid',
      firstColumnLabel: 'Ingredient / Ämne',
      heading: 'Custom Table',
      headingSv: '',
      columns: ['Per Serving'],
      rows: [
        { name: '', nameSv: '', note: '', indent: 0, bold: false, isEnergy: false, highlight: false, values: [''] }
      ]
    };
  }
  nfBuilderState.tables.push(tbl);
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

async function nfCopyFromProduct() {
  const sel = document.getElementById('nf-copy-source');
  const sourceId = sel?.value;
  if (!sourceId) {
    showAdminToast('Select a product to copy its table from', 'error');
    return;
  }
  try {
    const src = await fetchAPI(`/api/products/${sourceId}`);
    if (!src || !src.nutrition_facts || !Array.isArray(src.nutrition_facts.tables) || !src.nutrition_facts.tables.length) {
      showAdminToast('Selected product has no nutrition tables', 'error');
      return;
    }
    const copy = JSON.parse(JSON.stringify(src.nutrition_facts));
    nfBuilderState.tables = copy.tables;
    nfBuilderState.title = copy.title || nfBuilderState.title;
    nfBuilderState.subtitle = copy.subtitle || nfBuilderState.subtitle;
    nfBuilderState.tableStyle = copy.tableStyle || 'grid';
    if (!nfBuilderState.servingSize && copy.servingSize) nfBuilderState.servingSize = copy.servingSize;
    if ((!nfBuilderState.quickGuide || !nfBuilderState.quickGuide.length) && Array.isArray(copy.quickGuide)) {
      nfBuilderState.quickGuide = copy.quickGuide;
    }
    if (!nfBuilderState.storageEn && copy.storageEn) nfBuilderState.storageEn = copy.storageEn;
    if (!nfBuilderState.storageSv && copy.storageSv) nfBuilderState.storageSv = copy.storageSv;
    if ((!nfBuilderState.footnotes || !nfBuilderState.footnotes.length) && Array.isArray(copy.footnotes)) {
      nfBuilderState.footnotes = copy.footnotes;
    }

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
    setVal('nf-title', nfBuilderState.title);
    setVal('nf-subtitle', nfBuilderState.subtitle);
    setVal('nf-serving-size', nfBuilderState.servingSize);
    setVal('nf-storage-en', nfBuilderState.storageEn);
    setVal('nf-storage-sv', nfBuilderState.storageSv);
    setVal('nf-footnotes', (nfBuilderState.footnotes || []).join('\n'));

    renderQuickGuideBuilder();
    renderNutritionTablesBuilder();
    renderAdminNutritionPreview();
    markProductFormDirty(true);
    showAdminToast(`Copied ${copy.tables.length} table(s) from ${src.name}`, 'success');
  } catch (err) {
    showAdminToast(err.message || 'Failed to copy tables', 'error');
  }
}

async function nfDeleteTable(tIdx) {
  const confirmed = await adminConfirm({
    title: `Remove Table #${tIdx + 1}?`,
    message: 'This will remove the table and all its rows from this product label.',
    confirmText: 'Remove Table',
    danger: true
  });
  if (!confirmed) return;
  nfBuilderState.tables.splice(tIdx, 1);
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
  markProductFormDirty(true);
}

function nfDuplicateRow(tIdx, rIdx) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl || !tbl.rows[rIdx]) return;
  const clone = JSON.parse(JSON.stringify(tbl.rows[rIdx]));
  tbl.rows.splice(rIdx + 1, 0, clone);
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
  markProductFormDirty(true);
}

function nfDuplicateTable(tIdx) {
  const src = nfBuilderState.tables[tIdx];
  if (!src) return;
  const copy = JSON.parse(JSON.stringify(src));
  copy.heading = `${copy.heading || 'Table'} (Copy)`;
  nfBuilderState.tables.splice(tIdx + 1, 0, copy);
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfMoveTable(tIdx, dir) {
  const target = tIdx + dir;
  if (target < 0 || target >= nfBuilderState.tables.length) return;
  const arr = nfBuilderState.tables;
  [arr[tIdx], arr[target]] = [arr[target], arr[tIdx]];
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfUpdateTableProp(tIdx, prop, val) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl) return;
  tbl[prop] = val;
  if (prop === 'style' && tIdx === 0) nfBuilderState.tableStyle = val;
  renderAdminNutritionPreview();
}

function nfAddColumn(tIdx) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl) return;
  if (tbl.columns.length >= 6) {
    showAdminToast('Maximum 6 value columns per table', 'error');
    return;
  }
  tbl.columns.push(`Col ${tbl.columns.length + 1}`);
  tbl.rows.forEach(r => {
    if (!Array.isArray(r.values)) r.values = [];
    r.values.push('');
  });
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfUpdateColumn(tIdx, cIdx, val) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl || tbl.columns[cIdx] === undefined) return;
  tbl.columns[cIdx] = val;
  renderAdminNutritionPreview();
}

function nfMoveColumn(tIdx, cIdx, dir) {
  const tbl = nfBuilderState.tables[tIdx];
  const target = cIdx + dir;
  if (!tbl || target < 0 || target >= tbl.columns.length) return;
  [tbl.columns[cIdx], tbl.columns[target]] = [tbl.columns[target], tbl.columns[cIdx]];
  tbl.rows.forEach(r => {
    if (!Array.isArray(r.values)) r.values = [];
    while (r.values.length < tbl.columns.length) r.values.push('');
    [r.values[cIdx], r.values[target]] = [r.values[target], r.values[cIdx]];
  });
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfRemoveColumn(tIdx, cIdx) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl) return;
  if (tbl.columns.length <= 1) {
    showAdminToast('A table must have at least 1 value column', 'error');
    return;
  }
  tbl.columns.splice(cIdx, 1);
  tbl.rows.forEach(r => {
    if (Array.isArray(r.values)) r.values.splice(cIdx, 1);
  });
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfAddRow(tIdx) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl) return;
  tbl.rows.push({
    name: '',
    nameSv: '',
    note: '',
    indent: 0,
    bold: false,
    isEnergy: false,
    highlight: false,
    values: tbl.columns.map(() => '')
  });
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfRemoveRow(tIdx, rIdx) {
  const tbl = nfBuilderState.tables[tIdx];
  if (!tbl) return;
  tbl.rows.splice(rIdx, 1);
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfMoveRow(tIdx, rIdx, dir) {
  const tbl = nfBuilderState.tables[tIdx];
  const target = rIdx + dir;
  if (!tbl || target < 0 || target >= tbl.rows.length) return;
  [tbl.rows[rIdx], tbl.rows[target]] = [tbl.rows[target], tbl.rows[rIdx]];
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function nfUpdateRowField(tIdx, rIdx, field, val) {
  const row = nfBuilderState.tables[tIdx]?.rows[rIdx];
  if (!row) return;
  row[field] = val;
  renderAdminNutritionPreview();
}

function nfUpdateRowCell(tIdx, rIdx, cIdx, val) {
  const row = nfBuilderState.tables[tIdx]?.rows[rIdx];
  if (!row) return;
  if (!Array.isArray(row.values)) row.values = [];
  row.values[cIdx] = val;
  renderAdminNutritionPreview();
}

function nfToggleRowFlag(tIdx, rIdx, flag) {
  const row = nfBuilderState.tables[tIdx]?.rows[rIdx];
  if (!row) return;
  if (flag === 'indent') {
    row.indent = row.indent ? 0 : 1;
  } else {
    row[flag] = !row[flag];
  }
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
}

function renderNutritionTablesBuilder() {
  const container = document.getElementById('nf-tables-container');
  if (!container || !nfBuilderState) return;
  const tables = nfBuilderState.tables || [];

  const tabCountEl = document.getElementById('studio-nf-tab-count');
  if (tabCountEl) tabCountEl.textContent = String(tables.length);

  if (!tables.length) {
    container.innerHTML = `
      <div class="nf-empty-state">
        <i class="fa-solid fa-table-list"></i>
        <div><strong>No nutrition tables yet</strong></div>
        <p>Click any template button above to create a Nutrition Facts table, Active Ingredients table, or a Blank Custom Table.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = tables.map((tbl, tIdx) => {
    const cols = Array.isArray(tbl.columns) && tbl.columns.length ? tbl.columns : ['Per Serving'];
    const rows = Array.isArray(tbl.rows) ? tbl.rows : [];
    const styleVal = tbl.style === 'horizontal' ? 'horizontal' : 'grid';
    const kindVal = tbl.kind === 'nutrition' ? 'nutrition' : 'active';

    return `
      <div class="nf-editor-table-card" data-table-index="${tIdx}">
        <div class="nf-editor-table-head">
          <div class="nf-editor-table-badge">Table #${tIdx + 1}</div>
          <div class="nf-editor-table-actions">
            <button type="button" class="btn-move-row" onclick="nfMoveTable(${tIdx}, -1)" ${tIdx === 0 ? 'disabled' : ''} title="Move Table Up"><i class="fa-solid fa-arrow-up"></i></button>
            <button type="button" class="btn-move-row" onclick="nfMoveTable(${tIdx}, 1)" ${tIdx === tables.length - 1 ? 'disabled' : ''} title="Move Table Down"><i class="fa-solid fa-arrow-down"></i></button>
            <button type="button" class="btn-move-row" onclick="nfDuplicateTable(${tIdx})" title="Duplicate Table"><i class="fa-regular fa-copy"></i></button>
            <button type="button" class="nf-btn-danger-sm" onclick="nfDeleteTable(${tIdx})" title="Delete Table"><i class="fa-solid fa-trash-can"></i></button>
          </div>
        </div>

        <div class="nf-table-settings-grid">
          <div class="nf-field">
            <label>Heading (EN)</label>
            <input type="text" value="${escHTML(tbl.heading || '')}" placeholder="Nutrition Facts / Active Ingredients" oninput="nfUpdateTableProp(${tIdx}, 'heading', this.value)">
          </div>
          <div class="nf-field">
            <label>Heading (SV)</label>
            <input type="text" value="${escHTML(tbl.headingSv || '')}" placeholder="Näringsvärde / Aktiva ingredienser" oninput="nfUpdateTableProp(${tIdx}, 'headingSv', this.value)">
          </div>
          <div class="nf-field">
            <label>First Column Header</label>
            <input type="text" value="${escHTML(tbl.firstColumnLabel || '')}" placeholder="Nutrient / Näringsämne" oninput="nfUpdateTableProp(${tIdx}, 'firstColumnLabel', this.value)">
          </div>
          <div class="nf-field">
            <label>Table Border Style</label>
            <select onchange="nfUpdateTableProp(${tIdx}, 'style', this.value)">
              <option value="grid" ${styleVal === 'grid' ? 'selected' : ''}>Grid (Full Borders)</option>
              <option value="horizontal" ${styleVal === 'horizontal' ? 'selected' : ''}>Horizontal Rules (Whey Style)</option>
            </select>
          </div>
          <div class="nf-field">
            <label>Table Type</label>
            <select onchange="nfUpdateTableProp(${tIdx}, 'kind', this.value)">
              <option value="nutrition" ${kindVal === 'nutrition' ? 'selected' : ''}>Nutrition Facts</option>
              <option value="active" ${kindVal === 'active' ? 'selected' : ''}>Active Ingredients</option>
            </select>
          </div>
        </div>

        <!-- Dynamic Value Columns -->
        <div class="nf-columns-editor">
          <div class="nf-subhead-row">
            <span class="nf-mini-label">Value Columns (${cols.length}/6)</span>
            <button type="button" class="nf-preset-btn nf-preset-btn--accent" onclick="nfAddColumn(${tIdx})">
              <i class="fa-solid fa-plus"></i> Add Column
            </button>
          </div>
          <div class="nf-columns-chips">
            ${cols.map((col, cIdx) => `
              <div class="nf-col-chip">
                <input type="text" value="${escHTML(col)}" placeholder="Column ${cIdx + 1}" oninput="nfUpdateColumn(${tIdx}, ${cIdx}, this.value)">
                <button type="button" class="nf-chip-btn" onclick="nfMoveColumn(${tIdx}, ${cIdx}, -1)" ${cIdx === 0 ? 'disabled' : ''} title="Move Left"><i class="fa-solid fa-chevron-left"></i></button>
                <button type="button" class="nf-chip-btn" onclick="nfMoveColumn(${tIdx}, ${cIdx}, 1)" ${cIdx === cols.length - 1 ? 'disabled' : ''} title="Move Right"><i class="fa-solid fa-chevron-right"></i></button>
                <button type="button" class="nf-chip-btn nf-chip-btn--del" onclick="nfRemoveColumn(${tIdx}, ${cIdx})" ${cols.length <= 1 ? 'disabled' : ''} title="Remove Column"><i class="fa-solid fa-xmark"></i></button>
              </div>
            `).join('')}
          </div>
        </div>

        <!-- Rows Matrix -->
        <div class="nf-rows-editor">
          <div class="nf-mini-label" style="margin-bottom:8px;">Rows (${rows.length})</div>
          <div class="nf-rows-list">
            ${rows.map((row, rIdx) => `
              <div class="nf-editor-row ${row.indent ? 'is-indent' : ''} ${row.highlight ? 'is-highlight' : ''}">
                <div class="nf-row-top">
                  <div class="row-move-controls">
                    <button type="button" class="btn-move-row" onclick="nfMoveRow(${tIdx}, ${rIdx}, -1)" ${rIdx === 0 ? 'disabled' : ''} title="Move Up"><i class="fa-solid fa-arrow-up"></i></button>
                    <button type="button" class="btn-move-row" onclick="nfMoveRow(${tIdx}, ${rIdx}, 1)" ${rIdx === rows.length - 1 ? 'disabled' : ''} title="Move Down"><i class="fa-solid fa-arrow-down"></i></button>
                  </div>
                  <input type="text" class="nf-input-name" value="${escHTML(row.name || '')}" placeholder="Nutrient / Active (EN)" oninput="nfUpdateRowField(${tIdx}, ${rIdx}, 'name', this.value)">
                  <input type="text" class="nf-input-sv" value="${escHTML(row.nameSv || '')}" placeholder="Swedish (SV)" oninput="nfUpdateRowField(${tIdx}, ${rIdx}, 'nameSv', this.value)">
                  <input type="text" class="nf-input-note" value="${escHTML(row.note || '')}" placeholder="Badge (e.g. 200 mesh)" oninput="nfUpdateRowField(${tIdx}, ${rIdx}, 'note', this.value)">
                  <div class="nf-row-flags">
                    <button type="button" class="nf-flag-btn ${row.bold ? 'active' : ''}" onclick="nfToggleRowFlag(${tIdx}, ${rIdx}, 'bold')" title="Bold Row">B</button>
                    <button type="button" class="nf-flag-btn ${row.indent ? 'active' : ''}" onclick="nfToggleRowFlag(${tIdx}, ${rIdx}, 'indent')" title="Sub-row Indent (of which...)">↳</button>
                    <button type="button" class="nf-flag-btn ${row.highlight ? 'active' : ''}" onclick="nfToggleRowFlag(${tIdx}, ${rIdx}, 'highlight')" title="Highlight Row (e.g. Protein)"><i class="fa-solid fa-star"></i></button>
                    <button type="button" class="nf-flag-btn ${row.isEnergy ? 'active' : ''}" onclick="nfToggleRowFlag(${tIdx}, ${rIdx}, 'isEnergy')" title="Energy Row (kJ / kcal split)"><i class="fa-solid fa-bolt"></i></button>
                  </div>
                  <button type="button" class="btn-move-row" onclick="nfDuplicateRow(${tIdx}, ${rIdx})" title="Duplicate Row"><i class="fa-regular fa-copy"></i></button>
                  <button type="button" class="btn-remove-row" onclick="nfRemoveRow(${tIdx}, ${rIdx})" title="Remove Row"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="nf-row-values" style="grid-template-columns: repeat(${cols.length}, minmax(0, 1fr));">
                  ${cols.map((colName, cIdx) => `
                    <label class="nf-val-cell">
                      <span>${escHTML(colName || `Col ${cIdx + 1}`)}</span>
                      <input type="text" value="${escHTML((row.values && row.values[cIdx]) || '')}" placeholder="e.g. 22 g or —" oninput="nfUpdateRowCell(${tIdx}, ${rIdx}, ${cIdx}, this.value)">
                    </label>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>
          <button type="button" class="btn-add-row" onclick="nfAddRow(${tIdx})">
            <i class="fa-solid fa-plus" style="margin-right:4px;"></i> Add Row
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function collectNutritionFactsPayload() {
  if (!nfBuilderState) return null;
  const weightInput = document.getElementById('product-weight')?.value.trim() || '';
  const servingsInput = document.getElementById('product-servings')?.value.trim() || '';

  const cleanTables = (nfBuilderState.tables || []).map(tbl => {
    const cols = (Array.isArray(tbl.columns) ? tbl.columns : [])
      .map(c => String(c || '').trim())
      .filter(Boolean);
    const safeCols = cols.length ? cols.slice(0, 6) : ['Per Serving'];
    const cleanRows = (Array.isArray(tbl.rows) ? tbl.rows : [])
      .map(r => {
        const name = String(r.name || '').trim();
        if (!name) return null;
        return {
          name,
          nameSv: String(r.nameSv || '').trim(),
          note: String(r.note || '').trim(),
          indent: r.indent ? 1 : 0,
          bold: Boolean(r.bold),
          isEnergy: Boolean(r.isEnergy),
          highlight: Boolean(r.highlight),
          values: safeCols.map((_, idx) => String((r.values && r.values[idx]) || '').trim() || '—')
        };
      })
      .filter(Boolean);
    if (!cleanRows.length) return null;
    const kind = tbl.kind === 'nutrition' ? 'nutrition' : 'active';
    return {
      kind,
      style: tbl.style === 'horizontal' ? 'horizontal' : 'grid',
      firstColumnLabel: String(tbl.firstColumnLabel || '').trim() || (kind === 'nutrition' ? 'Nutrient / Näringsämne' : 'Active / Aktiv'),
      heading: String(tbl.heading || '').trim() || (kind === 'nutrition' ? 'Nutrition Facts' : 'Active Ingredients'),
      headingSv: String(tbl.headingSv || '').trim(),
      columns: safeCols,
      rows: cleanRows
    };
  }).filter(Boolean);

  if (!cleanTables.length) return null;

  const cleanGuide = (nfBuilderState.quickGuide || [])
    .map(g => ({
      icon: g.icon || 'clock',
      label: String(g.label || '').trim(),
      detail: String(g.detail || '').trim()
    }))
    .filter(g => g.label || g.detail)
    .slice(0, 4);

  return {
    title: String(nfBuilderState.title || '').trim() || 'Nutrition Facts',
    subtitle: String(nfBuilderState.subtitle || '').trim() || 'NÄRINGSVÄRDE',
    tableStyle: cleanTables[0].style || 'grid',
    servingSize: String(nfBuilderState.servingSize || '').trim(),
    servingsPerContainer: servingsInput || String(nfBuilderState.servingsPerContainer || '').trim(),
    netWeight: weightInput || String(nfBuilderState.netWeight || '').trim(),
    ean: String(nfBuilderState.ean || '').trim(),
    manufacturer: String(nfBuilderState.manufacturer || '').trim(),
    storageEn: String(nfBuilderState.storageEn || '').trim(),
    storageSv: String(nfBuilderState.storageSv || '').trim(),
    quickGuide: cleanGuide,
    tables: cleanTables,
    footnotes: (nfBuilderState.footnotes || []).map(f => String(f || '').trim()).filter(Boolean),
    caffeineNote: String(nfBuilderState.caffeineNote || '').trim(),
    allergens: String(nfBuilderState.allergens || '').trim()
  };
}

function adminFormatEnergyCell(val) {
  const s = String(val || '').trim();
  const match = s.match(/^([\d.,\s]+kJ)\s*\/\s*([\d.,\s]+kcal)$/i);
  if (match) {
    return `<span class="nf-energy-kcal">${escHTML(match[2].trim())}</span><span class="nf-energy-kj">${escHTML(match[1].trim())}</span>`;
  }
  return escHTML(s);
}

function renderAdminNutritionPreview() {
  const labelBox = document.getElementById('nf-live-preview-box');
  const usageBox = document.getElementById('usage-live-preview-box');
  if (!labelBox && !usageBox) return;

  const nf = collectNutritionFactsPayload();
  const iconMap = Object.fromEntries(NF_QUICK_ICONS.map(i => [i.key, i.fa]));

  // Render Usage & Allergens live preview pane
  if (usageBox) {
    const guideSteps = (nfBuilderState && Array.isArray(nfBuilderState.quickGuide))
      ? nfBuilderState.quickGuide.filter(g => (g.label || '').trim() || (g.detail || '').trim())
      : [];
    const allergens = (nfBuilderState && nfBuilderState.allergens) ? nfBuilderState.allergens.trim() : '';
    const rawUsageEn = document.getElementById('product-usage-en')?.value.trim() || '';
    const usageEn = rawUsageEn
      .split(/\n{2,}/)
      .filter(p => !/^(Storage:|Förvaring:|Keep out of reach of young children\.|Förvaras utom räckhåll för små barn\.)/i.test(p.trim()))
      .join('\n\n')
      .trim();

    const guideHtml = guideSteps.length ? `
      <div class="usage-quick-guide" style="margin-bottom:12px;">
        ${guideSteps.map(step => `
          <div class="usage-guide-card">
            <div class="usage-guide-icon"><i class="${iconMap[step.icon] || 'fa-regular fa-clock'}"></i></div>
            ${step.label ? `<div class="usage-guide-label">${escHTML(step.label)}</div>` : ''}
            ${step.detail ? `<div class="usage-guide-detail">${escHTML(step.detail)}</div>` : ''}
          </div>
        `).join('')}
      </div>
    ` : '<div class="nf-empty-hint" style="margin-bottom:10px;">Add Quick-Guide steps to show the icon strip here.</div>';

    usageBox.innerHTML = `
      <div class="usage-preview-card">
        ${guideHtml}
        ${usageEn ? `<div class="usage-preview-text">${escHTML(usageEn).slice(0, 260)}${usageEn.length > 260 ? '…' : ''}</div>` : ''}
        ${allergens ? `
          <div class="nf-allergen-box" style="margin-top:10px;">
            <span class="nf-allergen-tag">Allergens:</span>
            <span>${escHTML(allergens)}</span>
          </div>
        ` : ''}
      </div>
    `;
  }

  if (!labelBox) return;
  if (!nf) {
    labelBox.innerHTML = `<div class="nf-empty-hint" style="padding:20px; text-align:center;">Add a table in the <strong>Nutrition Tables</strong> tab to preview the live bronze label here.</div>`;
    return;
  }

  const tablesHtml = nf.tables.map((table, idx) => {
    const cols = table.columns;
    const nrvIdx = cols.findIndex(c => /NRV|DRI|%/i.test(c));
    const styleCls = table.style === 'horizontal' ? 'nf-table--horizontal' : 'nf-table--grid';
    const showBanner = nf.tables.length > 1 || (idx === 0 && table.heading.toLowerCase() !== nf.title.toLowerCase());
    return `
      <div class="nf-table-block">
        ${showBanner ? `
          <div class="nf-section-banner">
            <span class="nf-section-title">${escHTML(table.heading)}</span>
            ${table.headingSv ? `<span class="nf-section-title-sv">${escHTML(table.headingSv)}</span>` : ''}
          </div>
        ` : ''}
        <div class="nf-table-wrap">
          <table class="nf-table ${styleCls}">
            <thead>
              <tr>
                <th>${escHTML(table.firstColumnLabel)}</th>
                ${cols.map(c => `<th>${escHTML(c)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${table.rows.map(row => {
                const cls = [
                  row.isEnergy ? 'nf-row--energy' : '',
                  row.bold ? 'nf-row--bold' : '',
                  row.highlight ? 'nf-row--highlight' : '',
                  row.indent ? 'nf-row--indent' : ''
                ].filter(Boolean).join(' ');
                return `
                  <tr class="${cls}">
                    <td>
                      <div class="nf-name-wrap">
                        <span class="nf-name-main">
                          <span class="nf-name-en">${escHTML(row.name)}</span>
                          ${row.note ? `<span class="nf-note-badge">${escHTML(row.note)}</span>` : ''}
                        </span>
                        ${row.nameSv ? `<span class="nf-name-sv">${escHTML(row.nameSv)}</span>` : ''}
                      </div>
                    </td>
                    ${cols.map((_, cIdx) => {
                      const val = row.values[cIdx] || '—';
                      const isNrv = cIdx === nrvIdx;
                      const isEmpty = val === '—' || val === '-';
                      if (row.isEnergy && !isNrv) return `<td class="nf-col-val">${adminFormatEnergyCell(val)}</td>`;
                      if (isNrv) return `<td class="nf-col-nrv ${isEmpty ? 'nf-col-nrv--empty' : ''}">${escHTML(val)}</td>`;
                      return `<td class="nf-col-val">${escHTML(val)}</td>`;
                    }).join('')}
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }).join('');

  const srvText = nf.servingsPerContainer
    ? (/capsule|tablet|softgel|serving/i.test(nf.servingsPerContainer) ? nf.servingsPerContainer : `${nf.servingsPerContainer} Servings`)
    : '';
  const hasFooter = Boolean(nf.footnotes.length || nf.caffeineNote || nf.allergens);

  labelBox.innerHTML = `
    <div class="nf-label">
      <div class="nf-header">
        <h3 class="nf-title">${escHTML(nf.title)}</h3>
        <span class="nf-subtitle">${escHTML(nf.subtitle)}</span>
      </div>
      ${(srvText || nf.netWeight || nf.servingSize) ? `
        <div class="nf-meta">
          ${(srvText || nf.netWeight) ? `
            <div class="nf-meta-row">
              <span>${srvText ? `${escHTML(srvText)} per container` : 'Package size'}</span>
              ${nf.netWeight ? `<span class="nf-meta-weight">${/capsule|tablet|softgel/i.test(nf.netWeight) ? escHTML(nf.netWeight) : `Net Wt. ${escHTML(nf.netWeight)}`}</span>` : ''}
            </div>
          ` : ''}
          ${nf.servingSize ? `
            <div class="nf-meta-row nf-meta-row--serving">
              <span>Serving size</span>
              <span>${escHTML(nf.servingSize)}</span>
            </div>
          ` : ''}
        </div>
      ` : ''}
      <div class="nf-bar-thick"></div>
      ${tablesHtml}
      ${hasFooter ? `
        <div class="nf-bar-medium"></div>
        <div class="nf-footer">
          ${nf.footnotes.length ? `<div class="nf-footnotes">${nf.footnotes.map(n => `<p class="nf-footnote">${escHTML(n)}</p>`).join('')}</div>` : ''}
          ${nf.caffeineNote ? `<div class="nf-caffeine-box"><i class="fa-solid fa-bolt"></i><span>${escHTML(nf.caffeineNote)}</span></div>` : ''}
          ${nf.allergens ? `<div class="nf-allergen-box"><span class="nf-allergen-tag">Allergens:</span><span>${escHTML(nf.allergens)}</span></div>` : ''}
        </div>
      ` : ''}
    </div>
  `;
}

// ===== PRO FLAVOR COLOR SUITE =====
const FLAVOR_COLOR_PRESETS = [
  { name: 'Lime', color: '#84cc16' },
  { name: 'Lemon', color: '#eab308' },
  { name: 'Mango', color: '#f97316' },
  { name: 'Watermelon', color: '#ef4444' },
  { name: 'Strawberry', color: '#ec4899' },
  { name: 'Berry Grape', color: '#a855f7' },
  { name: 'Blue Razz', color: '#06b6d4' },
  { name: 'Mint Ice', color: '#14b8a6' },
  { name: 'Chocolate', color: '#78350f' },
  { name: 'Vanilla Cream', color: '#fef08a' },
  { name: 'Unflavoured', color: '#94a3b8' },
  { name: 'Pure White', color: '#ffffff' }
];

function addFlavorRow(flavorName = '', colorCode = '#ffffff') {
  const container = document.getElementById('flavors-rows');
  if (!container) return;
  const safeColor = sanitizeHexColor(colorCode, '#ffffff');
  const count = container.querySelectorAll('.flavor-edit-row').length + 1;
  const row = document.createElement('div');
  row.className = 'flavor-edit-row';

  const presetsHtml = FLAVOR_COLOR_PRESETS.map(p => `
    <button type="button" class="palette-dot-btn" style="background:${p.color};" title="${escHTML(p.name)} (${p.color})"
            onclick="setFlavorRowColor(this, '${p.color}')"></button>
  `).join('');

  row.innerHTML = `
    <div class="flavor-row-main">
      <span class="flavor-row-index">#${count}</span>
      <div class="row-move-controls">
        <button type="button" class="btn-move-row move-up" onclick="moveFlavorRow(this, -1)" title="Move Flavor Up"><i class="fa-solid fa-arrow-up"></i></button>
        <button type="button" class="btn-move-row move-down" onclick="moveFlavorRow(this, 1)" title="Move Flavor Down"><i class="fa-solid fa-arrow-down"></i></button>
      </div>
      <input type="text" class="flavor-name-input" placeholder="Flavor name (e.g. Chocolate Muffin, Pineapple)" value="${escHTML(flavorName)}" oninput="updateFlavorPreview(this)">

      <div class="flavor-color-picker-wrap">
        <input type="color" class="flavor-color-picker" value="${safeColor}" title="Pick custom color wheel" oninput="syncFlavorColor(this, 'picker')">
        <input type="text" class="flavor-hex-input" maxlength="7" value="${safeColor.toUpperCase()}" placeholder="#FFFFFF" oninput="syncFlavorColor(this, 'hex')">
      </div>

      <div class="flavor-preview-pill">
        <span class="flavor-pill-dot" style="background:${safeColor};"></span>
        <span class="flavor-pill-text">${escHTML(flavorName) || 'Flavor'}</span>
      </div>

      <button type="button" class="btn-remove-row" onclick="removeFlavorRow(this)" title="Remove Flavor"><i class="fa-solid fa-xmark"></i></button>
    </div>

    <div class="flavor-quick-palette">
      <span class="flavor-quick-label">Color Presets:</span>
      ${presetsHtml}
    </div>
  `;
  container.appendChild(row);
  reindexFlavorRows();
}

function removeFlavorRow(btn) {
  btn.closest('.flavor-edit-row')?.remove();
  reindexFlavorRows();
}

function moveFlavorRow(btn, dir) {
  const row = btn.closest('.flavor-edit-row');
  const container = document.getElementById('flavors-rows');
  if (!row || !container) return;
  if (dir < 0 && row.previousElementSibling) {
    container.insertBefore(row, row.previousElementSibling);
  } else if (dir > 0 && row.nextElementSibling) {
    container.insertBefore(row.nextElementSibling, row);
  }
  reindexFlavorRows();
}

function reindexFlavorRows() {
  const container = document.getElementById('flavors-rows');
  if (!container) return;
  const rows = container.querySelectorAll('.flavor-edit-row');
  rows.forEach((row, i) => {
    const badge = row.querySelector('.flavor-row-index');
    if (badge) badge.textContent = `#${i + 1}`;
    const up = row.querySelector('.move-up');
    const down = row.querySelector('.move-down');
    if (up) up.disabled = i === 0;
    if (down) down.disabled = i === rows.length - 1;
  });
  updateVariantSyncHelper();
}

function setFlavorRowColor(btn, color) {
  const safe = sanitizeHexColor(color, '#ffffff');
  const row = btn.closest('.flavor-edit-row');
  const picker = row.querySelector('.flavor-color-picker');
  const hex = row.querySelector('.flavor-hex-input');
  const dot = row.querySelector('.flavor-pill-dot');
  if (picker) picker.value = safe;
  if (hex) hex.value = safe.toUpperCase();
  if (dot) dot.style.background = safe;
  refreshProductLivePreview();
}

function syncFlavorColor(el, source) {
  const row = el.closest('.flavor-edit-row');
  const picker = row.querySelector('.flavor-color-picker');
  const hex = row.querySelector('.flavor-hex-input');
  const dot = row.querySelector('.flavor-pill-dot');
  let val = el.value.trim();

  if (source === 'picker') {
    const safe = sanitizeHexColor(val, '#ffffff');
    if (hex) hex.value = safe.toUpperCase();
    if (dot) dot.style.background = safe;
  } else if (source === 'hex') {
    if (!val.startsWith('#') && val.length > 0) val = '#' + val;
    if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
      if (picker) picker.value = val.toLowerCase();
      if (dot) dot.style.background = val.toLowerCase();
    }
  }
}

function updateFlavorPreview(input) {
  const row = input.closest('.flavor-edit-row');
  const textEl = row.querySelector('.flavor-pill-text');
  if (textEl) {
    textEl.textContent = input.value.trim() || 'Flavor';
  }
  updateVariantSyncHelper();
  refreshProductLivePreview();
}

function updateVariantSyncHelper() {
  const helper = document.getElementById('variant-sync-helper');
  if (!helper) return;

  const imageCount = document.querySelectorAll('#product-image-preview .image-preview-item').length;
  const namedFlavors = Array.from(document.querySelectorAll('#flavors-rows .flavor-name-input'))
    .map(el => el.value.trim())
    .filter(Boolean);
  const flavorCount = namedFlavors.length;

  if (flavorCount === 0 && imageCount === 0) {
    helper.innerHTML = `<i class="fa-solid fa-circle-info" style="color:#10b981; margin-right:6px;"></i> Upload product images and optional flavor badge to preview showroom gallery mode.`;
    return;
  }

  if (flavorCount === 0) {
    helper.innerHTML = `<i class="fa-solid fa-images" style="color:#10b981; margin-right:6px;"></i> <strong>Standalone Product Page:</strong> All <strong>${imageCount}</strong> image${imageCount === 1 ? '' : 's'} appear in the showroom gallery.`;
    return;
  }

  if (flavorCount === 1) {
    const extraSlides = Math.max(0, imageCount - 1);
    const extraNote = extraSlides > 0
      ? ` Plus <strong>${extraSlides}</strong> additional gallery slide${extraSlides === 1 ? '' : 's'} (e.g., Directions &amp; Nutrition Facts labels).`
      : '';
    helper.innerHTML = `<i class="fa-solid fa-circle-check" style="color:#10b981; margin-right:6px;"></i> <strong>Dedicated Single-Flavor Product Page (${escHTML(namedFlavors[0])}):</strong> Uses the starred <strong>Primary</strong> image as card cover.${extraNote}`;
    return;
  }

  if (imageCount >= flavorCount) {
    const sharedExtra = imageCount - flavorCount;
    const extraText = sharedExtra > 0
      ? ` Image${sharedExtra > 1 ? 's' : ''} <strong>#${flavorCount + 1}${sharedExtra > 1 ? `–#${imageCount}` : ''}</strong> appear as shared gallery photos.`
      : '';
    helper.innerHTML = `<i class="fa-solid fa-link" style="color:#10b981; margin-right:6px;"></i> <strong>Multi-Flavor 1-to-1 Sync:</strong> Flavors <strong>#1–#${flavorCount}</strong> pair with Images <strong>#1–#${flavorCount}</strong>.${extraText}`;
  } else {
    helper.innerHTML = `<i class="fa-solid fa-triangle-exclamation" style="color:#f59e0b; margin-right:6px;"></i> <strong>${flavorCount}</strong> flavors defined with <strong>${imageCount}</strong> image${imageCount === 1 ? '' : 's'}. Flavors without a matching image index will display the Primary cover image until uploaded.`;
  }
}

// ===== BADGE CONTROLS & LIVE SIMULATION =====
function syncBadgeColor(val) {
  if (!val.startsWith('#') && val.length > 0) val = '#' + val;
  const picker = document.getElementById('product-badge-color');
  const hex = document.getElementById('product-badge-color-hex');
  const dot = document.getElementById('admin-live-badge-dot');
  const preview = document.getElementById('admin-live-badge-preview');

  if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
    const lower = val.toLowerCase();
    if (picker) picker.value = lower;
    if (hex) hex.value = val.toUpperCase();
    if (dot) dot.style.background = lower;
    if (preview) {
      preview.style.borderColor = `${lower}55`;
      preview.style.boxShadow = `0 4px 14px ${lower}33`;
    }
  }
}

function setBadgePreset(color, defaultText) {
  const safe = sanitizeHexColor(color, '#10b981');
  const picker = document.getElementById('product-badge-color');
  const hex = document.getElementById('product-badge-color-hex');
  const textInput = document.getElementById('product-badge-text');
  const isNewCheck = document.getElementById('product-new');
  if (picker) picker.value = safe;
  if (hex) hex.value = safe.toUpperCase();
  if (isNewCheck) isNewCheck.checked = true;
  if (textInput && (!textInput.value || ['NEW', 'HOT', 'SALE', 'FRESH', 'LIMITED', 'STEALTH'].includes(textInput.value))) {
    textInput.value = defaultText;
  }
  updateLiveBadgePreview();
}

function updateLiveBadgePreview() {
  const isNew = document.getElementById('product-new')?.checked;
  const customText = document.getElementById('product-badge-text')?.value.trim();
  const color = sanitizeHexColor(document.getElementById('product-badge-color')?.value, '#10b981');
  const preview = document.getElementById('admin-live-badge-preview');
  const dot = document.getElementById('admin-live-badge-dot');
  const textEl = document.getElementById('admin-live-badge-text');

  const displayText = customText || (isNew ? 'NEW' : '');

  if (preview && textEl) {
    if (displayText) {
      preview.style.display = 'inline-flex';
      if (dot) dot.style.background = color;
      preview.style.borderColor = `${color}55`;
      preview.style.boxShadow = `0 4px 14px ${color}33`;
      textEl.textContent = displayText;
    } else {
      preview.style.display = 'none';
    }
  }
  refreshProductLivePreview();
}

// ===== IMAGE TILE ORDERING & PRIMARY SELECTION =====
function markTileAsPrimary(btnOrTile) {
  const container = document.getElementById('product-image-preview');
  if (!container) return;
  const targetTile = btnOrTile.classList.contains('image-preview-item')
    ? btnOrTile
    : btnOrTile.closest('.image-preview-item');
  if (!targetTile) return;

  container.querySelectorAll('.image-preview-item').forEach(tile => {
    const isTarget = tile === targetTile;
    tile.classList.toggle('primary', isTarget);
    const badgeEl = tile.querySelector('.primary-badge-btn');
    if (badgeEl) {
      if (isTarget) {
        badgeEl.outerHTML = `<span class="primary-badge-btn is-primary"><i class="fa-solid fa-star"></i> Primary</span>`;
      } else {
        badgeEl.outerHTML = `<button type="button" class="primary-badge-btn set-primary" onclick="markTileAsPrimary(this)" title="Set as Primary Cover Image"><i class="fa-regular fa-star"></i> Primary</button>`;
      }
    }
  });
  refreshProductLivePreview();
}

function moveImageTile(btn, dir) {
  const tile = btn.closest('.image-preview-item');
  const container = document.getElementById('product-image-preview');
  if (!tile || !container) return;

  if (dir < 0 && tile.previousElementSibling) {
    container.insertBefore(tile, tile.previousElementSibling);
  } else if (dir > 0 && tile.nextElementSibling) {
    container.insertBefore(tile.nextElementSibling, tile);
  }
  reindexAllImageBadges();
}

function reindexAllImageBadges() {
  const container = document.getElementById('product-image-preview');
  if (!container) return;
  const items = Array.from(container.querySelectorAll('.image-preview-item'));

  // Guarantee one tile is always marked Primary when >= 1 tile exists
  if (items.length > 0 && !items.some(item => item.classList.contains('primary'))) {
    markTileAsPrimary(items[0]);
  }

  items.forEach((item, i) => {
    let badge = item.querySelector('.image-order-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'image-order-badge';
      item.appendChild(badge);
    }
    badge.textContent = `#${i + 1}`;

    const leftBtn = item.querySelector('.move-left');
    const rightBtn = item.querySelector('.move-right');
    if (leftBtn) leftBtn.disabled = i === 0;
    if (rightBtn) rightBtn.disabled = i === items.length - 1;
  });

  updateVariantSyncHelper();
  refreshProductLivePreview();
}

function removeExistingImage(btn) {
  const item = btn.closest('.image-preview-item');
  if (item) item.remove();
  reindexAllImageBadges();
}

function removeNewProductImage(fileId, btn) {
  newProductFiles = newProductFiles.filter(item => item.id !== fileId);
  btn.closest('.image-preview-item')?.remove();
  reindexAllImageBadges();
}

async function saveProduct(e) {
  e.preventDefault();

  const id = document.getElementById('product-id').value;
  const submitBtn = document.getElementById('product-submit-btn');
  const topSubmitBtn = document.getElementById('product-submit-top-btn');
  const nameVal = document.getElementById('product-name')?.value.trim() || '';
  const catVal = document.getElementById('product-category')?.value || '';
  if (!nameVal || !catVal) {
    switchProductEditorTab('basics');
    showAdminToast('Please enter a Product Name and select a Category first', 'error');
    (nameVal ? document.getElementById('product-category') : document.getElementById('product-name'))?.focus();
    return;
  }

  const formData = new FormData();

  formData.append('name', nameVal);
  formData.append('category_id', catVal);
  const extraCatIds = Array.from(document.querySelectorAll('#product-extra-categories .extra-category-cb:checked'))
    .map(cb => Number(cb.value))
    .filter(n => Number.isInteger(n) && n > 0);
  formData.append('extra_category_ids', JSON.stringify(extraCatIds));
  formData.append('short_description', document.getElementById('product-short-desc').value.trim());
  formData.append('description', joinBilingualText(
    document.getElementById('product-description-en')?.value,
    document.getElementById('product-description-sv')?.value
  ));
  formData.append('weight', document.getElementById('product-weight').value.trim());
  formData.append('servings', document.getElementById('product-servings').value.trim());
  formData.append('sort_order', document.getElementById('product-order').value);
  formData.append('is_featured', document.getElementById('product-featured').checked ? '1' : '');
  formData.append('is_hero', document.getElementById('product-hero').checked ? '1' : '');
  formData.append('is_new', document.getElementById('product-new')?.checked ? '1' : '0');
  formData.append('badge_text', document.getElementById('product-badge-text')?.value.trim() || '');
  formData.append('badge_color', sanitizeHexColor(document.getElementById('product-badge-color')?.value, '#10b981'));
  formData.append('ingredients', joinBilingualText(
    document.getElementById('product-ingredients-en')?.value,
    document.getElementById('product-ingredients-sv')?.value
  ));
  formData.append('usage_instructions', joinBilingualText(
    document.getElementById('product-usage-en')?.value,
    document.getElementById('product-usage-sv')?.value
  ));

  // Serialize full Nutrition Facts label tables (plus derived flat specs)
  const nfPayload = collectNutritionFactsPayload();
  formData.append('nutrition_facts', nfPayload ? JSON.stringify(nfPayload) : '');
  const flatSpecs = [];
  if (nfPayload && Array.isArray(nfPayload.tables)) {
    nfPayload.tables.forEach(t => {
      (t.rows || []).forEach(r => {
        const label = r.nameSv ? `${r.name} / ${r.nameSv}` : r.name;
        const fullLabel = r.note ? `${label} (${r.note})` : (r.indent ? `– ${label}` : label);
        flatSpecs.push({ name: fullLabel, value: (r.values || []).join(' · ') });
      });
    });
  }
  formData.append('specs', JSON.stringify(flatSpecs));

  // Collect flavors in exact visual order
  const flavors = [];
  document.querySelectorAll('#flavors-rows .flavor-edit-row').forEach(row => {
    const nameInput = row.querySelector('.flavor-name-input');
    const hexInput = row.querySelector('.flavor-hex-input');
    const colorPicker = row.querySelector('.flavor-color-picker');
    const rawColor = (hexInput && hexInput.value.trim()) || (colorPicker && colorPicker.value) || '#ffffff';
    if (nameInput && nameInput.value.trim()) {
      flavors.push({
        name: nameInput.value.trim(),
        color: sanitizeHexColor(rawColor, '#ffffff')
      });
    }
  });
  formData.append('flavors', JSON.stringify(flavors));

  // Collect unified visual image order, new uploads, retained DB IDs, and primary index
  const fileMap = new Map(newProductFiles.map(item => [item.id, item.file]));
  const tiles = Array.from(document.querySelectorAll('#product-image-preview .image-preview-item'));
  const imageOrder = [];
  const orderedNewFiles = [];
  const keepIds = [];
  let primaryIndex = 0;

  tiles.forEach(tile => {
    const currentIndex = imageOrder.length;
    if (tile.dataset.id) {
      const dbId = parseInt(tile.dataset.id, 10);
      if (!isNaN(dbId)) {
        if (tile.classList.contains('primary')) primaryIndex = currentIndex;
        keepIds.push(dbId);
        imageOrder.push({ type: 'existing', id: dbId, scale: readTileScale(tile) });
      }
    } else if (tile.dataset.fileId) {
      const fileObj = fileMap.get(tile.dataset.fileId);
      if (fileObj) {
        if (tile.classList.contains('primary')) primaryIndex = currentIndex;
        const newIdx = orderedNewFiles.length;
        orderedNewFiles.push(fileObj);
        imageOrder.push({ type: 'new', index: newIdx, scale: readTileScale(tile) });
      }
    }
  });

  orderedNewFiles.forEach(file => formData.append('images', file));
  formData.append('image_scales', JSON.stringify(
    imageOrder.filter(item => item.type === 'new').map(item => item.scale)
  ));
  formData.append('primary_index', String(primaryIndex));

  if (id) {
    formData.append('keep_images', JSON.stringify(keepIds));
    formData.append('image_order', JSON.stringify(imageOrder));
  }

  const originalBtnText = submitBtn ? submitBtn.textContent : '';
  const originalTopText = topSubmitBtn ? topSubmitBtn.innerHTML : '';
  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = orderedNewFiles.length > 0 ? 'Uploading & Saving...' : 'Saving...';
    }
    if (topSubmitBtn) {
      topSubmitBtn.disabled = true;
      topSubmitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
    }

    const url = id ? `/api/admin/products/${id}` : '/api/admin/products';
    const method = id ? 'PUT' : 'POST';
    await fetchMutate(url, { method, body: formData });

    invalidateShowroomCache();
    markProductFormDirty(false);
    showAdminToast(id ? 'Product updated successfully!' : 'Product created successfully!', 'success');
    newProductFiles = [];
    hideProductForm(true);
    loadProductsPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalBtnText || (id ? 'Save changes' : 'Create product');
    }
    if (topSubmitBtn) {
      topSubmitBtn.disabled = false;
      topSubmitBtn.innerHTML = originalTopText;
    }
  }
}

async function deleteProduct(id) {
  const prod = products.find(p => Number(p.id) === Number(id));
  const name = prod ? prod.name : `#${id}`;
  const confirmed = await adminConfirm({
    title: 'Delete Product',
    message: `Delete "${name}" permanently? Its images and Nutrition Facts tables will also be removed.`,
    confirmText: 'Delete Product',
    danger: true
  });
  if (!confirmed) return;

  try {
    await fetchMutate(`/api/admin/products/${id}`, { method: 'DELETE' });
    invalidateShowroomCache();
    showAdminToast('Product deleted', 'success');
    loadProductsPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
  }
}

// ===== SETTINGS PAGE =====
async function loadSettingsPage(container) {
  try {
    const settings = (await fetchAPI('/api/settings')) || {};

    container.innerHTML = `
      <div class="admin-card" style="margin-bottom: 24px;">
        <div class="admin-card-header">
          <h3 class="admin-card-title">Site Settings</h3>
        </div>
        <div style="padding: 24px;">
          <form id="settings-form" class="admin-form" onsubmit="saveSettings(event)">
            <div class="form-row">
              <div class="form-group">
                <label for="setting-site_name">Site Name</label>
                <input type="text" id="setting-site_name" value="${escHTML(settings.site_name || '')}">
              </div>
              <div class="form-group">
                <label for="setting-site_tagline">Tagline</label>
                <input type="text" id="setting-site_tagline" value="${escHTML(settings.site_tagline || '')}">
              </div>
            </div>
            <div class="form-group">
              <label for="setting-site_description">Site Description</label>
              <textarea id="setting-site_description">${escHTML(settings.site_description || '')}</textarea>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label for="setting-contact_email">Contact Email</label>
                <input type="email" id="setting-contact_email" value="${escHTML(settings.contact_email || '')}" placeholder="info@island-nutrition.co">
                <small style="display:block;margin-top:4px;opacity:0.7;font-size:0.76rem;">Shown beneath Instagram under Connect in the website footer.</small>
              </div>
              <div class="form-group">
                <label for="setting-contact_phone">Contact Phone</label>
                <input type="text" id="setting-contact_phone" value="${escHTML(settings.contact_phone || '')}" placeholder="Leave blank to hide in showroom footer">
              </div>
            </div>
            <div class="form-row form-row-3">
              <div class="form-group">
                <label for="setting-instagram"><i class="fa-brands fa-instagram" style="margin-right:5px;"></i>Instagram Username</label>
                <input type="text" id="setting-instagram" value="${escHTML(formatInstagramHandleForAdmin(settings.instagram))}" placeholder="@island_nutrition">
                <small style="display:block;margin-top:4px;opacity:0.7;font-size:0.76rem;">Enter a handle like @island_nutrition or a full Instagram link.</small>
              </div>
              <div class="form-group">
                <label for="setting-facebook"><i class="fa-brands fa-facebook-f" style="margin-right:5px;"></i>Facebook Username / URL</label>
                <input type="text" id="setting-facebook" value="${escHTML(settings.facebook && settings.facebook !== '#' ? settings.facebook : '')}" placeholder="@island_nutrition or https://facebook.com/...">
                <small style="display:block;margin-top:4px;opacity:0.7;font-size:0.76rem;">Shown as a circular Facebook button under Connect in the footer.</small>
              </div>
              <div class="form-group">
                <label for="setting-twitter">X / Twitter URL</label>
                <input type="url" id="setting-twitter" value="${escHTML(settings.twitter && settings.twitter !== '#' ? settings.twitter : '')}" placeholder="https://x.com/...">
              </div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;padding-top:16px;border-top:1px solid var(--admin-border);flex-wrap:wrap;gap:12px;">
              <span class="form-shortcut-hint"><kbd>Ctrl</kbd> + <kbd>S</kbd> to save</span>
              <button type="submit" class="btn-admin btn-admin-primary" id="settings-submit-btn">Save Settings</button>
            </div>
          </form>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-header">
          <div>
            <h3 class="admin-card-title"><i class="fa-solid fa-shield-halved" style="margin-right:8px;"></i>Security, Private Link &amp; Optional 2FA</h3>
            <p class="section-help" style="margin:4px 0 0;">Manage your private admin URL, username, password, optional Google Authenticator 2FA, and login history.</p>
          </div>
          <button type="button" class="btn-admin btn-admin-primary" onclick="navigateTo('security')">
            Open Security Center <i class="fa-solid fa-arrow-right" style="margin-left:6px;"></i>
          </button>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = '<p>Failed to load settings</p>';
  }
}

// ===== SECURITY & ACCOUNT CENTER =====
const AUDIT_EVENT_LABELS = {
  login_success: 'Signed In',
  login_2fa_success: 'Signed In (2FA)',
  login_2fa_backup: 'Signed In (Backup Code)',
  login_failed: 'Failed Login Attempt',
  login_2fa_failed: 'Failed 2FA Code',
  login_locked: 'Account Temporarily Locked',
  logout: 'Signed Out',
  username_changed: 'Username Changed',
  password_changed: 'Password Changed',
  portal_path_changed: 'Portal Link Changed',
  '2fa_enabled': '2FA Enabled',
  '2fa_disabled': '2FA Disabled',
  csrf_origin_blocked: 'Blocked Cross-Origin Request',
  csrf_token_invalid: 'Invalid Security Token'
};

async function loadSecurityPage(container) {
  try {
    const sec = await fetchAPI('/api/admin/security');
    if (!sec) return;
    adminMeta.username = sec.username || adminMeta.username;
    adminMeta.totpEnabled = Boolean(sec.totpEnabled);
    adminMeta.adminBase = sec.adminBase || getAdminBase();
    adminMeta.adminPathLocked = Boolean(sec.adminPathLocked);

    const fullPortalUrl = `${window.location.origin}${sec.adminBase}/login`;
    const slugOnly = sec.adminBase.replace(/^\/+/, '');

    container.innerHTML = `
      <div class="security-status-grid">
        <div class="security-status-card">
          <div class="security-status-top">
            <span><i class="fa-solid fa-link" style="margin-right:6px;"></i>Private Login Link</span>
            <span class="security-pill is-ok"><i class="fa-solid fa-eye-slash"></i> Hidden</span>
          </div>
          <div class="security-status-val">${escHTML(sec.adminBase)}/login</div>
          <div style="font-size:0.78rem;color:var(--admin-text-muted);"><code>/admin</code> returns 404 Not Found.</div>
        </div>

        <div class="security-status-card">
          <div class="security-status-top">
            <span><i class="fa-solid fa-mobile-screen-button" style="margin-right:6px;"></i>Two-Factor Auth</span>
            <span class="security-pill ${sec.totpEnabled ? 'is-ok' : 'is-muted'}">
              ${sec.totpEnabled ? '<i class="fa-solid fa-check"></i> Enabled' : 'Optional (Off)'}
            </span>
          </div>
          <div class="security-status-val">${sec.totpEnabled ? 'Authenticator Active' : 'Password Only'}</div>
          <div style="font-size:0.78rem;color:var(--admin-text-muted);">
            ${sec.totpEnabled ? `${sec.backupCodesRemaining} recovery backup code${sec.backupCodesRemaining === 1 ? '' : 's'} left` : 'Turn on anytime below with 1 click.'}
          </div>
        </div>

        <div class="security-status-card">
          <div class="security-status-top">
            <span><i class="fa-solid fa-user-shield" style="margin-right:6px;"></i>Account &amp; Session</span>
            <span class="security-pill ${sec.isDefaultUsername ? 'is-warn' : 'is-ok'}">
              ${sec.isDefaultUsername ? 'Default Name' : 'Customized'}
            </span>
          </div>
          <div class="security-status-val">${escHTML(sec.username)}</div>
          <div style="font-size:0.78rem;color:var(--admin-text-muted);">CSRF shield &amp; 2h auto-lock active.</div>
        </div>
      </div>

      <!-- 1. Private Admin Portal Link -->
      <div class="admin-card" style="margin-bottom: 24px;">
        <div class="admin-card-header">
          <div>
            <h3 class="admin-card-title"><i class="fa-solid fa-key" style="margin-right:8px;"></i>Private Admin Portal Link</h3>
            <p class="section-help" style="margin:4px 0 0;">Bookmark this private link — standard URLs like <code>/admin</code> return 404 Not Found.</p>
          </div>
          <button type="button" class="btn-admin btn-admin-secondary" onclick="copyToClipboard('${escHTML(fullPortalUrl)}', 'Admin login link copied')">
            <i class="fa-regular fa-copy"></i> Copy Link
          </button>
        </div>
        <div style="padding: 24px;">
          <div class="portal-url-box">
            <span class="portal-url-code">${escHTML(fullPortalUrl)}</span>
            <button type="button" class="btn-admin btn-admin-secondary" onclick="copyToClipboard('${escHTML(fullPortalUrl)}', 'Portal URL copied')" style="padding:6px 12px;font-size:0.8rem;">
              <i class="fa-regular fa-copy"></i> Copy
            </button>
          </div>
          ${sec.adminPathLocked ? `
            <p style="font-size:0.86rem;color:var(--admin-text-muted);">
              <i class="fa-solid fa-lock" style="margin-right:6px;"></i>
              This URL is currently locked by the server's <code>ADMIN_PATH</code> environment variable.
            </p>
          ` : `
            <form id="portal-path-form" class="admin-form" onsubmit="updatePortalPath(event)">
              <div class="form-row">
                <div class="form-group">
                  <label for="new-portal-path">Custom Portal Slug</label>
                  <input type="text" id="new-portal-path" required value="${escHTML(slugOnly)}" placeholder="e.g. in-portal or island-hub-26" pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,46}[A-Za-z0-9]">
                  <small style="display:block;margin-top:4px;opacity:0.7;font-size:0.76rem;">4–48 characters (letters, numbers, hyphens). Avoid obvious words like "admin".</small>
                </div>
                <div class="form-group">
                  <label for="portal-path-password">Confirm Current Password</label>
                  <div class="password-input-wrap">
                    <input type="password" id="portal-path-password" required autocomplete="current-password" placeholder="Enter your password to confirm">
                    <button type="button" class="password-toggle-btn" onclick="togglePasswordField('portal-path-password', this)" aria-label="Show password"><i class="fa-regular fa-eye"></i></button>
                  </div>
                </div>
              </div>
              <div style="display:flex;justify-content:flex-end;">
                <button type="submit" class="btn-admin btn-admin-primary" id="portal-path-submit-btn">Update Private Link</button>
              </div>
            </form>
          `}
        </div>
      </div>

      <!-- 2. Optional Two-Factor Authentication (2FA) -->
      <div class="admin-card" style="margin-bottom: 24px;">
        <div class="admin-card-header">
          <div>
            <h3 class="admin-card-title">
              <i class="fa-solid fa-shield-halved" style="margin-right:8px;"></i>
              Two-Factor Authentication (Optional)
            </h3>
            <p class="section-help" style="margin:4px 0 0;">Protect logins with a 6-digit code from Google Authenticator, Authy, or Apple Passwords.</p>
          </div>
          <span class="security-pill ${sec.totpEnabled ? 'is-ok' : 'is-muted'}">
            ${sec.totpEnabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>
        <div style="padding: 24px;" id="totp-section-body">
          ${sec.totpEnabled ? `
            <p style="font-size:0.9rem;color:var(--admin-text-secondary);margin-bottom:16px;">
              Your account is protected by Two-Factor Authentication. You have <strong>${sec.backupCodesRemaining}</strong> one-time recovery backup code${sec.backupCodesRemaining === 1 ? '' : 's'} remaining.
            </p>
            <form id="disable-2fa-form" class="admin-form" onsubmit="disableAdmin2fa(event)">
              <div class="form-row" style="align-items:end;">
                <div class="form-group" style="margin-bottom:0;">
                  <label for="disable-2fa-password">Current Password (to turn off 2FA)</label>
                  <div class="password-input-wrap">
                    <input type="password" id="disable-2fa-password" required autocomplete="current-password" placeholder="Enter current password">
                    <button type="button" class="password-toggle-btn" onclick="togglePasswordField('disable-2fa-password', this)" aria-label="Show password"><i class="fa-regular fa-eye"></i></button>
                  </div>
                </div>
                <div style="display:flex;justify-content:flex-end;">
                  <button type="submit" class="btn-admin btn-admin-danger-solid" id="disable-2fa-btn">Disable 2FA</button>
                </div>
              </div>
            </form>
          ` : `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
              <p style="font-size:0.9rem;color:var(--admin-text-secondary);max-width:560px;margin:0;">
                2FA is completely optional — leave it off for quick password sign-in, or enable it anytime for maximum protection. We'll also give you 6 one-time recovery backup codes.
              </p>
              <button type="button" class="btn-admin btn-admin-primary" id="start-2fa-btn" onclick="start2faSetup()">
                <i class="fa-solid fa-qrcode"></i> Set Up 2FA
              </button>
            </div>
            <div id="totp-setup-container"></div>
          `}
        </div>
      </div>

      <!-- 3. Username & Password -->
      <div class="admin-card" style="margin-bottom: 24px;">
        <div class="admin-card-header">
          <h3 class="admin-card-title"><i class="fa-solid fa-user-lock" style="margin-right:8px;"></i>Account Username &amp; Password</h3>
        </div>
        <div style="padding: 24px;">
          <form id="username-form" class="admin-form" onsubmit="changeAdminUsername(event)" style="padding-bottom:24px;margin-bottom:24px;border-bottom:1px solid var(--admin-border);">
            <h4 style="font-size:0.95rem;margin-bottom:14px;">Change Username</h4>
            <div class="form-row">
              <div class="form-group">
                <label for="new-admin-username">Username</label>
                <input type="text" id="new-admin-username" required value="${escHTML(sec.username)}" placeholder="Choose a unique username" autocomplete="username">
              </div>
              <div class="form-group">
                <label for="username-current-password">Current Password</label>
                <div class="password-input-wrap">
                  <input type="password" id="username-current-password" required autocomplete="current-password" placeholder="Confirm with password">
                  <button type="button" class="password-toggle-btn" onclick="togglePasswordField('username-current-password', this)" aria-label="Show password"><i class="fa-regular fa-eye"></i></button>
                </div>
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;">
              <button type="submit" class="btn-admin btn-admin-secondary" id="username-submit-btn">Save Username</button>
            </div>
          </form>

          <form id="password-form" class="admin-form" onsubmit="changePassword(event)">
            <h4 style="font-size:0.95rem;margin-bottom:14px;">Change Password</h4>
            <div class="form-group">
              <label for="current-password">Current Password</label>
              <div class="password-input-wrap">
                <input type="password" id="current-password" required autocomplete="current-password">
                <button type="button" class="password-toggle-btn" onclick="togglePasswordField('current-password', this)" aria-label="Show password"><i class="fa-regular fa-eye"></i></button>
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label for="new-password">New Password (min 8 characters)</label>
                <div class="password-input-wrap">
                  <input type="password" id="new-password" required minlength="8" autocomplete="new-password" oninput="updatePasswordStrengthMeter(this.value)">
                  <button type="button" class="password-toggle-btn" onclick="togglePasswordField('new-password', this)" aria-label="Show password"><i class="fa-regular fa-eye"></i></button>
                </div>
                <div class="pw-strength-wrap">
                  <div class="pw-strength-track"><div class="pw-strength-fill" id="pw-strength-fill"></div></div>
                  <span class="pw-strength-label" id="pw-strength-label">Use 12+ characters with letters, numbers &amp; symbols.</span>
                </div>
              </div>
              <div class="form-group">
                <label for="confirm-password">Confirm New Password</label>
                <div class="password-input-wrap">
                  <input type="password" id="confirm-password" required minlength="8" autocomplete="new-password">
                  <button type="button" class="password-toggle-btn" onclick="togglePasswordField('confirm-password', this)" aria-label="Show password"><i class="fa-regular fa-eye"></i></button>
                </div>
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;padding-top:8px;">
              <button type="submit" class="btn-admin btn-admin-primary" id="password-submit-btn">Change Password</button>
            </div>
          </form>
        </div>
      </div>

      <!-- 4. Recent Security Activity -->
      <div class="admin-card">
        <div class="admin-card-header">
          <h3 class="admin-card-title"><i class="fa-solid fa-clock-rotate-left" style="margin-right:8px;"></i>Recent Security Activity</h3>
        </div>
        <div style="padding: 16px 24px; overflow-x: auto;">
          ${sec.auditLogs && sec.auditLogs.length ? `
            <table class="audit-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Account</th>
                  <th>IP Address</th>
                  <th>Details</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                ${sec.auditLogs.map(log => {
                  const pillCls = log.status === 'danger' ? 'is-danger' : (log.status === 'warn' ? 'is-warn' : 'is-ok');
                  const label = AUDIT_EVENT_LABELS[log.event_type] || log.event_type;
                  return `
                    <tr>
                      <td><span class="security-pill ${pillCls}">${escHTML(label)}</span></td>
                      <td><strong>${escHTML(log.username || '—')}</strong></td>
                      <td><code>${escHTML(log.ip || '—')}</code></td>
                      <td style="color:var(--admin-text-secondary);">${escHTML(log.detail || '—')}</td>
                      <td style="color:var(--admin-text-muted);white-space:nowrap;">${escHTML(formatDate(log.created_at))}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          ` : '<p style="color:var(--admin-text-muted);padding:12px 0;">No security events recorded yet.</p>'}
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = '<p>Failed to load security center</p>';
  }
}

function updatePasswordStrengthMeter(val) {
  const fill = document.getElementById('pw-strength-fill');
  const label = document.getElementById('pw-strength-label');
  if (!fill || !label) return;
  const s = String(val || '');
  if (!s) {
    fill.style.width = '0%';
    label.textContent = 'Use 12+ characters with letters, numbers & symbols.';
    return;
  }
  let score = 0;
  if (s.length >= 8) score++;
  if (s.length >= 12) score++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) score++;
  if (/\d/.test(s)) score++;
  if (/[^A-Za-z0-9]/.test(s)) score++;

  const levels = [
    { pct: '20%', color: '#ef4444', text: 'Weak — make it longer' },
    { pct: '40%', color: '#f59e0b', text: 'Fair — add numbers or symbols' },
    { pct: '65%', color: '#eab308', text: 'Good — 12+ characters recommended' },
    { pct: '85%', color: '#10b981', text: 'Strong password' },
    { pct: '100%', color: '#10b981', text: 'Very strong password' }
  ];
  const lvl = levels[Math.min(4, Math.max(0, score - 1))];
  fill.style.width = lvl.pct;
  fill.style.backgroundColor = lvl.color;
  label.textContent = lvl.text;
}

async function updatePortalPath(e) {
  e.preventDefault();
  const btn = document.getElementById('portal-path-submit-btn');
  const adminPath = (document.getElementById('new-portal-path')?.value || '').trim();
  const currentPassword = document.getElementById('portal-path-password')?.value || '';
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Updating...'; }
    const data = await fetchMutate('/api/admin/security/portal-path', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPath, currentPassword })
    });
    showAdminToast(`Portal link moved to ${data.adminBase}/login — redirecting...`, 'success');
    setTimeout(() => {
      window.location.href = `${data.adminBase}/#security`;
    }, 900);
  } catch (err) {
    showAdminToast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Update Private Link'; }
  }
}

async function changeAdminUsername(e) {
  e.preventDefault();
  const btn = document.getElementById('username-submit-btn');
  const newUsername = (document.getElementById('new-admin-username')?.value || '').trim();
  const currentPassword = document.getElementById('username-current-password')?.value || '';
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    const data = await fetchMutate('/api/admin/account', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newUsername, currentPassword })
    });
    adminMeta.username = data.username;
    const headerUser = document.getElementById('admin-username');
    if (headerUser) headerUser.textContent = data.username;
    showAdminToast(`Username updated to "${data.username}"`, 'success');
    loadSecurityPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Save Username'; }
  }
}

async function start2faSetup() {
  const btn = document.getElementById('start-2fa-btn');
  const wrap = document.getElementById('totp-setup-container');
  if (!wrap) return;
  try {
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating...'; }
    const data = await fetchMutate('/api/admin/2fa/setup', { method: 'POST' });
    wrap.innerHTML = `
      <div class="totp-setup-panel">
        <div class="totp-qr-frame">
          <img src="${escHTML(data.qrDataUrl)}" alt="2FA Authenticator QR Code">
        </div>
        <div>
          <strong style="display:block;font-size:0.95rem;margin-bottom:6px;">Step 1: Scan with your authenticator app</strong>
          <p style="font-size:0.84rem;color:var(--admin-text-secondary);margin-bottom:8px;">
            Open Google Authenticator, Authy, or Apple Passwords and scan the QR code — or copy the setup key manually:
          </p>
          <div class="totp-secret-row">
            <code class="totp-secret-code">${escHTML(data.formattedSecret)}</code>
            <button type="button" class="btn-admin btn-admin-secondary" style="padding:6px 12px;font-size:0.78rem;" onclick="copyToClipboard('${escHTML(data.secret)}', '2FA setup key copied')">
              <i class="fa-regular fa-copy"></i> Copy Key
            </button>
          </div>
          <form onsubmit="confirmEnable2fa(event)" class="admin-form">
            <strong style="display:block;font-size:0.95rem;margin-bottom:8px;">Step 2: Enter the 6-digit code to activate</strong>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <input type="text" id="totp-verify-code" class="totp-code-input" required placeholder="000 000" maxlength="10" style="max-width:210px;" autocomplete="one-time-code">
              <button type="submit" class="btn-admin btn-admin-primary" id="confirm-2fa-btn">Activate 2FA</button>
            </div>
          </form>
        </div>
      </div>
    `;
    setTimeout(() => document.getElementById('totp-verify-code')?.focus(), 50);
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-qrcode"></i> Regenerate QR'; }
  }
}

async function confirmEnable2fa(e) {
  e.preventDefault();
  const btn = document.getElementById('confirm-2fa-btn');
  const code = (document.getElementById('totp-verify-code')?.value || '').trim();
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Activating...'; }
    const data = await fetchMutate('/api/admin/2fa/enable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    adminMeta.totpEnabled = true;
    showAdminToast('2FA enabled! Save your recovery backup codes below.', 'success');
    const body = document.getElementById('totp-section-body');
    window.__latestBackupCodesText = (data.backupCodes || []).join('\n');
    if (body) {
      body.innerHTML = `
        <div class="backup-codes-box">
          <strong style="display:flex;align-items:center;gap:8px;font-size:0.95rem;color:#10b981;">
            <i class="fa-solid fa-circle-check"></i> Two-Factor Authentication is now active!
          </strong>
          <p style="font-size:0.84rem;color:var(--admin-text-secondary);margin-top:6px;">
            Save these 6 one-time recovery codes in a safe place. Each code can sign you in once if you lose access to your phone.
          </p>
          <div class="backup-codes-grid">
            ${(data.backupCodes || []).map(c => `<div class="backup-code-chip">${escHTML(c)}</div>`).join('')}
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button type="button" class="btn-admin btn-admin-primary" onclick="copyToClipboard(window.__latestBackupCodesText, 'Backup codes copied')">
              <i class="fa-regular fa-copy"></i> Copy All Backup Codes
            </button>
            <button type="button" class="btn-admin btn-admin-secondary" onclick="loadSecurityPage(document.getElementById('admin-content'))">
              Done
            </button>
          </div>
        </div>
      `;
    }
  } catch (err) {
    showAdminToast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Activate 2FA'; }
  }
}

async function disableAdmin2fa(e) {
  e.preventDefault();
  const ok = await adminConfirm({
    title: 'Disable Two-Factor Authentication?',
    message: 'Your account will return to standard password-only sign-in. You can re-enable 2FA anytime.',
    confirmText: 'Disable 2FA',
    danger: true
  });
  if (!ok) return;

  const btn = document.getElementById('disable-2fa-btn');
  const currentPassword = document.getElementById('disable-2fa-password')?.value || '';
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Disabling...'; }
    await fetchMutate('/api/admin/2fa/disable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword })
    });
    adminMeta.totpEnabled = false;
    showAdminToast('Two-Factor Authentication disabled', 'success');
    loadSecurityPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Disable 2FA'; }
  }
}

function formatInstagramHandleForAdmin(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let val = raw.trim();
  if (!val || val === '#') return '';
  const urlMatch = val.match(/^https?:\/\/(?:www\.)?instagram\.com\/([^/?#]+)/i);
  if (urlMatch && urlMatch[1]) val = urlMatch[1];
  val = val.replace(/^@+/, '').replace(/\/+$/, '').trim();
  return val ? `@${val}` : '';
}

async function saveSettings(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('settings-submit-btn');
  const settings = {};
  document.querySelectorAll('[id^="setting-"]').forEach(input => {
    const key = input.id.replace('setting-', '');
    settings[key] = input.value.trim();
  });
  if (settings.instagram) {
    settings.instagram = formatInstagramHandleForAdmin(settings.instagram);
    const igInput = document.getElementById('setting-instagram');
    if (igInput) igInput.value = settings.instagram;
  }

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';
    }
    await fetchMutate('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    });
    invalidateShowroomCache();
    showAdminToast('Settings saved!', 'success');
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save Settings';
    }
  }
}

async function changePassword(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('password-submit-btn');
  const current = document.getElementById('current-password').value;
  const newPass = document.getElementById('new-password').value;
  const confirmPass = document.getElementById('confirm-password').value;

  if (newPass.length < 8) {
    showAdminToast('New password must be at least 8 characters long', 'error');
    return;
  }
  if (newPass !== confirmPass) {
    showAdminToast('Passwords do not match', 'error');
    return;
  }

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Updating...';
    }
    await fetchMutate('/api/admin/change-password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: current, newPassword: newPass })
    });
    showAdminToast('Password changed!', 'success');
    document.getElementById('password-form')?.reset();
    updatePasswordStrengthMeter('');
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Change Password';
    }
  }
}

// ===== IMAGE UPLOAD HELPERS =====
function setupCategoryImageUpload(inputId, areaId, previewId) {
  const input = document.getElementById(inputId);
  const area = document.getElementById(areaId);
  const preview = document.getElementById(previewId);
  if (!input || !area || !preview) return;

  area.addEventListener('dragover', (e) => { e.preventDefault(); area.classList.add('dragover'); });
  area.addEventListener('dragleave', () => area.classList.remove('dragover'));
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    area.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      input.files = e.dataTransfer.files;
      renderCategorySelectedPreview(input.files[0], preview);
    }
  });

  input.addEventListener('change', () => {
    if (input.files && input.files[0]) {
      renderCategorySelectedPreview(input.files[0], preview);
    }
  });
}

function renderCategorySelectedPreview(file, preview) {
  if (!file || !file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    showAdminToast('Please upload a JPG, PNG, GIF, or WebP image', 'error');
    return;
  }
  removeCategoryImage = false;
  preview.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'image-preview-item';
  div.innerHTML = `
    <img src="" alt="Preview">
    <button type="button" class="image-preview-remove" onclick="clearCategoryImagePreview()" title="Remove Image"><i class="fa-solid fa-xmark"></i></button>
  `;
  preview.appendChild(div);
  const imgEl = div.querySelector('img');
  const reader = new FileReader();
  reader.onload = (e) => {
    if (imgEl) imgEl.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function setupMultiImageUpload(inputId, areaId, previewId) {
  const input = document.getElementById(inputId);
  const area = document.getElementById(areaId);
  const preview = document.getElementById(previewId);
  if (!input || !area || !preview) return;

  area.addEventListener('dragover', (e) => { e.preventDefault(); area.classList.add('dragover'); });
  area.addEventListener('dragleave', () => area.classList.remove('dragover'));
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    area.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleNewMultiFiles(e.dataTransfer.files, preview);
    }
  });

  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0) {
      handleNewMultiFiles(input.files, preview);
      input.value = '';
    }
  });
}

function handleNewMultiFiles(files, preview) {
  let rejectedSvg = false;
  Array.from(files).forEach(file => {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      if (file.type === 'image/svg+xml') rejectedSvg = true;
      return;
    }

    const fileId = Date.now() + '-' + Math.random().toString(36).substring(2, 9);
    newProductFiles.push({ id: fileId, file });

    const existingCount = preview.querySelectorAll('.image-preview-item').length;
    const isFirstTile = existingCount === 0;

    // Synchronously append placeholder tile so selection order is 100% deterministic
    const wrapper = document.createElement('div');
    wrapper.innerHTML = buildProductImageTileHTML({
      fileId,
      src: '',
      isPrimary: isFirstTile,
      index: existingCount
    }).trim();
    const tile = wrapper.firstElementChild;
    preview.appendChild(tile);

    const imgEl = tile.querySelector('img');
    const reader = new FileReader();
    reader.onload = (e) => {
      if (imgEl) imgEl.src = e.target.result;
      refreshProductLivePreview();
    };
    reader.readAsDataURL(file);
  });

  if (rejectedSvg) {
    showAdminToast('SVG files are not supported; please upload PNG, JPG, or WebP.', 'error');
  }
  reindexAllImageBadges();
}

// ===== INQUIRIES PAGE =====
async function loadInquiriesPage(container) {
  try {
    allInquiries = (await fetchAPI('/api/admin/inquiries')) || [];
    const unreadCount = allInquiries.filter(i => i.status === 'unread').length;
    updateInquiriesBadge(unreadCount);

    container.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-header">
          <div style="display:flex; align-items:center; gap:12px;">
            <h3 class="admin-card-title">Customer Inquiries</h3>
            <span class="admin-count-pill" id="inquiries-total-badge">${allInquiries.length}</span>
            <span class="inquiry-status-pill unread" id="inquiries-unread-badge" style="${unreadCount > 0 ? '' : 'display:none;'}">${unreadCount} Unread</span>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            ${unreadCount > 0 ? `
              <button type="button" class="btn-admin btn-admin-secondary" id="btn-mark-all-read" onclick="markAllInquiriesRead()">
                <i class="fa-solid fa-check-double"></i> Mark All Read
              </button>
            ` : ''}
            <button type="button" class="btn-admin btn-admin-secondary" onclick="loadInquiriesPage(document.getElementById('admin-content'))">
              <i class="fa-solid fa-rotate"></i> Refresh
            </button>
          </div>
        </div>

        <!-- Filter & Search Toolbar -->
        <div class="admin-filter-bar">
          <div class="admin-search-wrap">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="admin-inquiry-search" class="admin-search-input" placeholder="Search inquiries by name, email, phone, company or message..." oninput="filterInquiries()">
          </div>

          <div class="admin-filter-controls">
            <button type="button" class="btn-inquiry-tab ${currentInquiryFilter === 'all' ? 'active' : ''}" data-status="all" onclick="setInquiryTab('all')">
              All (${allInquiries.length})
            </button>
            <button type="button" class="btn-inquiry-tab ${currentInquiryFilter === 'unread' ? 'active' : ''}" data-status="unread" onclick="setInquiryTab('unread')">
              Unread (${unreadCount})
            </button>
            <button type="button" class="btn-inquiry-tab ${currentInquiryFilter === 'read' ? 'active' : ''}" data-status="read" onclick="setInquiryTab('read')">
              Read (${allInquiries.filter(i => i.status === 'read').length})
            </button>
            <button type="button" class="btn-inquiry-tab ${currentInquiryFilter === 'replied' ? 'active' : ''}" data-status="replied" onclick="setInquiryTab('replied')">
              Replied (${allInquiries.filter(i => i.status === 'replied').length})
            </button>
          </div>
        </div>

        <div style="padding: 24px;">
          <div id="inquiries-list-container" class="inquiries-grid"></div>
        </div>
      </div>
    `;

    filterInquiries();
  } catch (err) {
    container.innerHTML = '<p>Failed to load customer inquiries</p>';
  }
}

function refreshInquiryCountsUI() {
  const totalCount = allInquiries.length;
  const unreadCount = allInquiries.filter(i => i.status === 'unread').length;
  const readCount = allInquiries.filter(i => i.status === 'read').length;
  const repliedCount = allInquiries.filter(i => i.status === 'replied').length;

  updateInquiriesBadge(unreadCount);

  const totalBadge = document.getElementById('inquiries-total-badge');
  if (totalBadge) totalBadge.textContent = String(totalCount);

  const unreadBadge = document.getElementById('inquiries-unread-badge');
  if (unreadBadge) {
    unreadBadge.textContent = `${unreadCount} Unread`;
    unreadBadge.style.display = unreadCount > 0 ? '' : 'none';
  }

  const labelMap = {
    all: `All (${totalCount})`,
    unread: `Unread (${unreadCount})`,
    read: `Read (${readCount})`,
    replied: `Replied (${repliedCount})`
  };
  document.querySelectorAll('.btn-inquiry-tab').forEach(btn => {
    const key = btn.dataset.status;
    if (key && labelMap[key]) btn.textContent = labelMap[key];
  });
}

function setInquiryTab(status) {
  currentInquiryFilter = status;
  document.querySelectorAll('.btn-inquiry-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.status === status);
  });
  filterInquiries();
}

function filterInquiries() {
  const query = (document.getElementById('admin-inquiry-search')?.value || '').trim().toLowerCase();
  const listContainer = document.getElementById('inquiries-list-container');
  if (!listContainer) return;

  const filtered = allInquiries.filter(inq => {
    const matchesStatus = currentInquiryFilter === 'all' || inq.status === currentInquiryFilter;
    const searchTarget = `${inq.name || ''} ${inq.email || ''} ${inq.phone || ''} ${inq.company || ''} ${inq.message || ''}`.toLowerCase();
    const matchesSearch = !query || searchTarget.includes(query);
    return matchesStatus && matchesSearch;
  });

  listContainer.innerHTML = renderInquiriesList(filtered);
}

function renderInquiriesList(list) {
  if (!list || list.length === 0) {
    return `
      <div style="padding: 60px 20px; text-align: center; color: var(--admin-text-muted);">
        <p style="font-size: 2.2rem; margin-bottom: 12px;"><i class="fa-regular fa-envelope-open"></i></p>
        <p style="font-size: 1.05rem; font-weight:600; color:var(--admin-text); margin-bottom:6px;">No inquiries found</p>
        <p style="font-size: 0.85rem;">Customer messages submitted via the showroom contact form will be displayed here.</p>
      </div>
    `;
  }

  return list.map(inq => {
    const initial = String(inq.name || 'C').trim().charAt(0).toUpperCase() || 'C';
    const safeStatus = ['unread', 'read', 'replied'].includes(inq.status) ? inq.status : 'unread';
    const isUnread = safeStatus === 'unread';
    const isReplied = safeStatus === 'replied';
    const statusLabel = safeStatus.charAt(0).toUpperCase() + safeStatus.slice(1);
    const cleanPhone = String(inq.phone || '').replace(/[^0-9+]/g, '');
    const waDigits = cleanPhone.replace(/\+/g, '');

    const rawMsg = String(inq.message || '').trim();
    const topicMatch = rawMsg.match(/^\[([^\]]{2,60})\]\s*([\s\S]*)$/);
    const msgTopic = topicMatch ? topicMatch[1].trim() : '';
    const msgBody = topicMatch ? topicMatch[2].trim() : rawMsg;

    return `
      <div class="inquiry-card ${safeStatus}" id="inquiry-card-${Number(inq.id)}">
        <div class="inquiry-header">
          <div class="inquiry-sender">
            <div class="inquiry-avatar">${escHTML(initial)}</div>
            <div class="inquiry-sender-meta">
              <h4>
                <span>${escHTML(inq.name)}</span>
                ${inq.company ? `<span class="inquiry-company-tag"><i class="fa-solid fa-building"></i> ${escHTML(inq.company)}</span>` : ''}
              </h4>
              <span class="inquiry-time"><i class="fa-regular fa-clock"></i> ${formatDate(inq.created_at)}</span>
            </div>
          </div>

          <div class="inquiry-badges">
            <span class="inquiry-status-pill ${safeStatus}">
              <i class="fa-solid fa-circle" style="font-size:0.48rem;"></i>
              ${escHTML(statusLabel)}
            </span>
          </div>
        </div>

        <div class="inquiry-details-row">
          <a href="mailto:${encodeURIComponent(inq.email || '')}?subject=Re:%20Island%20Nutrition%20Inquiry" class="inquiry-contact-link" title="Send email">
            <i class="fa-regular fa-envelope inquiry-contact-icon--mail"></i> ${escHTML(inq.email)}
          </a>
          ${inq.email ? `
            <button type="button" class="inquiry-contact-link inquiry-copy-btn" onclick="copyToClipboard('${escHTML(inq.email)}', 'Email copied')" title="Copy email address">
              <i class="fa-regular fa-copy"></i> Copy
            </button>
          ` : ''}
          ${inq.phone ? `
            <a href="tel:${escHTML(cleanPhone)}" class="inquiry-contact-link" title="Call phone">
              <i class="fa-solid fa-phone inquiry-contact-icon--phone"></i> ${escHTML(inq.phone)}
            </a>
            ${waDigits ? `
              <a href="https://wa.me/${escHTML(waDigits)}" target="_blank" rel="noopener noreferrer" class="inquiry-contact-link inquiry-wa-link" title="Chat on WhatsApp">
                <i class="fa-brands fa-whatsapp"></i> WhatsApp
              </a>
            ` : ''}
          ` : ''}
        </div>

        <div class="inquiry-message-box">
          ${msgTopic ? `<div class="inquiry-topic-chip"><i class="fa-solid fa-tag"></i> ${escHTML(msgTopic)}</div>` : ''}
          <div class="inquiry-message-text">${escHTML(msgBody)}</div>
        </div>

        <div class="inquiry-actions">
          <div class="inquiry-actions-group">
            <a href="mailto:${encodeURIComponent(inq.email || '')}?subject=Re:%20Island%20Nutrition%20Inquiry" class="btn-admin btn-admin-primary" style="padding:6px 14px; font-size:0.82rem;" onclick="updateInquiryStatus(${Number(inq.id)}, 'replied')">
              <i class="fa-solid fa-reply" style="margin-right:6px;"></i> Reply via Email
            </a>

            ${isUnread ? `
              <button type="button" class="btn-admin btn-admin-secondary" style="padding:6px 12px; font-size:0.82rem;" onclick="updateInquiryStatus(${Number(inq.id)}, 'read')">
                <i class="fa-regular fa-circle-check" style="margin-right:5px;"></i> Mark as Read
              </button>
            ` : `
              <button type="button" class="btn-admin btn-admin-secondary" style="padding:6px 12px; font-size:0.82rem;" onclick="updateInquiryStatus(${Number(inq.id)}, 'unread')">
                <i class="fa-regular fa-envelope" style="margin-right:5px;"></i> Mark as Unread
              </button>
            `}

            ${!isReplied ? `
              <button type="button" class="btn-admin btn-admin-secondary" style="padding:6px 12px; font-size:0.82rem;" onclick="updateInquiryStatus(${Number(inq.id)}, 'replied')">
                <i class="fa-solid fa-check-double" style="margin-right:5px;"></i> Mark as Replied
              </button>
            ` : ''}
          </div>

          <div>
            <button type="button" class="btn-table btn-table-delete" style="padding:6px 10px;" onclick="deleteInquiry(${Number(inq.id)})" title="Delete Inquiry">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function updateInquiryStatus(id, newStatus) {
  try {
    await fetchMutate(`/api/admin/inquiries/${id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });

    const inq = allInquiries.find(i => Number(i.id) === Number(id));
    if (inq) inq.status = newStatus;

    refreshInquiryCountsUI();
    showAdminToast(`Inquiry marked as ${newStatus}`, 'success');
    filterInquiries();
  } catch (err) {
    showAdminToast(err.message, 'error');
  }
}

async function markAllInquiriesRead() {
  try {
    await fetchMutate('/api/admin/inquiries/mark-all-read', { method: 'PUT' });
    allInquiries.forEach(i => { if (i.status === 'unread') i.status = 'read'; });
    refreshInquiryCountsUI();
    const btn = document.getElementById('btn-mark-all-read');
    if (btn) btn.style.display = 'none';
    showAdminToast('All unread messages marked as read', 'success');
    filterInquiries();
  } catch (err) {
    showAdminToast(err.message, 'error');
  }
}

async function deleteInquiry(id) {
  const inq = allInquiries.find(i => Number(i.id) === Number(id));
  const senderName = inq ? inq.name : `#${id}`;
  const confirmed = await adminConfirm({
    title: 'Delete Message',
    message: `Delete the inquiry from "${senderName}" permanently?`,
    confirmText: 'Delete Message',
    danger: true
  });
  if (!confirmed) return;

  try {
    await fetchMutate(`/api/admin/inquiries/${id}`, { method: 'DELETE' });
    allInquiries = allInquiries.filter(i => Number(i.id) !== Number(id));

    refreshInquiryCountsUI();
    showAdminToast('Inquiry deleted', 'success');
    filterInquiries();
  } catch (err) {
    showAdminToast(err.message, 'error');
  }
}

// ===== UTILITY FUNCTIONS =====
async function fetchAPI(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    if (res.status === 401) {
      if (!isLoginPage()) {
        window.location.href = adminLoginUrl();
      }
      return null;
    }
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || 'Request failed');
  }
  return res.json();
}

async function fetchMutate(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (adminCsrfToken && !headers.has('X-CSRF-Token')) {
    headers.set('X-CSRF-Token', adminCsrfToken);
  }
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    if (!isLoginPage()) {
      window.location.href = adminLoginUrl();
    }
    throw new Error('Session expired. Please sign in again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Operation failed');
  }
  return data;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const isoStr = String(dateStr).includes('T') ? dateStr : String(dateStr).replace(' ', 'T') + 'Z';
  const date = new Date(isoStr);
  if (isNaN(date.getTime())) return String(dateStr);

  const now = new Date();
  const diff = now - date;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString();
}

function sanitizeHexColor(val, fallback = '#10b981') {
  if (!val || typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9A-Fa-f]{3}$/.test(trimmed)) {
    const r = trimmed[1], g = trimmed[2], b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function escHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showAdminToast(message, type = 'success') {
  let toast = document.querySelector('.admin-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'admin-toast';
    document.body.appendChild(toast);
  }

  if (adminToastTimer) {
    clearTimeout(adminToastTimer);
    adminToastTimer = null;
  }

  toast.textContent = message;
  toast.className = `admin-toast ${type}`;
  requestAnimationFrame(() => {
    toast.classList.add('show');
  });

  adminToastTimer = setTimeout(() => {
    toast.classList.remove('show');
    adminToastTimer = null;
  }, 3200);
}
