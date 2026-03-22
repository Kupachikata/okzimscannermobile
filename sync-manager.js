/**
 * Outbox: marks lines pending on write; pushes via adapter when online.
 * iOS: rely on online + visibility; Background Sync is best-effort only.
 */
(function (global) {
    let debounceTimer = null;

    function updateStatusEl(text, mode) {
        const el = document.getElementById('sync-status');
        if (!el) return;
        el.textContent = text;
        el.dataset.mode = mode || '';
    }

    function isOnline() {
        return typeof navigator !== 'undefined' && navigator.onLine;
    }

    async function pushPendingSync() {
        if (!global.OkzimStorage || !global.OkzimSyncAdapter) return;

        const all = await global.OkzimStorage.getAllLines();
        const pending = all.filter((l) => l.syncStatus === 'pending');
        if (!pending.length) {
            updateStatusEl(isOnline() ? 'Synced' : 'Offline — saved on device', isOnline() ? 'synced' : 'offline');
            return;
        }

        if (!isOnline()) {
            updateStatusEl('Offline — changes saved on device', 'offline');
            return;
        }

        updateStatusEl('Syncing…', 'syncing');
        try {
            const result = await global.OkzimSyncAdapter.pushChanges(pending);
            if (result && result.ok) {
                const now = Date.now();
                for (const line of pending) {
                    line.syncStatus = 'synced';
                    line.updatedAt = now;
                    await global.OkzimStorage.putLine(line);
                }
            }
            updateStatusEl('Synced', 'synced');
        } catch (e) {
            console.warn('[OkzimSync] push failed', e);
            updateStatusEl('Online — sync pending', 'pending');
        }
    }

    function scheduleSync() {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            pushPendingSync();
        }, 400);
    }

    function initSyncListeners() {
        window.addEventListener('online', () => {
            updateStatusEl('Back online…', 'syncing');
            scheduleSync();
        });
        window.addEventListener('offline', () => {
            updateStatusEl('Offline — saved on device', 'offline');
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') scheduleSync();
        });
    }

    global.OkzimSyncManager = {
        pushPendingSync,
        scheduleSync,
        initSyncListeners,
        updateStatusEl
    };
})(typeof window !== 'undefined' ? window : globalThis);
