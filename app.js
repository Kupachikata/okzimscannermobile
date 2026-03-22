function digitsOnly(s) {
    return String(s ?? '').replace(/\D/g, '');
}

function stripLeadingZeros(d) {
    const t = d.replace(/^0+/, '');
    return t.length ? t : '0';
}

const state = {
    invoiceNumber: '',
    html5QrCode: null,
    lastScannedBarcode: null,
    lastScannedTime: 0,
    catalog: { products: {}, aliases: {} }
};

const screens = {
    invoice: document.getElementById('screen-invoice'),
    scanner: document.getElementById('screen-scanner'),
    history: document.getElementById('screen-history')
};

const inputs = {
    invoice: document.getElementById('invoice-input'),
    manualBarcode: document.getElementById('manual-barcode'),
    manualQty: document.getElementById('manual-qty')
};

const buttons = {
    startScan: document.getElementById('btn-start-scan'),
    cancelScan: document.getElementById('btn-cancel-scan'),
    showHistory: document.getElementById('btn-show-history'),
    viewLogBottom: document.getElementById('btn-view-log-bottom'),
    closeHistory: document.getElementById('btn-close-history'),
    clearHistory: document.getElementById('btn-clear-history'),
    exportCsv: document.getElementById('btn-export-csv'),
    manualAdd: document.getElementById('btn-manual-add')
};

async function openLogbook() {
    await loadHistory();
    showScreen('history');
}

function normalizeBarcode(barcode) {
    const b = String(barcode).trim();
    const products = state.catalog.products;
    const aliases = state.catalog.aliases;
    if (products[b]) return b;
    const norm = stripLeadingZeros(digitsOnly(b));
    if (aliases[norm]) return aliases[norm];
    return b;
}

function lookupProduct(barcode) {
    const b = String(barcode).trim();
    const products = state.catalog.products;
    if (products[b]) return products[b];
    const norm = stripLeadingZeros(digitsOnly(b));
    if (state.catalog.aliases[norm]) {
        const canon = state.catalog.aliases[norm];
        if (products[canon]) return products[canon];
    }
    if (products[norm]) return products[norm];
    return '';
}

/** Resolve catalog name using canonical barcode first, then raw scan text (scanner quirks). */
function resolveProductName(canonicalBarcode, rawDecoded) {
    let name = lookupProduct(canonicalBarcode);
    if (name) return name;
    if (rawDecoded != null && String(rawDecoded).trim() !== String(canonicalBarcode)) {
        name = lookupProduct(String(rawDecoded).trim());
        if (name) return name;
    }
    return '';
}

function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch((err) => {
        console.warn('[Okzim] Service worker registration failed', err);
    });
}

async function loadCatalog() {
    const banner = document.getElementById('catalog-banner');
    const statusEl = document.getElementById('catalog-status');
    try {
        const r = await fetch('products.json', { cache: 'default' });
        if (!r.ok) throw new Error('not ok');
        const data = await r.json();
        state.catalog.products = data.products || {};
        state.catalog.aliases = data.aliases || {};
        const n = Object.keys(state.catalog.products).length;
        if (statusEl) {
            statusEl.textContent = n ? `Catalog loaded (${n.toLocaleString()} products)` : 'Catalog empty';
        }
        if (banner) banner.classList.add('hidden');
    } catch {
        state.catalog.products = {};
        state.catalog.aliases = {};
        if (statusEl) statusEl.textContent = 'Catalog unavailable';
        if (banner) {
            banner.textContent = 'Product catalog could not be loaded. Place products.json next to the app and use http:// or https:// (not file://). Product names may be missing.';
            banner.classList.remove('hidden');
        }
    }
}

