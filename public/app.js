// =========== State ===========
let records = [];
let isSubmitting = false;
let adminAuthToken = null;
let currentPage = 1;
const itemsPerPage = 50;
let searchTimeout = null;
let currentEventSource = null;

// =========== Init ===========
document.addEventListener('DOMContentLoaded', () => {
    loadRecords();
    setupDragDrop();
    // API Key input is now in a modal and intentionally not pre-filled for security.
});

// Hide dropdown if clicked outside
document.addEventListener('click', (e) => {
    const popup = document.getElementById('dropdown-menu');
    const btn = document.getElementById('btn-menu');
    if (popup && btn && !popup.contains(e.target) && !btn.contains(e.target)) {
        popup.style.display = 'none';
    }
});
function toggleMenu() {
    const menu = document.getElementById('dropdown-menu');
    menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
}

function downloadLogs() {
    document.getElementById('dropdown-menu').style.display = 'none';
    window.open('/api/logs/download', '_blank');
}

// =========== API Helpers ===========
async function api(method, url, body = null) {
    const headers = { 'Content-Type': 'application/json' };
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(url, opts);
    return res.json();
}

// =========== Load Records ===========
async function loadRecords() {
    try {
        records = await api('GET', '/api/records');
        renderTable();
        updateStats();
    } catch (err) {
        console.error('Failed to load records:', err);
    }
}

// =========== File Upload ===========
function setupDragDrop() {
    const area = document.getElementById('upload-area');

    area.addEventListener('dragover', (e) => {
        e.preventDefault();
        area.classList.add('dragover');
    });

    area.addEventListener('dragleave', () => {
        area.classList.remove('dragover');
    });

    area.addEventListener('drop', (e) => {
        e.preventDefault();
        area.classList.remove('dragover');
        const file = e.dataTransfer.files[0];
        if (file) uploadFile(file);
    });
}

function handleFileUpload(event) {
    const file = event.target.files[0];
    if (file) uploadFile(file);
    event.target.value = ''; // reset
}

async function uploadFile(file) {
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
        showToast('Chỉ hỗ trợ file Excel (.xlsx, .xls)', 'error');
        return;
    }

    const formData = new FormData();
    formData.append('file', file);

    try {
        showToast('Đang import file...', 'info');
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();

        if (data.error) {
            showToast(`Lỗi: ${data.error}`, 'error');
            return;
        }

        records = data.records;
        renderTable();
        updateStats();
        showToast(`Đã import ${data.count} bản ghi thành công!`, 'success');
    } catch (err) {
        showToast(`Lỗi upload: ${err.message}`, 'error');
    }
}

