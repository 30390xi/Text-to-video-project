import { onBeforeUnmount, ref, watch } from 'vue';
import { api } from './api.js';

/**
 * 订阅一个项目：先拉一次，再通过 SSE 接收实时快照（每个镜头的进度都会推过来）。
 * replace() 用于接口返回最新项目后立即刷新界面。
 */
export function useProject(idRef) {
  const project = ref(null);
  const notFound = ref(false);
  const live = ref(false);
  let source = null;
  let retryTimer = null;
  let pollTimer = null;

  function close() {
    source?.close();
    source = null;
    clearTimeout(retryTimer);
    clearInterval(pollTimer);
    live.value = false;
  }

  /** 不支持 SSE 的环境（或被代理拦截）退回轮询。 */
  function poll(id) {
    pollTimer = setInterval(async () => {
      if (idRef.value !== id) return;
      try {
        project.value = await api.get(`/projects/${id}`);
      } catch (err) {
        if (err.status === 404) {
          notFound.value = true;
          close();
        }
      }
    }, 2000);
  }

  function connect(id) {
    close();
    if (typeof EventSource === 'undefined') {
      poll(id);
      return;
    }
    source = new EventSource(`/api/projects/${id}/events`);
    source.addEventListener('project', (e) => {
      const data = JSON.parse(e.data);
      if (data.id === idRef.value) project.value = data;
      live.value = true;
    });
    source.addEventListener('removed', () => {
      notFound.value = true;
      close();
    });
    source.onerror = () => {
      live.value = false;
      // 浏览器会自动重连；如果连接被彻底关闭，稍后手动重连
      if (source?.readyState === EventSource.CLOSED) {
        retryTimer = setTimeout(() => idRef.value === id && connect(id), 3000);
      }
    };
  }

  async function open(id) {
    close();
    notFound.value = false;
    project.value = null;
    if (!id) return;
    try {
      project.value = await api.get(`/projects/${id}`);
      connect(id);
    } catch (err) {
      if (err.status === 404) notFound.value = true;
      else throw err;
    }
  }

  function replace(data) {
    if (data?.id === idRef.value) project.value = data;
  }

  watch(idRef, (id) => open(id), { immediate: true });
  onBeforeUnmount(close);

  return { project, notFound, live, replace, reload: () => open(idRef.value) };
}

/** 每秒跳一次的"现在"，用于显示已等待时长。 */
export function useNow(interval = 1000) {
  const now = ref(Date.now());
  const timer = setInterval(() => {
    now.value = Date.now();
  }, interval);
  onBeforeUnmount(() => clearInterval(timer));
  return now;
}
