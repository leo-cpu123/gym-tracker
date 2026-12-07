/*
 * db.js – kleine Hilfsschicht für IndexedDB.
 * Alle Daten bleiben lokal im Browser des iPhones. Es gibt keinen Server.
 *
 * Datenbank "gym-tracker" mit drei Tabellen ("Object Stores"):
 *   days      – Trainingstage inkl. ihrer Übungen   { id, name, order, exercises: [...] }
 *   sessions  – gespeicherte Trainings               { id, dayId, date, createdAt, entries: [...] }
 *   meta      – Einstellungen, z. B. letzte Sicherung { key, value }
 */
const DB = (() => {
  const NAME = 'gym-tracker';
  const VERSION = 1;
  let dbPromise = null;

  // Datenbank öffnen (und beim ersten Mal die Tabellen anlegen)
  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(NAME, VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('days')) db.createObjectStore('days', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  // Wandelt eine IndexedDB-Anfrage in ein Promise um
  function asPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // Führt Schreibvorgänge in einer Transaktion aus; fertig, wenn alles gespeichert ist
  async function write(stores, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      fn(tx);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    async getAll(store) {
      const db = await open();
      return asPromise(db.transaction(store).objectStore(store).getAll());
    },
    async get(store, key) {
      const db = await open();
      return asPromise(db.transaction(store).objectStore(store).get(key));
    },
    put(store, obj) {
      return write([store], tx => tx.objectStore(store).put(obj));
    },
    remove(store, key) {
      return write([store], tx => tx.objectStore(store).delete(key));
    },
    // Löscht einen Tag und alle Trainings dieses Tages in einem Schritt
    removeDay(dayId, sessionIds) {
      return write(['days', 'sessions'], tx => {
        tx.objectStore('days').delete(dayId);
        sessionIds.forEach(id => tx.objectStore('sessions').delete(id));
      });
    },
    // Import einer Sicherung. replace = true löscht vorher alle Tage und Trainings.
    importData(days, sessions, replace) {
      return write(['days', 'sessions'], tx => {
        const d = tx.objectStore('days');
        const s = tx.objectStore('sessions');
        if (replace) { d.clear(); s.clear(); }
        days.forEach(x => d.put(x));
        sessions.forEach(x => s.put(x));
      });
    }
  };
})();
