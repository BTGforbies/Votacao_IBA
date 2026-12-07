import { config } from './config.js';

let adminToken = '';
export function setAdminToken(token) { adminToken = typeof token === 'string' ? token : ''; }

export function apiFetch(path, options = {}) {
  if (!path.startsWith('/api/')) throw new Error('Rota de serviço inválida.');
  const base = config.apiBase ? config.apiBase.replace(/\/$/, '') : '.';
  const headers = new Headers(options.headers || {});
  if (path.startsWith('/api/admin/') && adminToken) headers.set('Authorization', `Bearer ${adminToken}`);
  return fetch(base + path, { ...options, headers, credentials: config.apiBase ? 'omit' : 'same-origin' });
}
