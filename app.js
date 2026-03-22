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
    closeHistory: document.getElementById('btn-close-history'),
    clearHistory: document.getElementById('btn-clear-history'),
    exportCsv: document.getElementById('btn-export-csv'),
    manualAdd: document.getElementById('btn-manual-add')
};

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

async function loadCatalog() {
    const banner = document.getElementById('catalog-banner');
    const statusEl = document.getElementById('catalog-status');
    try {
        const r = await fetch('products.json', { cache: 'no-store' });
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
buttons.showHistory.addEventListener('click', () => { loadHistory(); showScreen('history'); });
buttons.closeHistory.addEventListener('click', () => showScreen(state.html5QrCode && state.html5QrCode.isScanning ? 'scanner' : 'invoice'));
buttons.clearHistory.addEventListener('click', () => {
    if (confirm("Are you sure you want to delete ALL logged data from this phone?")) {
        localStorage.removeItem('scannerHistory');
        loadHistory();
    }
});
buttons.exportCsv.addEventListener('click', exportToCSV);

function showScreen(screenName) {
    Object.values(screens).forEach(s => s.classList.remove('active'));
    screens[screenName].classList.add('active');
}

// Scanner Logic
async function startScanner() {
    showScreen('scanner');
    if (!state.html5QrCode) {
        state.html5QrCode = new Html5Qrcode("reader");
    }
    const config = { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 };

    try {
        if (!state.html5QrCode.isScanning) {
            await state.html5QrCode.start(
                { facingMode: "environment" },
                config,
                onScanSuccess,
                () => {}
            );
        }
    } catch (err) {
        alert("Camera access denied or unavailable.");
        showScreen('invoice');
    }
}

async function stopScanner() {
    if (state.html5QrCode && state.html5QrCode.isScanning) {
        await state.html5QrCode.stop();
    }
    showScreen('invoice');
}

/** Only suppress duplicate camera frames for the same code (not intentional rescans). */
const SCAN_SAME_CODE_DEBOUNCE_MS = 180;

function onScanSuccess(decodedText) {
    const now = Date.now();

    if (state.lastScannedBarcode === decodedText && (now - state.lastScannedTime) < SCAN_SAME_CODE_DEBOUNCE_MS) {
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

    upsertLineItem(state.invoiceNumber, canonical, 1, decodedText);
}

function upsertLineItem(invoice, barcode, deltaQty, rawBarcode) {
    const name = resolveProductName(barcode, rawBarcode != null ? rawBarcode : barcode) || '';
    let history = JSON.parse(localStorage.getItem('scannerHistory') || '[]');

    const existingItem = history.find(item => item.barcode === barcode && item.invoice === invoice);

    if (existingItem) {
        existingItem.quantity += deltaQty;
        existingItem.timestamp = new Date().toLocaleString();
        if (name) existingItem.name = name;
        history = history.filter(item => item !== existingItem);
        history.unshift(existingItem);
    } else {
        history.unshift({
            timestamp: new Date().toLocaleString(),
            sortDate: new Date().toISOString(),
            invoice,
            barcode,
            name,
            quantity: deltaQty
        });
    }

    localStorage.setItem('scannerHistory', JSON.stringify(history));
}

// Logbook UI
function loadHistory() {
    const historyList = document.getElementById('history-list');
    const history = JSON.parse(localStorage.getItem('scannerHistory') || '[]');

    if (history.length === 0) {
        historyList.innerHTML = '<p class="status-text history-empty">No scans recorded yet.</p>';
        return;
    }

    historyList.innerHTML = history.map(item => `
        <div class="history-item">
            <div class="history-item-header">
                <span>${escapeHtml(item.timestamp)}</span>
                <span class="history-inv">INV: <strong>${escapeHtml(item.invoice)}</strong></span>
            </div>
            ${item.name ? `<div class="history-item-title">${escapeHtml(item.name)}</div>` : ''}
            <div class="history-item-meta">
                <span class="history-bc">BC: <span class="mono">${escapeHtml(item.barcode)}</span></span>
                <span class="history-qty">Qty: ${item.quantity}</span>
            </div>
        </div>
    `).join('');
}

function exportToCSV() {
    const history = JSON.parse(localStorage.getItem('scannerHistory') || '[]');
    if (history.length === 0) {
        alert("There is no data to export!");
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
    link.setAttribute("download", `OKZim_Logbook_${dateStr}.csv`);

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

async function init() {
    await loadCatalog();
    lucide.createIcons();
    inputs.invoice.dispatchEvent(new Event('input'));
    updateManualProductPreview();
    updateManualFormState();
}

init();
