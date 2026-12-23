// Games and reviews, kept in this browser with IndexedDB.
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export class Library {
  constructor() { this.map = new Map(); this.db = null; this.error = ''; }
  async open() {
    try {
      const r = indexedDB.open('chess-analyser', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('games', { keyPath: 'id' });
      this.db = await done(r);
      for (const g of await done(this.db.transaction('games').objectStore('games').getAll())) this.map.set(g.id, g);
      navigator.storage?.persist?.();
    } catch { this.error = 'This browser is blocking storage, so games will be gone when you close the tab.'; }
  }
  tx(fn) {
    if (!this.db) return;
    try { const t = this.db.transaction('games', 'readwrite'); fn(t.objectStore('games')); t.onabort = () => { this.error = 'Storage is full. Delete some games to save more.'; }; }
    catch { this.error = 'Games could not be saved.'; }
  }
  has(id) { return this.map.has(id); }
  get(id) { return this.map.get(id); }
  put(...gs) { for (const g of gs) this.map.set(g.id, g); this.tx(s => gs.forEach(g => s.put(g))); }
  del(id) { this.map.delete(id); this.tx(s => s.delete(id)); }
  clear() { this.map.clear(); this.tx(s => s.clear()); }
}