// =========== Render Table ===========
function renderTable() {
    const container = document.getElementById('table-container');
    const controlPanel = document.getElementById('control-panel');
    const tbody = document.getElementById('table-body');
    const emptyState = document.getElementById('empty-state');
    const tableCount = document.getElementById('table-count');

    if (records.length === 0) {
        container.style.display = 'block';
        controlPanel.style.display = 'none';
        emptyState.style.display = 'block';
        tbody.innerHTML = '';
        tableCount.textContent = '';
        return;
    }

    const searchInput = document.getElementById('search-input');
    const searchVal = searchInput ? searchInput.value.toLowerCase().trim() : '';

    let displayRecords = records;
    if (searchVal) {
        displayRecords = displayRecords.filter(r => 
            (r.name && r.name.toLowerCase().includes(searchVal)) ||
            (r.idCode && r.idCode.toLowerCase().includes(searchVal)) ||
            (r.address && r.address.toLowerCase().includes(searchVal))
        );
    }

    // Pagination Logic
    const totalPages = Math.ceil(displayRecords.length / itemsPerPage);
    if (currentPage > totalPages) currentPage = totalPages || 1;
    
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, displayRecords.length);
    const paginatedRecords = displayRecords.slice(startIndex, endIndex);

    container.style.display = 'block';
    controlPanel.style.display = 'flex';
    emptyState.style.display = 'none';
    tableCount.textContent = `${displayRecords.length} / ${records.length} bản ghi`;

    tbody.innerHTML = paginatedRecords.map((r, i) => `
    <tr id="row-${r.id}">
      <td>${startIndex + i + 1}</td>
      <td title="${escHtml(r.name)}">${escHtml(r.name)}</td>
      <td>${escHtml(r.gender)}</td>
      <td>${escHtml(r.birthday)}</td>
      <td class="address-cell" title="${escHtml(r.address)}">${escHtml(r.address)}</td>
      <td>${escHtml(r.idCode)}</td>
      <td>
        <span class="status-badge ${r.status}">
          <span class="status-dot ${r.status}"></span>
          ${getStatusText(r.status)}
        </span>
        ${r.message ? `<br><small style="color:var(--text-muted);font-size:10px;" title="${escHtml(r.message)}">${truncate(r.message, 30)}</small>` : ''}
      </td>
      <td>
        <div class="row-actions">
          <button class="btn btn-ghost btn-sm btn-icon" onclick="viewRecord('${r.id}')" title="Xem chi tiết">👁️</button>
          <button class="btn btn-ghost btn-sm btn-icon" onclick="editRecord('${r.id}')" title="Chỉnh sửa">✏️</button>
          <button class="btn btn-ghost btn-sm btn-icon" onclick="deleteRecord('${r.id}')" title="Xóa">🗑️</button>
          ${r.status === 'failed' ? `<button class="btn btn-warning btn-sm btn-icon" onclick="retrySingle('${r.id}')" title="Retry">🔄</button>` : ''}
          ${r.status === 'pending' ? `<button class="btn btn-primary btn-sm btn-icon" onclick="submitSingle('${r.id}')" title="Submit">🚀</button>` : ''}
        </div>
      </td>
    </tr>
  `).join('');
  
    updatePaginationControls(displayRecords.length, startIndex, endIndex, totalPages);
}

// =========== Pagination & Search Debounce ===========

function onSearchInput() {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
        currentPage = 1; // reset format on new search
        renderTable();
    }, 300);
}

function updatePaginationControls(totalItems, startIndex, endIndex, totalPages) {
    const container = document.getElementById('pagination-container');
    if (totalItems <= itemsPerPage) {
        container.style.display = 'none';
        return;
    }
    
    container.style.display = 'flex';
    document.getElementById('pagination-info').textContent = `Hiển thị ${startIndex + 1} đến ${endIndex} trong số ${totalItems} bản ghi`;
    
    document.getElementById('btn-prev-page').disabled = currentPage === 1;
    document.getElementById('btn-next-page').disabled = currentPage === totalPages || totalPages === 0;
    
    document.getElementById('page-numbers').innerHTML = `<span style="font-size:13px; font-weight:600; padding: 0 8px;">Trang ${currentPage} / ${totalPages > 0 ? totalPages : 1}</span>`;
}

function prevPage() {
    if (currentPage > 1) {
        currentPage--;
        renderTable();
    }
}

function nextPage() {
    const searchInput = document.getElementById('search-input');
    const searchVal = searchInput ? searchInput.value.toLowerCase().trim() : '';
    let displayRecords = records;
    if (searchVal) {
        displayRecords = displayRecords.filter(r => 
            (r.name && r.name.toLowerCase().includes(searchVal)) ||
            (r.idCode && r.idCode.toLowerCase().includes(searchVal)) ||
            (r.address && r.address.toLowerCase().includes(searchVal))
        );
    }
    const totalPages = Math.ceil(displayRecords.length / itemsPerPage);
    if (currentPage < totalPages) {
        currentPage++;
        renderTable();
    }
}

function getStatusText(status) {
    const map = {
        pending: 'Chờ',
        processing: 'Đang xử lý',
        success: 'Thành công',
        failed: 'Thất bại'
    };
    return map[status] || status;
}

// =========== Stats ===========
function updateStats() {
    document.getElementById('stat-total').textContent = records.length;
    document.getElementById('stat-pending').textContent = records.filter(r => r.status === 'pending').length;
    document.getElementById('stat-processing').textContent = records.filter(r => r.status === 'processing').length;
    document.getElementById('stat-success').textContent = records.filter(r => r.status === 'success').length;
    document.getElementById('stat-failed').textContent = records.filter(r => r.status === 'failed').length;
}

