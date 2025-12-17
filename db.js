// Simple IndexedDB wrapper for this app
const DB_NAME = 'control-facturing';
// Bumped DB version to avoid "requested version is less than existing" errors
const DB_VERSION = 2;
const STORE_RECIPES = 'recipes';
const STORE_BATCHES = 'batches';
const STORE_COMPANIES = 'companies';

function createStoresIfNeeded(db){
  if(!db.objectStoreNames.contains(STORE_RECIPES)){
    db.createObjectStore(STORE_RECIPES, {keyPath:'id'});
  }
  if(!db.objectStoreNames.contains(STORE_BATCHES)){
    db.createObjectStore(STORE_BATCHES, {keyPath:'id'});
  }
  if(!db.objectStoreNames.contains(STORE_COMPANIES)){
    db.createObjectStore(STORE_COMPANIES, {keyPath:'id'});
  }
}

export function openDB(){
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = e => {
      const db = e.target.result;
      createStoresIfNeeded(db);
    };

    req.onsuccess = e => {
      let db = e.target.result;
      // If stores are missing (possible after an external deletion or older version),
      // close and reopen with a bumped version to create missing stores.
      const missing = [STORE_RECIPES, STORE_BATCHES, STORE_COMPANIES].some(s => !db.objectStoreNames.contains(s));
      if(!missing){
        return res(db);
      }
      // close and reopen with increased version to trigger onupgradeneeded
      try {
        db.close();
        const newVersion = Math.max(db.version + 1, DB_VERSION + 1);
        const req2 = indexedDB.open(DB_NAME, newVersion);
        req2.onupgradeneeded = ev => {
          const nd = ev.target.result;
          createStoresIfNeeded(nd);
        };
        req2.onsuccess = ev2 => res(ev2.target.result);
        req2.onerror = ev2 => rej(ev2.target.error);
      } catch (err) {
        rej(err);
      }
    };

    req.onerror = e => rej(e.target.error);
  });
}

export async function put(store, item){
  const db = await openDB();
  return new Promise((res,rej)=>{
    const tx = db.transaction(store,'readwrite');
    tx.objectStore(store).put(item);
    tx.oncomplete = ()=>res(item);
    tx.onerror = e=>rej(e.target.error);
  });
}

export async function getAll(store){
  const db = await openDB();
  return new Promise((res,rej)=>{
    const tx = db.transaction(store,'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = ()=>res(req.result);
    req.onerror = e=>rej(e.target.error);
  });
}

export async function del(store, key){
  const db = await openDB();
  return new Promise((res,rej)=>{
    const tx = db.transaction(store,'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = ()=>res();
    tx.onerror = e=>rej(e.target.error);
  });
}