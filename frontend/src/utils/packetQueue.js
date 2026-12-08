function openQueue() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('geohex-edge-queue', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('packets', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function operation(mode, action) {
  const database = await openQueue();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('packets', mode);
      const request = action(transaction.objectStore('packets'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function queuePacket(owner, packet) {
  return operation('readwrite', (store) => store.put({ key: `${owner}:${packet.id}`, owner, packet }));
}

export async function pendingPackets(owner) {
  return (await operation('readonly', (store) => store.getAll())).filter((item) => item.owner === owner);
}

export function removePacket(key) {
  return operation('readwrite', (store) => store.delete(key));
}