// =========== CRUD Operations ===========
function addRecord() {
    document.getElementById('modal-title').innerHTML = '➕ Thêm mới nhân viên';
    document.getElementById('edit-id').value = '';
    document.getElementById('edit-name').value = '';
    document.getElementById('edit-gender').value = 'nam(男)';
    document.getElementById('edit-birthday').value = '';
    document.getElementById('edit-idcode').value = '';
    document.getElementById('edit-address').value = '';
    document.getElementById('edit-startdate').value = '';
    document.getElementById('edit-enddate').value = '';
    openModal();
}

function viewRecord(id) {
    const record = records.find(r => r.id === id);
    if (!record) return;
    
    document.getElementById('detail-name').textContent = record.name;
    document.getElementById('detail-gender').textContent = record.gender;
    document.getElementById('detail-birthday').textContent = record.birthday;
    document.getElementById('detail-idcode').textContent = record.idCode;
    document.getElementById('detail-address').textContent = record.address;
    document.getElementById('detail-startdate').textContent = record.effectiveStartDate;
    document.getElementById('detail-enddate').textContent = record.effectiveEndDate;
    document.getElementById('detail-status').innerHTML = `<span class="status-badge ${record.status}"><span class="status-dot ${record.status}"></span>${getStatusText(record.status)}</span>`;
    document.getElementById('detail-message').textContent = record.message || 'Không có';

    document.getElementById('detail-modal-overlay').classList.add('active');
}

function closeDetailModal() {
    document.getElementById('detail-modal-overlay').classList.remove('active');
}

function editRecord(id) {
    const record = records.find(r => r.id === id);
    if (!record) return;

    document.getElementById('modal-title').innerHTML = '✏️ Chỉnh sửa thông tin';
    document.getElementById('edit-id').value = record.id;
    document.getElementById('edit-name').value = record.name || '';
    document.getElementById('edit-gender').value = record.gender || 'nam(男)';
    document.getElementById('edit-birthday').value = record.birthday || '';
    document.getElementById('edit-idcode').value = record.idCode || '';
    document.getElementById('edit-address').value = record.address || '';
    document.getElementById('edit-startdate').value = record.effectiveStartDate || '';
    document.getElementById('edit-enddate').value = record.effectiveEndDate || '';
    openModal();
}

async function saveRecord() {
    const id = document.getElementById('edit-id').value;
    const data = {
        name: document.getElementById('edit-name').value.trim(),
        gender: document.getElementById('edit-gender').value,
        birthday: document.getElementById('edit-birthday').value.trim(),
        idCode: document.getElementById('edit-idcode').value.trim(),
        address: document.getElementById('edit-address').value.trim(),
        effectiveStartDate: document.getElementById('edit-startdate').value.trim(),
        effectiveEndDate: document.getElementById('edit-enddate').value.trim()
    };

    if (!data.name || !data.idCode) {
        showToast('Vui lòng nhập Họ tên và CCCD', 'error');
        return;
    }

    try {
        if (id) {
            await api('PUT', `/api/records/${id}`, data);
            showToast('Đã cập nhật thành công!', 'success');
        } else {
            await api('POST', '/api/records', data);
            showToast('Đã thêm mới thành công!', 'success');
        }
        closeModal();
        await loadRecords();
    } catch (err) {
        showToast(`Lỗi: ${err.message}`, 'error');
    }
}

async function deleteRecord(id) {
    if (!confirm('Bạn có chắc muốn xóa bản ghi này?')) return;

    try {
        await api('DELETE', `/api/records/${id}`);
        showToast('Đã xóa thành công!', 'success');
        await loadRecords();
    } catch (err) {
        showToast(`Lỗi: ${err.message}`, 'error');
    }
}

async function clearAll() {
    if (!confirm('Xóa TẤT CẢ bản ghi? Hành động này không thể hoàn tác.')) return;

    try {
        await api('DELETE', '/api/records');
        showToast('Đã xóa tất cả!', 'success');
        await loadRecords();
    } catch (err) {
        showToast(`Lỗi: ${err.message}`, 'error');
    }
}

