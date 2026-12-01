import { Capacitor } from '@capacitor/core';

// Bump the key's version whenever the default server changes, so old saved addresses (e.g. localhost) are dropped.
const SERVER_KEY = 'aasiom.server.v2';
export const DEFAULT_SERVER = 'https://aasiom-table.onrender.com';
const TOKEN_KEY = 'aasiom.token';

export const isNative = Capacitor.isNativePlatform();
export const isDesktop = typeof window !== 'undefined' && Boolean(window.aasiomDesktop);

export function getServer() {
  return (localStorage.getItem(SERVER_KEY) || import.meta.env.VITE_SERVER_URL || DEFAULT_SERVER).replace(/\/+$/, '');
}
export function setServer(url) {
  localStorage.setItem(SERVER_KEY, url.trim().replace(/\/+$/, ''));
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

let unauthorizedHandler = () => {};
export const onUnauthorized = (fn) => (unauthorizedHandler = fn);

export async function api(path, { method = 'GET', body, form, raw } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`${getServer()}/api${path}`, { method, headers, body: payload });
  } catch {
    const err = new Error(`Can't reach the server at ${getServer()}. Check the server address and your connection.`);
    err.status = 0;
    throw err;
  }
  // Only a real 401 (bad/expired token, deactivated account) signs the user out.
  if (res.status === 401 && path !== '/auth/login') unauthorizedHandler();
  if (raw) {
    if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || res.statusText), { status: res.status });
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

export async function fetchDocBlob(doc) {
  const res = await api(`/documents/${doc.id}/download`, { raw: true });
  return res.blob();
}

/** Saves a shared document to the device. On phones it's written to app storage and handed to the share sheet. */
export async function downloadDoc(doc) {
  const blob = await fetchDocBlob(doc);
  if (isNative) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const saved = await Filesystem.writeFile({
      path: `Aasiom/${Date.now()}-${doc.name}`,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({ title: doc.name, url: saved.uri, dialogTitle: 'Save or open document' });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = doc.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function saveTextFile(name, text) {
  await downloadBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }));
}

async function downloadBlob(name, blob) {
  if (isNative) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const saved = await Filesystem.writeFile({ path: `Aasiom/${name}`, data: await blobToBase64(blob), directory: Directory.Cache, recursive: true });
    await Share.share({ title: name, url: saved.uri });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
