/**
 * Pluggable cloud sync — replace pushChanges with your API (REST, Firebase, etc.).
 * Default stub: logs and succeeds so local rows can be marked synced when online.
 */
(function (global) {
    /**
     * @param {Array<Object>} lines - records from IndexedDB (pending sync)
     * @returns {Promise<{ ok: boolean }>}
     */
    async function pushChanges(lines) {
        if (!lines.length) return { ok: true };
        console.info('[OkzimSync] stub push', lines.length, 'line(s). Replace OkzimSyncAdapter.pushChanges in sync-adapter.js');
        return { ok: true };
    }

    global.OkzimSyncAdapter = { pushChanges };
})(typeof window !== 'undefined' ? window : globalThis);
