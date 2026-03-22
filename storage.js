/**
 * IndexedDB persistence for line items. Replaces localStorage scannerHistory.
 * lineKey = JSON.stringify([invoice, barcode]) — last-write-wins per line.
 */
(function (global) {
    const DB_NAME = 'okzim-scanner';
    const DB_VERSION = 1;
    const STORE = 'lines';

    function openDb() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => resolve(req.target.result);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE)) {
                    db.createObjectStore(STORE, { keyPath: 'lineKey' });
                }
            };
        });
    }

    function lineKeyFor(invoice, barcode) {
        return JSON.stringify([invoice, barcode]);
    }

    async function getLine(lineKey) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).get(lineKey);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
    }

    async function getAllLines() {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    }

    async function putLine(record) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async function deleteByInvoice(invoice) {
        const all = await getAllLines();
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const store = tx.objectStore(STORE);
            all.filter((l) => l.invoice === invoice).forEach((l) => store.delete(l.lineKey));
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async function migrateFromLocalStorage() {
        if (localStorage.getItem('okzim_migrated_v1') === '1') return;
        const raw = localStorage.getItem('scannerHistory');
        if (!raw) {
            localStorage.setItem('okzim_migrated_v1', '1');
            return;
        }
        let arr;
        try {
            arr = JSON.parse(raw);
        } catch {
            localStorage.setItem('okzim_migrated_v1', '1');
            return;
        }
        if (!Array.isArray(arr)) {
            localStorage.setItem('okzim_migrated_v1', '1');
            return;
        }
        const now = Date.now();
        for (const item of arr) {
            if (!item || !item.invoice || item.barcode == null) continue;
            const lineKey = lineKeyFor(item.invoice, item.barcode);
            const rec = {
                lineKey,
                invoice: item.invoice,
                barcode: item.barcode,
                name: item.name || '',
                quantity: Number(item.quantity) || 0,
                timestamp: item.timestamp || '',
                sortDate: item.sortDate || new Date().toISOString(),
                syncStatus: 'pending',
                updatedAt: now
            };
            await putLine(rec);
        }
        localStorage.removeItem('scannerHistory');
        localStorage.setItem('okzim_migrated_v1', '1');
    }

    global.OkzimStorage = {
        lineKeyFor,
        getLine,
        getAllLines,
        putLine,
        deleteByInvoice,
        migrateFromLocalStorage
    };
})(typeof window !== 'undefined' ? window : globalThis);