// =========== Submit Operations ===========
async function submitSingle(id) {
    if (isSubmitting) {
        showToast('Đang có tiến trình submit, vui lòng đợi', 'info');
        return;
    }

    const record = records.find(r => r.id === id);
    if (!record) return;

    isSubmitting = true;
    setButtonsDisabled(true);
    record.status = 'processing';
    renderTable();
    updateStats();

    try {
        const result = await api('POST', `/api/submit/${id}`);
        const idx = records.findIndex(r => r.id === id);
        if (idx >= 0) records[idx] = result;
        renderTable();
        updateStats();

        if (result.status === 'success') {
            showToast(`✅ ${record.name} — Submit thành công!`, 'success');
        } else {
            showToast(`❌ ${record.name} — ${result.message}`, 'error');
        }
    } catch (err) {
        showToast(`Lỗi: ${err.message}`, 'error');
        record.status = 'failed';
        record.message = err.message;
        renderTable();
        updateStats();
    }

    isSubmitting = false;
    setButtonsDisabled(false);
}

async function retrySingle(id) {
    const record = records.find(r => r.id === id);
    if (record) {
        record.status = 'pending';
        record.message = '';
        renderTable();
        updateStats();
        await submitSingle(id);
    }
}

async function submitAll() {
    if (isSubmitting) {
        showToast('Đang có tiến trình submit, vui lòng đợi', 'info');
        return;
    }
    startSubmitStream('all');
}

async function retryFailed() {
    if (isSubmitting) {
        showToast('Đang có tiến trình submit, vui lòng đợi', 'info');
        return;
    }
    const failed = records.filter(r => r.status === 'failed');
    if (failed.length === 0) {
        showToast('Không có bản ghi thất bại để retry', 'info');
        return;
    }
    startSubmitStream('failed');
}

function startSubmitStream(filter) {
    isSubmitting = true;
    setButtonsDisabled(true);

    const progressContainer = document.getElementById('progress-container');
    const progressBar = document.getElementById('progress-bar');
    const progressText = document.getElementById('progress-text');
    const progressCount = document.getElementById('progress-count');
    const progressLog = document.getElementById('progress-log');

    progressContainer.classList.add('active');
    progressLog.innerHTML = '';
    progressBar.style.width = '0%';

    const eventSource = new EventSource(`/api/submit-stream?filter=${filter}`);
    currentEventSource = eventSource;

    const cancelBtn = document.getElementById('btn-submit-cancel');
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';

    eventSource.onmessage = (event) => {
        const data = JSON.parse(event.data);

        if (data.type === 'progress') {
            const record = data.record;
            progressText.textContent = `Đang xử lý: ${record.name}`;
            progressCount.textContent = `${data.index + 1}/${data.total}`;
            addLog(`🔄 Đang submit: ${record.name} (${record.idCode})`, 'info');

            // Update local record
            const idx = records.findIndex(r => r.id === record.id);
            if (idx >= 0) records[idx] = record;
            renderTable();
            updateStats();
        }

        if (data.type === 'result') {
            const record = data.record;
            const pct = ((data.index + 1) / data.total * 100).toFixed(0);
            progressBar.style.width = pct + '%';

            const idx = records.findIndex(r => r.id === record.id);
            if (idx >= 0) records[idx] = record;

            if (record.status === 'success') {
                addLog(`✅ ${record.name} — Thành công`, 'success');
            } else {
                addLog(`❌ ${record.name} — ${record.message}`, 'error');
            }

            renderTable();
            updateStats();
        }

        if (data.type === 'complete') {
            currentEventSource = null;
            if (cancelBtn) cancelBtn.style.display = 'none';
            eventSource.close();
            isSubmitting = false;
            setButtonsDisabled(false);

            if (data.summary) {
                progressText.textContent = 'Hoàn thành!';
                progressCount.textContent = `${data.summary.success}/${data.summary.total} thành công`;
                addLog(`\n📊 Kết quả: ${data.summary.success} thành công, ${data.summary.failed} thất bại`, 'info');
                showToast(`Hoàn thành: ${data.summary.success}/${data.summary.total} thành công`,
                    data.summary.failed > 0 ? 'error' : 'success');
            } else {
                progressText.textContent = data.message || 'Hoàn thành';
                showToast(data.message || 'Hoàn thành', 'info');
            }
        }

        if (data.type === 'error') {
            currentEventSource = null;
            if (cancelBtn) cancelBtn.style.display = 'none';
            eventSource.close();
            isSubmitting = false;
            setButtonsDisabled(false);
            progressText.textContent = 'Lỗi!';
            addLog(`⚠️ Lỗi: ${data.message}`, 'error');
            showToast(`Lỗi: ${data.message}`, 'error');
        }

        if (data.type === 'cancelled') {
            currentEventSource = null;
            if (cancelBtn) cancelBtn.style.display = 'none';
            eventSource.close();
            isSubmitting = false;
            setButtonsDisabled(false);
            progressText.textContent = 'Đã dừng';
            addLog(`⏹️ ${data.message || 'Đã dừng submit theo yêu cầu'}`, 'info');
            showToast('Đã dừng submit', 'info');
        }
    };

    eventSource.onerror = () => {
        currentEventSource = null;
        if (cancelBtn) cancelBtn.style.display = 'none';
        eventSource.close();
        isSubmitting = false;
        setButtonsDisabled(false);
        showToast('Mất kết nối server', 'error');
    };
}