function escapeHtml(s) {
    if (s == null || s === '') return '';
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function updateManualFormState() {
    const inv = state.invoiceNumber.length > 0;
    const bc = inputs.manualBarcode.value.trim();
    const qty = parseInt(inputs.manualQty.value, 10);
    const okQty = Number.isFinite(qty) && qty >= 1;
    buttons.manualAdd.disabled = !inv || bc.length === 0 || !okQty;
}

function updateManualProductPreview() {
    const el = document.getElementById('manual-product-name');
    if (!el) return;
    const raw = inputs.manualBarcode.value.trim();
    if (!raw) {
        el.textContent = '—';
        el.classList.remove('preview-unknown');
        return;
    }
    const canonical = normalizeBarcode(raw);
    const name = resolveProductName(canonical, raw);
    if (name) {
        el.textContent = name;
        el.classList.remove('preview-unknown');
    } else {
        el.textContent = 'Unknown product';
        el.classList.add('preview-unknown');
    }
}

// Listeners
inputs.invoice.addEventListener('input', () => {
    state.invoiceNumber = inputs.invoice.value.trim();
    buttons.startScan.disabled = state.invoiceNumber.length === 0;
    updateManualFormState();
});

inputs.manualBarcode.addEventListener('input', () => {
    updateManualProductPreview();
    updateManualFormState();
});

inputs.manualQty.addEventListener('input', updateManualFormState);

buttons.startScan.addEventListener('click', () => {
    document.getElementById('display-current-invoice').innerText = state.invoiceNumber;
    startScanner();
});

buttons.manualAdd.addEventListener('click', () => {
    const raw = inputs.manualBarcode.value.trim();
    const qty = parseInt(inputs.manualQty.value, 10);
    if (!state.invoiceNumber || !raw || !Number.isFinite(qty) || qty < 1) return;
    const canonical = normalizeBarcode(raw);
    upsertLineItem(state.invoiceNumber, canonical, qty, raw);
    inputs.manualQty.value = '1';
    updateManualFormState();
});

buttons.cancelScan.addEventListener('click', () => stopScanner());
buttons.showHistory.addEventListener('click', openLogbook);
if (buttons.viewLogBottom) buttons.viewLogBottom.addEventListener('click', openLogbook);
buttons.closeHistory.addEventListener('click', () => showScreen(state.html5QrCode && state.html5QrCode.isScanning ? 'scanner' : 'invoice'));
buttons.clearHistory.addEventListener('click', async () => {
    const inv = state.invoiceNumber.trim();
    if (!inv) {
        alert('Enter an invoice number on the main screen first.');
        return;
    }
    const current = await getHistoryForCurrentInvoice();
    if (current.length === 0) {
        alert('There is nothing to clear for this invoice.');
        return;
    }
    if (!confirm(`Delete all ${current.length} line(s) for invoice ${inv} on this device? Other invoices are not affected.`)) {
        return;
    }
    await OkzimStorage.deleteByInvoice(inv);
    await loadHistory();
    if (window.OkzimSyncManager) OkzimSyncManager.scheduleSync();
});
buttons.exportCsv.addEventListener('click', () => exportToCSV());

function showScreen(screenName) {
    Object.values(screens).forEach(s => s.classList.remove('active'));
    screens[screenName].classList.add('active');
    const bottomNav = document.getElementById('bottom-nav');
    if (bottomNav) {
        bottomNav.hidden = screenName === 'history';
    }
}

// Scanner Logic — retail barcodes need explicit formats; camera permission must run early in the click
function getFormatsToSupport() {
    if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
        const F = Html5QrcodeSupportedFormats;
        return [
            F.QR_CODE,
            F.EAN_13,
            F.EAN_8,
            F.CODE_128,
            F.CODE_39,
            F.CODE_93,
            F.UPC_A,
            F.UPC_E,
            F.CODABAR,
            F.ITF
        ];
    }
    return [0, 9, 10, 5, 3, 4, 14, 15, 2, 8];
}

function waitForScannerLayout() {
    return new Promise((resolve) => {
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                setTimeout(resolve, 50);
            });
        });
    });
}

async function safeStopScanner() {
    if (!state.html5QrCode) return;
    try {
        if (state.html5QrCode.isScanning) {
            await state.html5QrCode.stop();
        }
    } catch (e) { /* not running */ }
}

async function destroyScannerInstance() {
    await safeStopScanner();
    if (state.html5QrCode) {
        try {
            state.html5QrCode.clear();
        } catch (e) { /* ignore */ }
        state.html5QrCode = null;
    }
    const el = document.getElementById('reader');
    if (el) el.innerHTML = '';
}

/**
 * Request camera in the same user gesture as "Scan products" (before long awaits).
 * Html5-qrcode will open a second stream; permission is already granted.
 */
async function requestCameraPermissionEarly() {
    if (!window.isSecureContext) {
        throw new Error('HTTPS required');
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error('Camera not supported');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
    });
    stream.getTracks().forEach((t) => t.stop());
}

