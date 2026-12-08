// 只清当前测试浏览器自己的消息缓存，保留登录/草稿。
// 先卸载聊天，避免正在运行的同步在清理后马上写回。
export async function coldMessageCache(page, base) {
  await page.goto(`${base}/health`)
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('chujian-cache-v1', 1)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('conversations')) { db.close(); resolve(); return }
      const tx = db.transaction('conversations', 'readwrite')
      tx.objectStore('conversations').clear()
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.goto(base)
}