async function cancelSubmitStream() {
    if (!currentEventSource) return;
    try {
        await fetch('/api/submit-cancel', { method: 'POST' });
    } catch (e) { /* ignore */ }
    currentEventSource.close();
    currentEventSource = null;
    const cancelBtn = document.getElementById('btn-submit-cancel');
    if (cancelBtn) cancelBtn.style.display = 'none';
    isSubmitting = false;
    setButtonsDisabled(false);
    const progressText = document.getElementById('progress-text');
    if (progressText) progressText.textContent = 'Đã dừng';
    addLog('⏹️ Đã dừng submit theo yêu cầu', 'info');
    showToast('Đã dừng submit', 'info');
}

function addLog(message, type = 'info') {
    const log = document.getElementById('progress-log');
    const div = document.createElement('div');
    div.className = `log-${type}`;
    div.textContent = message;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
}

// =========== Modal ===========
function openModal() {
    document.getElementById('modal-overlay').classList.add('active');
    document.getElementById('edit-name').focus();
}

function closeModal() {
    document.getElementById('modal-overlay').classList.remove('active');
}

// =========== Target URL Config ===========
async function openTargetUrlModal() {
    document.getElementById('dropdown-menu').style.display = 'none';
    try {
        const res = await fetch('/api/public/target-url');
        const config = await res.json();
        document.getElementById('target-url-input').value = config.targetUrl || '';
        document.getElementById('targeturl-modal-overlay').classList.add('active');
    } catch (err) {
        showToast('Lỗi tải URL cấu hình', 'error');
    }
}

function closeTargetUrlModal() {
    document.getElementById('targeturl-modal-overlay').classList.remove('active');
}

async function saveTargetUrl() {
    const url = document.getElementById('target-url-input').value;
    try {
        const res = await fetch('/api/public/target-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetUrl: url })
        });
        const result = await res.json();
        if (result.success) {
            showToast('Đã lưu URL form đích', 'success');
            closeTargetUrlModal();
        } else {
            showToast('Không thể lưu URL đích', 'error');
        }
    } catch (err) {
        showToast('Lỗi lưu URL cấu hình', 'error');
    }
}

// =========== Admin Config Operations ===========
function openAdminAuthModal() {
    document.getElementById('dropdown-menu').style.display = 'none';
    adminAuthToken = null; // Always force re-auth
    document.getElementById('adminauth-modal-overlay').classList.add('active');
    document.getElementById('admin-password-input').value = '';
    setTimeout(() => document.getElementById('admin-password-input').focus(), 100);
}

function closeAdminAuthModal() {
    document.getElementById('adminauth-modal-overlay').classList.remove('active');
}

async function submitAdminAuth() {
    const pwd = document.getElementById('admin-password-input').value;
    try {
        const payload = { password: pwd };
        const res = await fetch('/api/admin/auth', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.success) {
            adminAuthToken = pwd;
            closeAdminAuthModal();
            showToast('Xác thực Admin thành công', 'success');
            loadAdminConfig();
        } else {
            showToast(data.message || 'Mật khẩu sai!', 'error');
        }
    } catch (err) {
        showToast('Lỗi mạng', 'error');
    }
}

