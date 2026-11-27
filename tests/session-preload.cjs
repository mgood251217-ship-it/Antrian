// Keep session smoke tests isolated from the running application's API and dialogs.
window.alert = () => {};
window.fetch = async url => ({ json: async () => {
  const route = new URL(url).pathname;
  if (route === '/api/laporan/harian') return { success: true, ringkasan: {}, per_jenis: [], per_loket: [] };
  if (route === '/api/pengaturan_tema') return { success: true, data: null };
  return { success: true, data: [] };
} });
