/* ============================================================
   ISLAND NUTRITION - ADMIN PANEL JAVASCRIPT
   ============================================================ */

// ===== STATE =====
const VALID_ADMIN_PAGES = ['dashboard', 'categories', 'products', 'inquiries', 'settings'];
let currentPage = 'dashboard';
let categories = [];
let products = [];
let newProductFiles = [];
let removeCategoryImage = false;
let allInquiries = [];
let currentInquiryFilter = 'all';
let adminToastTimer = null;

// ===== HELPER: Check if currently on the login page =====
function isLoginPage() {
  return Boolean(
    document.querySelector('.login-page') ||
    document.getElementById('login-username') ||
    window.location.pathname.endsWith('login.html') ||
    window.location.pathname.endsWith('/admin/login')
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
  try { localStorage.setItem('in_theme', next); } catch (e) {}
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
      const catModal = document.getElementById('category-modal');
      if (catModal && catModal.classList.contains('open')) {
        closeCategoryModal();
      }
    }
  });
}

// ===== AUTH =====
async function checkAuth() {
  try {
    const res = await fetch('/api/admin/check', { cache: 'no-store' });
    const data = await res.json();
    if (!data.authenticated) {
      window.location.href = '/admin/login.html';
      return;
    }
    const usernameEl = document.getElementById('admin-username');
    if (usernameEl) usernameEl.textContent = data.username;
    fetchInquiriesBadge();
    navigateTo(getPageFromHash(), false);
  } catch {
    window.location.href = '/admin/login.html';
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
      window.location.href = '/admin/index.html';
    }
  } catch {
    // Stay on login page
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const errorEl = document.getElementById('login-error');
  const submitBtn = e.target.querySelector('button[type="submit"]') || document.querySelector('.btn-login');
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
    window.location.href = '/admin/index.html';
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

async function logout() {
  try {
    await fetch('/api/admin/logout', { method: 'POST' });
  } catch (_) {}
  window.location.href = '/admin/login.html';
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
function navigateTo(page, updateHash = true) {
  if (!VALID_ADMIN_PAGES.includes(page)) page = 'dashboard';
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

    container.innerHTML = `
      <p class="page-lead">Pick what you want to do. Products and messages are the two things you will use most.</p>
      <div class="quick-grid">
        <button type="button" class="quick-card" onclick="navigateTo('products')">
          <span class="quick-card-icon"><i class="fa-solid fa-boxes-stacked"></i></span>
          <span class="quick-card-copy">
            <strong>Products</strong>
            <span>${Number(stats.products) || 0} in the catalog. Add one, or change where it shows on the homepage.</span>
          </span>
          <i class="fa-solid fa-chevron-right quick-card-go"></i>
        </button>
        <button type="button" class="quick-card" onclick="navigateTo('inquiries')">
          <span class="quick-card-icon"><i class="fa-solid fa-envelope"></i></span>
          <span class="quick-card-copy">
            <strong>Messages</strong>
            <span>${stats.unreadInquiries > 0 ? `${Number(stats.unreadInquiries)} new message${Number(stats.unreadInquiries) === 1 ? '' : 's'} waiting.` : 'No new messages.'}</span>
          </span>
          ${stats.unreadInquiries > 0 ? `<span class="inquiry-status-pill unread">${Number(stats.unreadInquiries)} new</span>` : '<i class="fa-solid fa-chevron-right quick-card-go"></i>'}
        </button>
        <button type="button" class="quick-card" onclick="navigateTo('categories')">
          <span class="quick-card-icon"><i class="fa-solid fa-folder-open"></i></span>
          <span class="quick-card-copy">
            <strong>Categories</strong>
            <span>${Number(stats.categories) || 0} groups, such as Whey Protein or Creatine.</span>
          </span>
          <i class="fa-solid fa-chevron-right quick-card-go"></i>
        </button>
      </div>

      <div class="dashboard-split-grid">
        <!-- Recent Products -->
        <div class="admin-card">
          <div class="admin-card-header">
            <h3 class="admin-card-title"><i class="fa-solid fa-boxes-stacked" style="margin-right:8px; font-size:0.95rem; color:#a1a1aa;"></i> Recent Products</h3>
            <button type="button" class="btn-admin btn-admin-primary" onclick="navigateTo('products')">View All</button>
          </div>
          ${stats.recentProducts && stats.recentProducts.length > 0 ? `
            <ul class="activity-list">
              ${stats.recentProducts.map(p => `
                <li class="activity-item">
                  <span class="activity-dot"></span>
                  <span class="activity-text"><strong>${escHTML(p.name)}</strong> added to ${escHTML(p.category_name || 'Showroom')}</span>
                  <span class="activity-time">${formatDate(p.created_at)}</span>
                </li>
              `).join('')}
            </ul>
          ` : `
            <div style="padding: 40px; text-align: center; color: var(--admin-text-muted);">
              <p>No products yet. Start by adding categories and products!</p>
            </div>
          `}
        </div>

        <!-- Recent Inquiries -->
        <div class="admin-card">
          <div class="admin-card-header">
            <div style="display:flex; align-items:center; gap:8px;">
              <h3 class="admin-card-title"><i class="fa-solid fa-inbox" style="margin-right:8px; font-size:0.95rem; color:#10b981;"></i> Latest messages</h3>
              ${stats.unreadInquiries > 0 ? `<span class="inquiry-status-pill unread" style="font-size:0.7rem; padding:2px 8px;">${Number(stats.unreadInquiries)} Unread</span>` : ''}
            </div>
            <button type="button" class="btn-admin btn-admin-primary" onclick="navigateTo('inquiries')">Open messages</button>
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
                    <td><span class="admin-count-pill">${Number(cat.product_count) || 0}</span></td>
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
  if (!confirm(`Are you sure you want to delete "${name}"? This will also delete all products in this category.`)) return;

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
      <div class="admin-card" style="margin-bottom: 24px;">
        <div class="admin-card-header">
          <div style="display:flex; align-items:center; gap:12px;">
            <div>
              <h3 class="admin-card-title">Products <span class="admin-count-pill" id="admin-product-count-badge">${products.length}</span></h3>
              <p class="card-lead">Search for a product, then press Edit. Featured and Hero decide where it appears on the homepage.</p>
            </div>
          </div>
          <button type="button" class="btn-admin btn-admin-primary" onclick="showProductForm()"><i class="fa-solid fa-plus" style="margin-right:6px;"></i> Add product</button>
        </div>

        <!-- Filter & Search Toolbar -->
        <div class="admin-filter-bar">
          <div class="admin-search-wrap">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="admin-product-search" class="admin-search-input" placeholder="Search by name or flavor" oninput="filterAdminProducts()">
          </div>

          <div class="admin-filter-controls">
            <select id="admin-category-filter" class="admin-filter-select" onchange="filterAdminProducts()">
              <option value="">All Categories (${categories.length})</option>
              ${categories.map(c => `
                <option value="${Number(c.id)}">${escHTML(c.name)}</option>
              `).join('')}
            </select>

            <select id="admin-status-filter" class="admin-filter-select" onchange="filterAdminProducts()">
              <option value="">Everywhere</option>
              <option value="featured">Featured section</option>
              <option value="hero">Homepage hero</option>
              <option value="badge">Has a corner badge</option>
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
                  <th>On the homepage</th>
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
  } catch (err) {
    container.innerHTML = '<p>Failed to load products</p>';
  }
}

function renderProductRows(list) {
  return list.map(p => {
    const safeBadgeColor = sanitizeHexColor(p.badge_color, '#10b981');
    const searchBlob = `${p.name || ''} ${p.category_name || ''} ${p.flavor_names || ''} ${p.weight || ''} ${p.servings || ''}`.toLowerCase();

    return `
      <tr class="admin-product-row" data-id="${Number(p.id)}" data-category-id="${p.category_id || ''}" data-featured="${p.is_featured ? '1' : '0'}" data-hero="${p.is_hero ? '1' : '0'}" data-badge="${p.is_new || p.badge_text ? '1' : '0'}" data-flavor-count="${Number(p.flavor_count) || 0}" data-search="${escHTML(searchBlob)}">
        <td>
          ${p.primary_image
            ? `<img class="table-image" src="${escHTML(p.primary_image)}" alt="${escHTML(p.name)}" loading="lazy">`
            : '<div class="table-image" style="display:flex;align-items:center;justify-content:center;font-size:1.2rem;color:var(--admin-text-muted);"><i class="fa-solid fa-box"></i></div>'
          }
        </td>
        <td>
          <div class="product-cell-name">${escHTML(p.name)}</div>
          <div class="product-cell-meta">
            ${p.flavor_names ? escHTML(p.flavor_names) : 'No flavor'}
            ${p.weight ? ` · ${escHTML(p.weight)}` : ''}
            ${p.servings ? ` · ${escHTML(String(p.servings).toLowerCase().includes('serving') ? p.servings : p.servings + ' servings')}` : ''}
          </div>
        </td>
        <td>
          <span class="admin-category-tag">${escHTML(p.category_name || 'None')}</span>
        </td>
        <td>
          <div class="place-pills">
            ${p.is_hero ? '<span class="place-pill place-hero">Hero slider</span>' : ''}
            ${p.is_featured ? '<span class="place-pill place-featured">Featured</span>' : ''}
            ${p.is_new || p.badge_text ? `<span class="place-pill" style="border-color:${safeBadgeColor}55;">${escHTML(p.badge_text || 'NEW')}</span>` : ''}
            ${!p.is_new && !p.badge_text && !p.is_featured && !p.is_hero ? '<span class="place-pill place-none">Catalog only</span>' : ''}
          </div>
        </td>
        <td style="text-align:right;">
          <div class="table-actions" style="justify-content:flex-end;">
            <a href="/product.html?id=${Number(p.id)}" target="_blank" rel="noopener noreferrer" class="btn-table btn-table-view" title="Open this product on the website">
              <i class="fa-solid fa-arrow-up-right-from-square"></i>
            </a>
            <button type="button" class="btn-table btn-table-edit" onclick="showProductForm(${Number(p.id)})">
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

function filterAdminProducts() {
  const query = (document.getElementById('admin-product-search')?.value || '').trim().toLowerCase();
  const categoryId = document.getElementById('admin-category-filter')?.value || '';
  const status = document.getElementById('admin-status-filter')?.value || '';

  const rows = document.querySelectorAll('#admin-products-tbody .admin-product-row');
  let visibleCount = 0;

  rows.forEach(row => {
    const rowSearch = row.dataset.search || '';
    const rowCat = row.dataset.categoryId || '';
    const isFeatured = row.dataset.featured === '1';
    const isHero = row.dataset.hero === '1';
    const isBadged = row.dataset.badge === '1';

    const matchesQuery = !query || rowSearch.includes(query);
    const matchesCat = !categoryId || rowCat === categoryId;
    let matchesStatus = true;
    if (status === 'featured') matchesStatus = isFeatured;
    else if (status === 'hero') matchesStatus = isHero;
    else if (status === 'badge') matchesStatus = isBadged;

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
  if (searchInput) searchInput.value = '';
  if (catFilter) catFilter.value = '';
  if (statusFilter) statusFilter.value = '';
  filterAdminProducts();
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

async function showProductForm(id = null) {
  const container = document.getElementById('product-form-container');
  if (!container) return;

  newProductFiles = [];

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

  const initialBadgeColor = sanitizeHexColor(product?.badge_color, '#10b981');
  const initialBadgeText = (product && product.badge_text) ? product.badge_text : 'NEW';

  container.innerHTML = `
    <div class="admin-card">
      <div class="admin-card-header">
        <div style="display:flex; align-items:center; gap:10px;">
          <h3 class="admin-card-title">${product ? 'Edit product' : 'New product'}</h3>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          ${product ? `<a href="/product.html?id=${Number(product.id)}" target="_blank" rel="noopener noreferrer" class="btn-admin btn-admin-secondary"><i class="fa-solid fa-arrow-up-right-from-square"></i> View on site</a>` : ''}
          <button type="button" class="btn-admin btn-admin-secondary" onclick="hideProductForm()">Close</button>
        </div>
      </div>
      <div class="product-editor-layout">
        <div class="product-editor-main">
        <form id="product-form" class="admin-form" onsubmit="saveProduct(event)">
          <input type="hidden" id="product-id" value="${product ? Number(product.id) : ''}">

          <section class="form-section">
            <h4>1. Name and category</h4>
            <p class="section-help">This is what visitors see on the product card.</p>
          <div class="form-row">
            <div class="form-group">
              <label for="product-name">Product name</label>
              <input type="text" id="product-name" required value="${product ? escHTML(product.name) : ''}" placeholder="e.g. Whey X3 Chocolate Muffin">
            </div>
            <div class="form-group">
              <label for="product-category">Category</label>
              <select id="product-category" required>
                <option value="">Select Category</option>
                ${categories.map(c => `
                  <option value="${Number(c.id)}" ${product && Number(product.category_id) === Number(c.id) ? 'selected' : ''}>${escHTML(c.name)}</option>
                `).join('')}
              </select>
            </div>
          </div>

          <div class="form-group">
            <label for="product-short-desc">Short line under the name</label>
            <input type="text" id="product-short-desc" value="${product ? escHTML(product.short_description || '') : ''}" placeholder="Shown under the product name">
          </div>
          </section>

          <section class="form-section">
            <h4>2. Where it shows on the homepage</h4>
            <p class="section-help">Leave both off and the product still appears in its category and in the full catalog.</p>
            <div class="choice-grid">
              <label class="choice-card">
                <input type="checkbox" id="product-hero" ${product && (product.is_hero === 1 || product.is_hero === true || product.is_hero === '1') ? 'checked' : ''}>
                <span>
                  <strong>Large homepage slider</strong>
                  <small>The big product at the top of the homepage.</small>
                </span>
              </label>
              <label class="choice-card">
                <input type="checkbox" id="product-featured" ${product && product.is_featured ? 'checked' : ''}>
                <span>
                  <strong>Featured products row</strong>
                  <small>The product carousel under the slider.</small>
                </span>
              </label>
            </div>
          </section>

          <details class="more-details" ${product && (product.description || product.weight || product.servings || product.badge_text || product.is_new) ? 'open' : ''}>
            <summary>Size, description, and corner badge</summary>
            <div class="form-group">
              <label for="product-description">Full description</label>
              <textarea id="product-description" placeholder="The longer text on the product page">${product ? escHTML(product.description || '') : ''}</textarea>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label for="product-weight">Size</label>
                <input type="text" id="product-weight" value="${product ? escHTML(product.weight || '') : ''}" placeholder="2000g or 60 capsules">
              </div>
              <div class="form-group">
                <label for="product-servings">Servings</label>
                <input type="text" id="product-servings" value="${product ? escHTML(product.servings || '') : ''}" placeholder="67">
              </div>
            </div>
            <div class="form-group">
              <label for="product-order">Order in lists</label>
              <input type="number" id="product-order" value="${product ? (Number(product.sort_order) || 0) : 0}" min="0">
              <div class="form-hint">Lower numbers appear first. This also sets the order of the homepage slider.</div>
            </div>
          <div class="form-group">
            <label>Corner badge</label>
            <div class="form-hint" style="margin-bottom:10px;">Optional label on the top-right of the product card. Flavors stay on the top-left.</div>
            <div class="admin-badge-box">
              <div class="form-row">
                <div class="form-group" style="margin-bottom:0;">
                  <div class="form-check" style="margin-top:6px;">
                    <input type="checkbox" id="product-new" ${product && (product.is_new === 1 || product.is_new === true || product.is_new === '1') ? 'checked' : ''} onchange="updateLiveBadgePreview()">
                    <label for="product-new" style="font-weight:600;">Show a badge</label>
                  </div>
                  <div class="form-hint">Turn this on to put a small label on the card.</div>
                </div>

                <div class="form-group" style="margin-bottom:0;">
                  <label for="product-badge-text">Badge text</label>
                  <input type="text" id="product-badge-text" value="${product ? escHTML(product.badge_text || '') : ''}" placeholder="NEW, LIMITED, HOT" oninput="updateLiveBadgePreview()">
                  <div class="form-hint">Leave blank to use NEW.</div>
                </div>
              </div>

              <div style="margin-top:14px;">
                <label style="font-size:0.8rem; font-weight:600; color:var(--admin-text-secondary); margin-bottom:6px; display:block;">Badge color</label>
                <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
                  <div class="flavor-color-picker-wrap">
                    <input type="color" id="product-badge-color" value="${initialBadgeColor}" oninput="syncBadgeColor(this.value)">
                    <input type="text" id="product-badge-color-hex" class="flavor-hex-input" maxlength="7" value="${initialBadgeColor.toUpperCase()}" oninput="syncBadgeColor(this.value)">
                  </div>

                  <div class="admin-color-presets">
                    <span class="admin-preset-chip" onclick="setBadgePreset('#10b981', 'NEW')">
                      <span class="preset-dot" style="background:#10b981;"></span> Emerald NEW
                    </span>
                    <span class="admin-preset-chip" onclick="setBadgePreset('#f59e0b', 'HOT')">
                      <span class="preset-dot" style="background:#f59e0b;"></span> Amber HOT
                    </span>
                    <span class="admin-preset-chip" onclick="setBadgePreset('#ef4444', 'SALE')">
                      <span class="preset-dot" style="background:#ef4444;"></span> Crimson SALE
                    </span>
                    <span class="admin-preset-chip" onclick="setBadgePreset('#06b6d4', 'FRESH')">
                      <span class="preset-dot" style="background:#06b6d4;"></span> Cyan FRESH
                    </span>
                    <span class="admin-preset-chip" onclick="setBadgePreset('#8b5cf6', 'LIMITED')">
                      <span class="preset-dot" style="background:#8b5cf6;"></span> Purple LIMITED
                    </span>
                    <span class="admin-preset-chip" onclick="setBadgePreset('#ffffff', 'STEALTH')">
                      <span class="preset-dot" style="background:#ffffff;"></span> Titanium WHITE
                    </span>
                  </div>
                </div>
              </div>

              <!-- Live Card Corner Simulation -->
              <div class="admin-badge-preview-wrap">
                <div>
                  <div class="admin-badge-preview-label">Preview</div>
                  <div style="font-size:0.75rem; color:var(--admin-text-muted); margin-top:2px;">Flavor stays on the left. This badge stays on the right.</div>
                </div>
                <div style="display:flex; align-items:center; gap:16px; flex-wrap:wrap;">
                  <span class="product-flavor-badge" style="position:static; pointer-events:none;">
                    <span class="flavor-dot" style="background:#10b981;"></span>
                    <span>Flavor Badge</span>
                  </span>

                  <span id="admin-live-badge-preview" class="product-custom-badge" style="position:static; pointer-events:none; border-color:${initialBadgeColor}55; box-shadow:0 4px 14px ${initialBadgeColor}33;">
                    <span id="admin-live-badge-dot" class="badge-dot" style="background:${initialBadgeColor};"></span>
                    <span id="admin-live-badge-text">${escHTML(initialBadgeText)}</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
          </details>

          <section class="form-section">
            <h4>3. Photo</h4>
            <p class="section-help">The starred photo is the one on catalog cards. Each photo has its own size. 100% is the normal catalog size.</p>
          <div class="form-group">
            <div class="image-upload-area" id="product-image-upload">
              <div class="image-upload-icon"><i class="fa-solid fa-cloud-arrow-up"></i></div>
              <div class="image-upload-text">Click or drop a photo here</div>
              <div class="image-upload-hint">JPG, PNG, or WebP</div>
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
            <h4>4. Flavor</h4>
            <p class="section-help">One flavor is enough for most products. The color is the dot on the product card.</p>
            <div class="dynamic-rows" id="flavors-rows"></div>
            <button type="button" class="btn-add-row" onclick="addFlavorRow()"><i class="fa-solid fa-plus" style="margin-right:4px;"></i> Add flavor</button>
            <div id="variant-sync-helper" class="variant-sync-banner"></div>
          </section>

          <section class="form-section nf-builder-section">
            <div class="nf-builder-header">
              <div>
                <h4>5. Nutrition Facts &amp; Label Tables</h4>
                <p class="section-help">Create and customize Nutrition Facts &amp; Active Ingredients tables just like the printed packaging labels — with full control over columns, rows, border styles, quick-guide icons, and footnotes.</p>
              </div>
              <span class="nf-builder-pill"><i class="fa-solid fa-table-cells"></i> Full Table Privileges</span>
            </div>

            <!-- Label Meta & Packaging Info -->
            <div class="nf-meta-box">
              <div class="nf-subhead">Label Header &amp; Packaging Details</div>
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
                  <label for="nf-ean">EAN-13 Barcode</label>
                  <input type="text" id="nf-ean" placeholder="e.g. 9504000533007" oninput="nfUpdateMeta('ean', this.value)">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label for="nf-allergens">Allergens</label>
                  <input type="text" id="nf-allergens" placeholder="e.g. Contains MILK and SOY" oninput="nfUpdateMeta('allergens', this.value)">
                </div>
                <div class="form-group">
                  <label for="nf-caffeine">Caffeine / Special Advisory</label>
                  <input type="text" id="nf-caffeine" placeholder="e.g. Contains caffeine. Not recommended for children..." oninput="nfUpdateMeta('caffeineNote', this.value)">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label for="nf-storage-en">Storage &amp; Best Before (EN)</label>
                  <input type="text" id="nf-storage-en" placeholder="Store in a cool, dry place..." oninput="nfUpdateMeta('storageEn', this.value)">
                </div>
                <div class="form-group">
                  <label for="nf-storage-sv">Storage &amp; Best Before (SV)</label>
                  <input type="text" id="nf-storage-sv" placeholder="Förvaras torrt och svalt..." oninput="nfUpdateMeta('storageSv', this.value)">
                </div>
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label for="nf-manufacturer">Manufacturer / Origin Line</label>
                <input type="text" id="nf-manufacturer" placeholder="Manufactured in Sweden by 13:E PROTEIN IMPORT · Speditionsvägen 45, 142 50 Skogås, Stockholm" oninput="nfUpdateMeta('manufacturer', this.value)">
              </div>
            </div>

            <!-- Quick-Guide Icons Builder -->
            <div class="nf-meta-box">
              <div class="nf-subhead-row">
                <span class="nf-subhead">Quick-Guide Usage Icons (Shown in "How to Use" Tab)</span>
                <div class="nf-preset-bar">
                  <button type="button" class="nf-preset-btn" onclick="nfApplyQuickGuidePreset('powder')"><i class="fa-solid fa-spoon"></i> Powder 3-Step</button>
                  <button type="button" class="nf-preset-btn" onclick="nfApplyQuickGuidePreset('capsule')"><i class="fa-solid fa-capsules"></i> Capsule 2-Step</button>
                  <button type="button" class="nf-preset-btn nf-preset-btn--accent" onclick="nfAddQuickGuideStep()"><i class="fa-solid fa-plus"></i> Add Step</button>
                </div>
              </div>
              <div id="nf-quickguide-list" class="nf-quickguide-list"></div>
            </div>

            <!-- Tables Creator Toolbar -->
            <div class="nf-tables-toolbar">
              <div class="nf-subhead">Label Tables</div>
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

            <!-- Dynamic Editable Tables -->
            <div id="nf-tables-container" class="nf-tables-container"></div>

            <!-- Footnotes -->
            <div class="form-group" style="margin-top:16px;">
              <div class="nf-subhead-row" style="margin-bottom:6px;">
                <label for="nf-footnotes" style="margin-bottom:0;">Footnotes &amp; EFSA Health Claims (one per line)</label>
                <button type="button" class="nf-preset-btn" onclick="nfInsertStandardNrvNote()">
                  <i class="fa-solid fa-asterisk"></i> Insert DRI/NRV Note
                </button>
              </div>
              <textarea id="nf-footnotes" rows="3" placeholder="DRI/NRV = dagligt referensintag / nutrient reference value. — = ej fastställt / not established." oninput="nfUpdateFootnotes(this.value)"></textarea>
            </div>

            <!-- Live Nutrition Facts Label Preview -->
            <div class="nf-preview-shell">
              <div class="nf-preview-bar">
                <span><i class="fa-solid fa-eye"></i> Live Storefront Label Preview</span>
                <span class="nf-preview-hint">Updates instantaneously as you build tables</span>
              </div>
              <div id="nf-live-preview-box" class="nf-live-preview-box"></div>
            </div>
          </section>

          <section class="form-section">
            <h4>6. Ingredients &amp; How to Use</h4>
            <p class="section-help">Bilingual text is supported — separate English and Swedish with a line containing only <code>Svenska</code>.</p>
            <div class="form-group">
              <label for="product-ingredients">Ingredients</label>
              <textarea id="product-ingredients" placeholder="Ingredient list (English, then optional Svenska section)">${product ? escHTML(product.ingredients || '') : ''}</textarea>
            </div>
            <div class="form-group">
              <label for="product-usage">How to use</label>
              <textarea id="product-usage" placeholder="Recommended use and dosage instructions">${product ? escHTML(product.usage_instructions || '') : ''}</textarea>
            </div>
          </section>

          <div class="form-actions">
            <button type="button" class="btn-admin btn-admin-secondary" onclick="hideProductForm()">Cancel</button>
            <button type="submit" class="btn-admin btn-admin-primary" id="product-submit-btn">${product ? 'Save changes' : 'Create product'}</button>
          </div>
        </form>
        </div>
        <aside class="product-live-preview" aria-label="Catalog card preview">
          <p class="live-preview-kicker">Catalog card</p>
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
          <p class="section-help">This is the products-page card. Drag Size on a photo to change how big it looks.</p>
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
  updateLiveBadgePreview();
  const productForm = document.getElementById('product-form');
  if (productForm) {
    productForm.addEventListener('input', refreshProductLivePreview);
    productForm.addEventListener('change', refreshProductLivePreview);
  }
  refreshProductLivePreview();

  requestAnimationFrame(() => {
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('product-name')?.focus({ preventScroll: true });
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

function hideProductForm() {
  const container = document.getElementById('product-form-container');
  if (container) {
    container.style.display = 'none';
    container.innerHTML = '';
  }
  newProductFiles = [];
  const card = document.querySelector('.admin-card');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ===== NUTRITION FACTS TABLE BUILDER (Full Admin Privileges) =====
const DEFAULT_MANUFACTURER_LINE = 'Manufactured in Sweden by 13:E PROTEIN IMPORT · Speditionsvägen 45, 142 50 Skogås, Stockholm';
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

function nfDeleteTable(tIdx) {
  if (!confirm(`Remove Table #${tIdx + 1}?`)) return;
  nfBuilderState.tables.splice(tIdx, 1);
  renderNutritionTablesBuilder();
  renderAdminNutritionPreview();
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
  const box = document.getElementById('nf-live-preview-box');
  if (!box) return;
  const nf = collectNutritionFactsPayload();
  if (!nf) {
    box.innerHTML = `<div class="nf-empty-hint" style="padding:18px; text-align:center;">Add a table with at least one named row above to preview the live storefront Nutrition Facts label.</div>`;
    return;
  }

  const iconMap = Object.fromEntries(NF_QUICK_ICONS.map(i => [i.key, i.fa]));
  const guideHtml = nf.quickGuide && nf.quickGuide.length ? `
    <div class="usage-quick-guide" style="margin-bottom:14px;">
      ${nf.quickGuide.map(step => `
        <div class="usage-guide-card">
          <div class="usage-guide-icon"><i class="${iconMap[step.icon] || 'fa-regular fa-clock'}"></i></div>
          ${step.label ? `<div class="usage-guide-label">${escHTML(step.label)}</div>` : ''}
          ${step.detail ? `<div class="usage-guide-detail">${escHTML(step.detail)}</div>` : ''}
        </div>
      `).join('')}
    </div>
  ` : '';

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
  const hasOrigin = Boolean(nf.manufacturer || nf.ean);

  box.innerHTML = `
    ${guideHtml}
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
      ${hasOrigin ? `
        <div class="nf-origin-bar">
          <div class="nf-quality-badges">
            <span class="nf-quality-pill"><i class="fa-solid fa-shield-halved"></i> Made in Sweden</span>
            <span class="nf-quality-pill"><i class="fa-solid fa-check-double"></i> GMP &amp; HACCP</span>
            <span class="nf-quality-pill"><i class="fa-solid fa-award"></i> Halal Suitable</span>
          </div>
          <div class="nf-origin-meta">
            ${nf.manufacturer ? `<span>${escHTML(nf.manufacturer)}</span>` : '<span></span>'}
            ${nf.ean ? `<span class="nf-ean-code">EAN ${escHTML(nf.ean)}</span>` : ''}
          </div>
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
  const formData = new FormData();

  formData.append('name', document.getElementById('product-name').value.trim());
  formData.append('category_id', document.getElementById('product-category').value);
  formData.append('short_description', document.getElementById('product-short-desc').value.trim());
  formData.append('description', document.getElementById('product-description').value.trim());
  formData.append('weight', document.getElementById('product-weight').value.trim());
  formData.append('servings', document.getElementById('product-servings').value.trim());
  formData.append('sort_order', document.getElementById('product-order').value);
  formData.append('is_featured', document.getElementById('product-featured').checked ? '1' : '');
  formData.append('is_hero', document.getElementById('product-hero').checked ? '1' : '');
  formData.append('is_new', document.getElementById('product-new')?.checked ? '1' : '0');
  formData.append('badge_text', document.getElementById('product-badge-text')?.value.trim() || '');
  formData.append('badge_color', sanitizeHexColor(document.getElementById('product-badge-color')?.value, '#10b981'));
  formData.append('ingredients', document.getElementById('product-ingredients').value.trim());
  formData.append('usage_instructions', document.getElementById('product-usage').value.trim());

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
  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = orderedNewFiles.length > 0 ? 'Processing Images & Saving...' : 'Saving...';
    }

    const url = id ? `/api/admin/products/${id}` : '/api/admin/products';
    const method = id ? 'PUT' : 'POST';
    await fetchMutate(url, { method, body: formData });

    invalidateShowroomCache();
    showAdminToast(id ? 'Product updated successfully!' : 'Product created successfully!', 'success');
    newProductFiles = [];
    hideProductForm();
    loadProductsPage(document.getElementById('admin-content'));
  } catch (err) {
    showAdminToast(err.message, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalBtnText || (id ? 'Update Product' : 'Create Product');
    }
  }
}

async function deleteProduct(id) {
  const prod = products.find(p => Number(p.id) === Number(id));
  const name = prod ? prod.name : `#${id}`;
  if (!confirm(`Are you sure you want to delete "${name}"?`)) return;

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
              </div>
              <div class="form-group">
                <label for="setting-contact_phone">Contact Phone</label>
                <input type="text" id="setting-contact_phone" value="${escHTML(settings.contact_phone || '')}" placeholder="Leave blank to hide in showroom footer">
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label for="setting-instagram">Instagram URL</label>
                <input type="url" id="setting-instagram" value="${escHTML(settings.instagram && settings.instagram !== '#' ? settings.instagram : '')}" placeholder="https://instagram.com/...">
              </div>
              <div class="form-group">
                <label for="setting-facebook">Facebook URL</label>
                <input type="url" id="setting-facebook" value="${escHTML(settings.facebook && settings.facebook !== '#' ? settings.facebook : '')}" placeholder="https://facebook.com/...">
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;padding-top:16px;border-top:1px solid var(--admin-border);">
              <button type="submit" class="btn-admin btn-admin-primary" id="settings-submit-btn">Save Settings</button>
            </div>
          </form>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-header">
          <h3 class="admin-card-title">Change Password</h3>
        </div>
        <div style="padding: 24px;">
          <form id="password-form" class="admin-form" onsubmit="changePassword(event)">
            <div class="form-group">
              <label for="current-password">Current Password</label>
              <input type="password" id="current-password" required autocomplete="current-password">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label for="new-password">New Password (min 8 characters)</label>
                <input type="password" id="new-password" required minlength="8" autocomplete="new-password">
              </div>
              <div class="form-group">
                <label for="confirm-password">Confirm New Password</label>
                <input type="password" id="confirm-password" required minlength="8" autocomplete="new-password">
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;padding-top:16px;border-top:1px solid var(--admin-border);">
              <button type="submit" class="btn-admin btn-admin-primary" id="password-submit-btn">Change Password</button>
            </div>
          </form>
        </div>
      </div>
    `;
  } catch (err) {
    container.innerHTML = '<p>Failed to load settings</p>';
  }
}

async function saveSettings(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('settings-submit-btn');
  const settings = {};
  document.querySelectorAll('[id^="setting-"]').forEach(input => {
    const key = input.id.replace('setting-', '');
    settings[key] = input.value.trim();
  });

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
          <button type="button" class="btn-admin btn-admin-secondary" onclick="loadInquiriesPage(document.getElementById('admin-content'))">
            <i class="fa-solid fa-rotate"></i> Refresh
          </button>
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

    return `
      <div class="inquiry-card ${safeStatus}" id="inquiry-card-${Number(inq.id)}">
        <div class="inquiry-header">
          <div class="inquiry-sender">
            <div class="inquiry-avatar">${escHTML(initial)}</div>
            <div class="inquiry-sender-meta">
              <h4>
                ${escHTML(inq.name)}
                ${inq.company ? `<span class="inquiry-company-tag"><i class="fa-solid fa-building"></i> ${escHTML(inq.company)}</span>` : ''}
              </h4>
              <span class="inquiry-time"><i class="fa-regular fa-clock" style="margin-right:4px;"></i>${formatDate(inq.created_at)}</span>
            </div>
          </div>

          <div class="inquiry-badges">
            <span class="inquiry-status-pill ${safeStatus}">
              <i class="fa-solid fa-circle" style="font-size:0.5rem;"></i>
              ${escHTML(statusLabel)}
            </span>
          </div>
        </div>

        <div class="inquiry-details-row">
          <a href="mailto:${encodeURIComponent(inq.email || '')}?subject=Re:%20Island%20Nutrition%20Inquiry" class="inquiry-contact-link" title="Send email">
            <i class="fa-regular fa-envelope" style="color:var(--admin-accent);"></i> ${escHTML(inq.email)}
          </a>
          ${inq.phone ? `
            <a href="tel:${escHTML(cleanPhone)}" class="inquiry-contact-link" title="Call phone">
              <i class="fa-solid fa-phone" style="color:#10b981;"></i> ${escHTML(inq.phone)}
            </a>
            ${waDigits ? `
              <a href="https://wa.me/${escHTML(waDigits)}" target="_blank" rel="noopener noreferrer" class="inquiry-contact-link" title="Chat on WhatsApp" style="color:#25d366;">
                <i class="fa-brands fa-whatsapp"></i> WhatsApp
              </a>
            ` : ''}
          ` : ''}
        </div>

        <div class="inquiry-message-box">${escHTML(inq.message)}</div>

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

async function deleteInquiry(id) {
  const inq = allInquiries.find(i => Number(i.id) === Number(id));
  const senderName = inq ? inq.name : `#${id}`;
  if (!confirm(`Are you sure you want to delete inquiry from "${senderName}"?`)) return;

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
        window.location.href = '/admin/login.html';
      }
      return null;
    }
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || 'Request failed');
  }
  return res.json();
}

async function fetchMutate(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    if (!isLoginPage()) {
      window.location.href = '/admin/login.html';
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