async function loadAdminConfig() {
    if (!adminAuthToken) return;
    try {
        const res = await fetch('/api/admin/config', {
            headers: { 'X-Admin-Password': adminAuthToken }
        });
        if (res.status === 401) {
            adminAuthToken = null;
            sessionStorage.removeItem('adminAuthToken');
            showToast('Phiên đăng nhập Admin đã hết hạn', 'error');
            return;
        }
        const config = await res.json();
        
        document.getElementById('admin-system-enabled').checked = config.isSystemEnabled;
        document.getElementById('admin-introducer-input').value = config.introducerName || '';
        document.getElementById('admin-gemini-key-input').value = config.geminiApiKey || '';
        document.getElementById('admin-new-password-input').value = '';
        
        document.getElementById('adminconfig-modal-overlay').classList.add('active');
    } catch (err) {
        showToast('Lỗi tải cấu hình Admin', 'error');
    }
}

function closeAdminConfigModal() {
    document.getElementById('adminconfig-modal-overlay').classList.remove('active');
}

async function saveAdminConfig() {
    if (!adminAuthToken) return;
    try {
        const payload = {
            isSystemEnabled: document.getElementById('admin-system-enabled').checked,
            introducerName: document.getElementById('admin-introducer-input').value,
            geminiApiKey: document.getElementById('admin-gemini-key-input').value,
            newPassword: document.getElementById('admin-new-password-input').value
        };
        
        const res = await fetch('/api/admin/config', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Admin-Password': adminAuthToken
            },
            body: JSON.stringify(payload)
        });
        
        if (res.status === 401) {
            showToast('Lỗi phân quyền', 'error');
            return;
        }
        
        const result = await res.json();
        if (result.success) {
            if (payload.newPassword) {
                adminAuthToken = payload.newPassword;
                showToast('Đổi mật khẩu & lưu cấu hình thành công', 'success');
            } else {
                showToast('Đã lưu cấu hình Admin', 'success');
            }
            closeAdminConfigModal();
        } else {
            showToast('Gặp lỗi khi lưu config', 'error');
        }
    } catch(err) {
        showToast('Lỗi lưu cấu hình', 'error');
    }
}

function toggleLogsFromSwitch(checked) {
    const progressContainer = document.getElementById('progress-container');
    if (checked) {
        progressContainer.style.display = 'block';
        progressContainer.classList.add('active');
    } else {
        progressContainer.style.display = 'none';
        progressContainer.classList.remove('active');
    }
}

// Close modal on overlay click
document.addEventListener('click', (e) => {
    if (e.target.id === 'modal-overlay') closeModal();
    if (e.target.id === 'detail-modal-overlay') closeDetailModal();
    if (e.target.id === 'adminauth-modal-overlay') closeAdminAuthModal();
    if (e.target.id === 'adminconfig-modal-overlay') closeAdminConfigModal();
    if (e.target.id === 'targeturl-modal-overlay') closeTargetUrlModal();
});

// Close modal on ESC
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeModal();
        closeDetailModal();
        closeAdminAuthModal();
        closeAdminConfigModal();
        closeTargetUrlModal();
    }
});

// =========== Toast Notifications ===========
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = { success: '✅', error: '❌', info: 'ℹ️' };
    toast.innerHTML = `<span>${icons[type] || ''}</span><span>${escHtml(message)}</span>`;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(50px)';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// =========== Utilities ===========
function escHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function truncate(str, len) {
    if (!str) return '';
    return str.length > len ? str.substring(0, len) + '...' : str;
}

function setButtonsDisabled(disabled) {
    document.querySelectorAll('#btn-submit-all, #btn-retry').forEach(btn => {
        btn.disabled = disabled;
        if (disabled) {
            btn.dataset.origText = btn.innerHTML;
            btn.innerHTML = `<span class="spinner"></span> Đang xử lý...`;
        } else if (btn.dataset.origText) {
            btn.innerHTML = btn.dataset.origText;
        }
    });
}