async function tryStartCamera(html5QrCode, scanConfig) {
    const onError = () => {};

    async function resetIfNeeded() {
        try {
            if (html5QrCode.isScanning) await html5QrCode.stop();
        } catch (e) { /* ignore */ }
        try {
            html5QrCode.clear();
        } catch (e) { /* ignore */ }
    }

    const cameraConfigs = [
        { facingMode: 'environment' },
        { facingMode: 'user' }
    ];

    for (const cam of cameraConfigs) {
        try {
            await html5QrCode.start(cam, scanConfig, onScanSuccess, onError);
            return;
        } catch (e) {
            console.warn('Scanner: camera attempt failed', cam, e);
            await resetIfNeeded();
        }
    }

    let devices = [];
    try {
        devices = await Html5Qrcode.getCameras();
    } catch (e3) {
        console.warn('Scanner: getCameras failed', e3);
    }

    await resetIfNeeded();

    if (devices && devices.length > 0) {
        const preferred = devices.find((d) => /back|rear|environment|wide/i.test(d.label || ''))
            || devices[devices.length - 1];
        await html5QrCode.start(
            { deviceId: { exact: preferred.id } },
            scanConfig,
            onScanSuccess,
            onError
        );
        return;
    }

    throw new Error('No camera available');
}

async function startScanner() {
    if (typeof Html5Qrcode === 'undefined') {
        alert('Scanner library failed to load. Check your connection and refresh the page.');
        return;
    }

    showScreen('scanner');

    try {
        await requestCameraPermissionEarly();
    } catch (permErr) {
        console.warn('Camera permission', permErr);
        const msg = permErr && permErr.name === 'NotAllowedError'
            ? 'Camera permission was blocked. Enable it in your browser settings for this site and try again.'
            : 'Camera is not available. Use HTTPS (or localhost), allow camera access, and try again.';
        alert(msg);
        showScreen('invoice');
        return;
    }

    await waitForScannerLayout();
    await destroyScannerInstance();

    const formats = getFormatsToSupport();
    state.html5QrCode = new Html5Qrcode('reader', { formatsToSupport: formats });

    const scanConfig = {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
            const edge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.min(320, Math.floor(edge * 0.9));
            return { width: size, height: size };
        },
        aspectRatio: 1.333333334
    };

    try {
        await tryStartCamera(state.html5QrCode, scanConfig);
    } catch (err) {
        console.error('Scanner start failed', err);
        await destroyScannerInstance();
        alert('Could not start the barcode scanner. Try a different browser or check that no other app is using the camera.');
        showScreen('invoice');
    }
}

async function stopScanner() {
    await destroyScannerInstance();
    showScreen('invoice');
}

/**
 * Minimum time between counting the same barcode again (same SKU = one unit per pause).
 * Stops the camera from adding several counts in one sweep; user must pause before another unit.
 */
const SCAN_SAME_CODE_DEBOUNCE_MS = 1600;

function onScanSuccess(decodedText) {
    const now = Date.now();

    if (state.lastScannedBarcode === decodedText && (now - state.lastScannedTime) < SCAN_SAME_CODE_DEBOUNCE_MS) {
        const flash = document.getElementById('scan-flash');
        if (flash) {
            flash.style.background = 'rgba(218, 54, 51, 0.45)';
            flash.style.opacity = '1';
            setTimeout(() => {
                flash.style.opacity = '0';
                flash.style.background = 'rgba(35, 134, 54, 0.5)';
            }, 140);
        }
        return;
    }

    state.lastScannedBarcode = decodedText;
    state.lastScannedTime = now;

    const flash = document.getElementById('scan-flash');
    const banner = document.getElementById('last-scanned-banner');
    const codeEl = document.getElementById('last-scanned-code');
    const nameEl = document.getElementById('last-scanned-name');
    codeEl.innerText = decodedText;

    const canonical = normalizeBarcode(decodedText);
    const productName = resolveProductName(canonical, decodedText);
    if (nameEl) {
        nameEl.textContent = productName || '—';
        nameEl.classList.toggle('last-scanned-name-unknown', !productName);
    }

    flash.style.opacity = 1;
    banner.style.opacity = 1;
    setTimeout(() => { flash.style.opacity = 0; }, 150);
    setTimeout(() => { banner.style.opacity = 0; }, 2000);

    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.type = 'sine';
        oscillator.frequency.value = 800;
        gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
        oscillator.start();
        setTimeout(() => oscillator.stop(), 100);
    } catch (e) { }

    void upsertLineItem(state.invoiceNumber, canonical, 1, decodedText);
}

