/**
 * dropboxSync.js – Dropbox as the primary database
 *
 * Data lives in Dropbox as:
 *   /TurnéPlan/data/jobs.json
 *   /TurnéPlan/data/receipts.json
 *   /TurnéPlan/data/drives.json
 *
 * Strategy: load from Dropbox on mount, save to Dropbox on every mutation.
 * localStorage is a fallback cache for offline / fast first paint.
 */

const BASE = "/TurnéPlan/data";

async function dbxDownload(token, path) {
  const res = await fetch("https://content.dropboxapi.com/2/files/download", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Dropbox-API-Arg": JSON.stringify({ path }),
    },
  });
  if (res.status === 409) return null; // file not yet created
  if (!res.ok) throw new Error(`Dropbox download ${res.status}`);
  return res.json();
}

async function dbxUpload(token, path, data) {
  const res = await fetch("https://content.dropboxapi.com/2/files/upload", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": JSON.stringify({ path, mode: "overwrite", autorename: false, mute: true }),
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Dropbox upload ${res.status}`);
  return res.json();
}

export async function dbxUploadBinary(token, path, blob) {
  const res = await fetch("https://content.dropboxapi.com/2/files/upload", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": JSON.stringify({ path, mode: "overwrite", autorename: false, mute: true }),
    },
    body: blob,
  });
  if (!res.ok) throw new Error(`Dropbox upload ${res.status}`);
  return res.json();
}

export async function dbxGetTempLink(token, path) {
  const res = await fetch("https://api.dropboxapi.com/2/files/get_temporary_link", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path }),
  });
  if (!res.ok) throw new Error(`Dropbox link ${res.status}`);
  const data = await res.json();
  return data.link;
}

export async function loadAllFromDropbox(token) {
  const [jobs, receipts, drives] = await Promise.all([
    dbxDownload(token, `${BASE}/jobs.json`).catch(() => null),
    dbxDownload(token, `${BASE}/receipts.json`).catch(() => null),
    dbxDownload(token, `${BASE}/drives.json`).catch(() => null),
  ]);
  const out = {
    jobs:     Array.isArray(jobs)     ? jobs     : [],
    receipts: Array.isArray(receipts) ? receipts : [],
    drives:   Array.isArray(drives)   ? drives   : [],
  };
  try {
    localStorage.setItem("tp_jobs",     JSON.stringify(out.jobs));
    localStorage.setItem("tp_receipts", JSON.stringify(out.receipts));
    localStorage.setItem("tp_drives",   JSON.stringify(out.drives));
    localStorage.setItem("tp_sync",     Date.now().toString());
  } catch(_) {}
  return out;
}

export async function saveCollection(token, name, data) {
  if (token) {
    await dbxUpload(token, `${BASE}/${name}.json`, data);
  }
  try { localStorage.setItem(`tp_${name}`, JSON.stringify(data)); } catch(_) {}
}

export function loadFromCache() {
  const parse = (key, fb) => { try { return JSON.parse(localStorage.getItem(key)) ?? fb; } catch { return fb; } };
  return {
    jobs:     parse("tp_jobs",     []),
    receipts: parse("tp_receipts", []),
    drives:   parse("tp_drives",   []),
    lastSync: parse("tp_sync",     null),
  };
}

export function buildDropboxAuthUrl(clientId, redirectUri) {
  const state = Math.random().toString(36).slice(2);
  sessionStorage.setItem("dbx_state", state);
  const p = new URLSearchParams({ client_id: clientId, response_type: "token", redirect_uri: redirectUri, state, token_access_type: "legacy" });
  return `https://www.dropbox.com/oauth2/authorize?${p}`;
}

export function parseDropboxCallback() {
  const hash = window.location.hash;
  if (!hash) return null;
  const p = new URLSearchParams(hash.slice(1));
  const token = p.get("access_token");
  const state = p.get("state");
  if (token && state === sessionStorage.getItem("dbx_state")) {
    window.history.replaceState({}, document.title, window.location.pathname);
    return token;
  }
  return null;
}
