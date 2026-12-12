import { reactive } from 'vue';

export const toasts = reactive([]);
let seq = 0;

export function dismissToast(id) {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

export function toast(message, { type = 'info', timeout = 3500, action } = {}) {
  const item = { id: ++seq, message, type, action };
  toasts.push(item);
  if (toasts.length > 4) toasts.shift();
  if (timeout) setTimeout(() => dismissToast(item.id), timeout);
  return item.id;
}

export const toastSuccess = (message) => toast(message, { type: 'success' });

export function toastError(err, fallback = '出错了') {
  const message = typeof err === 'string' ? err : err?.message || fallback;
  return toast(message, { type: 'error', timeout: 7000 });
}