async function upsertLineItem(invoice, barcode, deltaQty, rawBarcode) {
    const name = resolveProductName(barcode, rawBarcode != null ? rawBarcode : barcode) || '';
    const lineKey = OkzimStorage.lineKeyFor(invoice, barcode);
    const existingItem = await OkzimStorage.getLine(lineKey);

    if (existingItem) {
        existingItem.quantity += deltaQty;
        existingItem.timestamp = new Date().toLocaleString();
        if (name) existingItem.name = name;
        existingItem.sortDate = new Date().toISOString();
        existingItem.syncStatus = 'pending';
        existingItem.updatedAt = Date.now();
        await OkzimStorage.putLine(existingItem);
    } else {
        await OkzimStorage.putLine({
            lineKey,
            invoice,
            barcode,
            name,
            quantity: deltaQty,
            timestamp: new Date().toLocaleString(),
            sortDate: new Date().toISOString(),
            syncStatus: 'pending',
            updatedAt: Date.now()
        });
    }
    if (window.OkzimSyncManager) OkzimSyncManager.scheduleSync();
}

async function getHistoryForCurrentInvoice() {
    const all = await OkzimStorage.getAllLines();
    const inv = state.invoiceNumber.trim();
    if (!inv) return [];
    return all
        .filter((item) => item.invoice === inv)
        .sort((a, b) => (b.sortDate || '').localeCompare(a.sortDate || ''));
}

// Logbook UI — only lines for the invoice number in the main form
async function loadHistory() {
    const historyList = document.getElementById('history-list');
    const subtitle = document.getElementById('history-subtitle');
    const inv = state.invoiceNumber.trim();

    if (subtitle) {
        subtitle.textContent = inv
            ? `Invoice ${inv} — quantities for this batch only`
            : 'Enter an invoice number on the main screen to see its log.';
    }

    if (!inv) {
        historyList.innerHTML = '<p class="status-text history-empty">Enter an invoice number first, then scans and manual lines appear here for that invoice only.</p>';
        return;
    }

    const history = await getHistoryForCurrentInvoice();

    if (history.length === 0) {
        historyList.innerHTML = '<p class="status-text history-empty">No items logged for this invoice yet.</p>';
        return;
    }

    historyList.innerHTML = history.map(item => `
        <div class="history-item">
            <div class="history-item-header">
                <span>${escapeHtml(item.timestamp)}</span>
            </div>
            ${item.name ? `<div class="history-item-title">${escapeHtml(item.name)}</div>` : ''}
            <div class="history-item-meta">
                <span class="history-bc">BC: <span class="mono">${escapeHtml(item.barcode)}</span></span>
                <span class="history-qty">Qty: ${item.quantity}</span>
            </div>
        </div>
    `).join('');
}

async function exportToCSV() {
    const inv = state.invoiceNumber.trim();
    if (!inv) {
        alert('Enter an invoice number on the main screen before exporting.');
        return;
    }

    const history = await getHistoryForCurrentInvoice();
    if (history.length === 0) {
        alert('No data to export for this invoice.');
        return;
    }

    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Date,Invoice,Barcode,Product Name,Quantity\n";

    history.forEach(row => {
        const cleanName = row.name ? row.name.replace(/"/g, '""') : "";
        csvContent += `"${row.timestamp}","${row.invoice}","${row.barcode}","${cleanName}",${row.quantity}\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);

    const dateStr = new Date().toISOString().split('T')[0];
    const safeInv = inv.replace(/[^\w\-]+/g, '_').slice(0, 48);
    link.setAttribute("download", `OKZim_${safeInv}_${dateStr}.csv`);

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

async function init() {
    await OkzimStorage.migrateFromLocalStorage();
    registerServiceWorker();
    if (window.OkzimSyncManager) {
        OkzimSyncManager.initSyncListeners();
    }
    await loadCatalog();
    if (window.OkzimSyncManager) {
        OkzimSyncManager.updateStatusEl(
            navigator.onLine ? 'Synced' : 'Offline — saved on device',
            navigator.onLine ? 'synced' : 'offline'
        );
        await OkzimSyncManager.pushPendingSync();
    }
    lucide.createIcons();
    inputs.invoice.dispatchEvent(new Event('input'));
    updateManualProductPreview();
    updateManualFormState();
}

init();
