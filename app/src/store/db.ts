// IndexedDB への保存（すべて端末の中だけに保存し、外部へは送らない）

const DB_NAME = 'saiten'
const VERSION = 1

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
    }
    req.onsuccess = () => {
      // すべて消すとき（deleteDatabase）は、開いているつながりを閉じて、消すのを待たせない
      req.result.onversionchange = () => req.result.close()
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
}

let dbPromise: Promise<IDBDatabase> | null = null
/** すべて消したあとは、読み込み直すまで書き込まない（自動保存で、消したデータが戻らないように） */
let stopped = false
export function stopDb() { stopped = true }
export const isDbStopped = () => stopped
const db = () => (stopped ? Promise.reject(new Error('データを消したので、保存しません')) : (dbPromise ??= open()))

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(d => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode)
    const req = fn(t.objectStore(store))
    t.oncomplete = () => resolve(req ? req.result : (undefined as T))
    t.onerror = () => reject(t.error)
  }))
}

export const kvGet = <T>(key: string) => tx<T | undefined>('kv', 'readonly', s => s.get(key))
export const kvSet = (key: string, value: unknown) => tx('kv', 'readwrite', s => { s.put(value, key) })
export const kvDelete = (key: string) => tx('kv', 'readwrite', s => { s.delete(key) })

export const blobGet = (key: string) => tx<Blob | undefined>('blobs', 'readonly', s => s.get(key))

/** 名前が prefix で始まる画像をまとめて読む（1回の問い合わせで、ほかの名前の画像は読まない） */
export const blobGetPrefix = (prefixes: string[]) => db().then(d => new Promise<[string, Blob][]>((resolve, reject) => {
  const out: [string, Blob][] = []
  const t = d.transaction('blobs', 'readonly')
  const store = t.objectStore('blobs')
  for (const pre of prefixes) {
    const req = store.openCursor(IDBKeyRange.bound(pre, pre + '\uffff'))
    req.onsuccess = () => {
      const c = req.result
      if (c) { out.push([String(c.key), c.value as Blob]); c.continue() }
    }
  }
  t.oncomplete = () => resolve(out)
  t.onerror = () => reject(t.error)
}))

export const blobGetAll = () => db().then(d => new Promise<Map<string, Blob>>((resolve, reject) => {
  const map = new Map<string, Blob>()
  const t = d.transaction('blobs', 'readonly')
  const req = t.objectStore('blobs').openCursor()
  req.onsuccess = () => {
    const c = req.result
    if (c) { map.set(String(c.key), c.value as Blob); c.continue() }
  }
  t.oncomplete = () => resolve(map)
  t.onerror = () => reject(t.error)
}))

export const blobPutMany = (entries: [string, Blob][]) =>
  tx('blobs', 'readwrite', s => { for (const [k, v] of entries) s.put(v, k) })

export const blobClear = () => tx('blobs', 'readwrite', s => { s.clear() })

export const blobDeleteMany = (keys: string[]) =>
  tx('blobs', 'readwrite', s => { for (const k of keys) s.delete(k) })
