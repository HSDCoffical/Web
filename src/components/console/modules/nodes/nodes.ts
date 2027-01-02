
export const initNodesPage = () => {
  const page = document.querySelector<HTMLElement>('[data-nodes-page]');

  if (!page || page.dataset.initialized === 'true') return;

  page.dataset.initialized = 'true';

  const tableBody = page.querySelector<HTMLTableSectionElement>('#nodes-table-body');
  const loading = page.querySelector<HTMLElement>('#nodes-loading');
  const empty = page.querySelector<HTMLElement>('#nodes-empty');
  const tableWrap = page.querySelector<HTMLElement>('#nodes-table-wrap');
  const errorBox = page.querySelector<HTMLElement>('#nodes-error');

  let currentDeleteId: string | null = null;

  const apiRequest = async (url: string, options: RequestInit = {}) => {
    const response = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    let result: any;

    try {
      result = await response.json();
    } catch {
      throw new Error('服务器返回了无效数据');
    }

    if (!response.ok || result.success === false) {
      throw new Error(result.message || `请求失败：${response.status}`);
    }

    return result;
  };

  const escapeHTML = (value: unknown) => {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[char] || char);
  };

  const setText = (id: string, value: unknown) => {
    const element = page.querySelector<HTMLElement>(`#${id}`);
    if (element) element.textContent = String(value ?? '');
  };

  const formatTime = (timestamp: unknown) => {
    if (!timestamp) return '暂无记录';

    let date: Date;

    if (
      typeof timestamp === 'number' ||
      /^\d+$/.test(String(timestamp))
    ) {
      let value = Number(timestamp);

      if (value < 100000000000) {
        value *= 1000;
      }

      date = new Date(value);
    } else {
      date = new Date(String(timestamp));
    }

    if (Number.isNaN(date.getTime())) return '未知时间';

    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const copyText = async (value: unknown) => {
    const text = String(value ?? '');

    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const textarea = document.createElement('textarea');

      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';

      document.body.appendChild(textarea);
      textarea.select();

      let success = false;

      try {
        success = document.execCommand('copy');
      } catch {
        success = false;
      }

      textarea.remove();

      return success;
    }
  };

  const showElement = (id: string) => {
    const element = page.querySelector<HTMLElement>(`#${id}`);
    if (element) element.hidden = false;
  };

  const hideElement = (id: string) => {
    const element = page.querySelector<HTMLElement>(`#${id}`);
    if (element) element.hidden = true;
  };

  const setError = (message: string) => {
    if (!errorBox) return;

    if (message) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    } else {
      errorBox.textContent = '';
      errorBox.hidden = true;
    }
  };

  type NodeItem = {
    id: string;
    name?: string;
    platform?: string;
    online?: boolean;
    last_seen_at?: unknown;
    lastSeenAt?: unknown;
  };

  const renderNodes = (nodes: NodeItem[]) => {
    if (!tableBody) return;

    if (!Array.isArray(nodes) || nodes.length === 0) {
      tableBody.innerHTML = '';

      if (tableWrap) tableWrap.hidden = true;
      if (empty) empty.hidden = false;

      return;
    }

    if (empty) empty.hidden = true;
    if (tableWrap) tableWrap.hidden = false;

    tableBody.innerHTML = nodes.map((node) => {
      const id = escapeHTML(node.id);
      const name = escapeHTML(node.name || '未命名节点');
      const platform = escapeHTML(node.platform || '未知平台');
      const online = Boolean(node.online);
      const lastSeen = formatTime(node.last_seen_at ?? node.lastSeenAt);

      return `
        <tr>
          <td>
            <div class="nodes-name-cell">
              <span class="nodes-device-icon">⌘</span>
              <span>
                <strong>${name}</strong>
                <small>${id}</small>
              </span>
            </div>
          </td>
          <td>${platform}</td>
          <td>
            <span class="nodes-status ${online ? 'is-online' : 'is-offline'}">
              <span></span>
              ${online ? '在线' : '离线'}
            </span>
          </td>
          <td>${escapeHTML(lastSeen)}</td>
          <td>
            <div class="nodes-row-actions">
              <button
                type="button"
                class="nodes-action-btn"
                data-node-detail="${id}"
              >详情</button>
              <button
                type="button"
                class="nodes-action-btn is-danger"
                data-node-delete="${id}"
                data-node-name="${name}"
              >删除</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  };

  const loadNodes = async () => {
    setError('');

    if (loading) loading.hidden = false;
    if (empty) empty.hidden = true;
    if (tableWrap) tableWrap.hidden = true;

    try {
      const result = await apiRequest('/api/nodes/list');
      const data = result.data || {};

      const nodes: NodeItem[] = Array.isArray(data.nodes)
        ? data.nodes
        : [];

      const statistics = data.statistics || {};

      const total = Number(statistics.total ?? nodes.length);

      const online = Number(
        statistics.online ??
        nodes.filter((node) => Boolean(node.online)).length
      );

      const offline = Number(
        statistics.offline ??
        Math.max(0, total - online)
      );

      setText('nodes-total', total);
      setText('nodes-online', online);
      setText('nodes-offline', offline);

      renderNodes(nodes);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : '节点列表加载失败'
      );

      if (empty) empty.hidden = true;
      if (tableWrap) tableWrap.hidden = true;
    } finally {
      if (loading) loading.hidden = true;
    }
  };

  const openCreateModal = () => {
    const form = page.querySelector<HTMLFormElement>('#node-register-form');
    const result = page.querySelector<HTMLElement>('#node-token-result');
    const error = page.querySelector<HTMLElement>('#node-register-error');
    const submit = page.querySelector<HTMLButtonElement>('#node-register-submit');

    if (form) {
      form.reset();
      form.hidden = false;
    }

    if (result) result.hidden = true;

    if (error) {
      error.hidden = true;
      error.textContent = '';
    }

    if (submit) {
      submit.disabled = false;
      submit.textContent = '创建节点';
    }

    showElement('node-create-modal');
  };

  const closeCreateModal = () => {
    hideElement('node-create-modal');
  };

  const openDeleteModal = (id: string, name: string) => {
    currentDeleteId = id;

    setText('node-delete-name', name || id);
    setText('node-delete-error', '');

    showElement('node-delete-modal');
  };

  const closeDeleteModal = () => {
    currentDeleteId = null;
    hideElement('node-delete-modal');
  };

  const openDetailModal = async (id: string) => {
    const content = page.querySelector<HTMLElement>('#node-detail-content');

    if (content) {
      content.innerHTML = '<div class="nodes-detail-loading">正在加载节点信息...</div>';
    }

    showElement('node-detail-modal');

    try {
      const result = await apiRequest(
        `/api/nodes/${encodeURIComponent(id)}`
      );

      const data = result.data || {};
      const node = data.node || {};
      const owner = data.owner || {};

      if (content) {
        content.innerHTML = `
          <div class="nodes-detail-grid">
            <div class="nodes-detail-item">
              <span>节点名称</span>
              <strong>${escapeHTML(node.name || '未命名节点')}</strong>
            </div>

            <div class="nodes-detail-item">
              <span>运行平台</span>
              <strong>${escapeHTML(node.platform || '未知')}</strong>
            </div>

            <div class="nodes-detail-item">
              <span>运行状态</span>
              <strong class="${node.online ? 'nodes-text-online' : 'nodes-text-offline'}">
                ${node.online ? '在线' : '离线'}
              </strong>
            </div>

            <div class="nodes-detail-item">
              <span>创建时间</span>
              <strong>${escapeHTML(formatTime(node.created_at ?? node.createdAt))}</strong>
            </div>

            <div class="nodes-detail-item">
              <span>最后心跳</span>
              <strong>${escapeHTML(formatTime(node.last_seen_at ?? node.lastSeenAt))}</strong>
            </div>

            <div class="nodes-detail-item">
              <span>所属用户</span>
              <strong>${escapeHTML(owner.username || owner.email || owner.id || '当前账户')}</strong>
            </div>

            <div class="nodes-detail-item nodes-detail-full">
              <span>节点 ID</span>
              <strong class="nodes-mono">${escapeHTML(node.id || id)}</strong>
            </div>
          </div>
        `;
      }
    } catch (error) {
      if (content) {
        const message = error instanceof Error
          ? error.message
          : '节点详情加载失败';

        content.innerHTML = `
          <div class="nodes-inline-error">${escapeHTML(message)}</div>
        `;
      }
    }
  };

  // 创建节点
  const registerForm = page.querySelector<HTMLFormElement>('#node-register-form');

  registerForm?.addEventListener('submit', async (event) => {
    event.preventDefault();

    const nameInput = page.querySelector<HTMLInputElement>('#node-name');
    const platformInput = page.querySelector<HTMLSelectElement>('#node-platform');
    const registerError = page.querySelector<HTMLElement>('#node-register-error');
    const submit = page.querySelector<HTMLButtonElement>('#node-register-submit');

    const name = nameInput?.value.trim() || '';
    const platform = platformInput?.value || '';

    if (registerError) {
      registerError.hidden = true;
      registerError.textContent = '';
    }

    if (!name || !platform) {
      if (registerError) {
        registerError.textContent = '请填写节点名称并选择运行平台。';
        registerError.hidden = false;
      }

      return;
    }

    if (submit) {
      submit.disabled = true;
      submit.textContent = '正在创建...';
    }

    try {
      const result = await apiRequest('/api/nodes/register', {
        method: 'POST',
        body: JSON.stringify({ name, platform }),
      });

      const credentials = result.data?.credentials || {};

      const nodeId = credentials.nodeId ||
        credentials.node_id ||
        '';

      const token = credentials.token || '';

      if (!nodeId || !token) {
        throw new Error(
          '节点创建成功，但服务器没有返回完整凭据，请检查接口返回。'
        );
      }

      setText('node-created-id', nodeId);
      setText('node-created-token', token);

      registerForm.hidden = true;
      showElement('node-token-result');

      await loadNodes();
    } catch (error) {
      if (registerError) {
        registerError.textContent = error instanceof Error
          ? error.message
          : '节点创建失败';

        registerError.hidden = false;
      }
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = '创建节点';
      }
    }
  });

  // 复制、详情、删除及弹窗关闭
  page.addEventListener('click', async (event) => {
    const target = event.target;

    if (!(target instanceof Element)) return;

    const copyButton = target.closest<HTMLElement>('[data-copy-node]');

    if (copyButton) {
      const type = copyButton.dataset.copyNode;

      const targetId = type === 'id'
        ? 'node-created-id'
        : 'node-created-token';

      const targetElement = page.querySelector<HTMLElement>(`#${targetId}`);

      const success = await copyText(targetElement?.textContent || '');

      const originalText = copyButton.textContent || '复制';

      copyButton.textContent = success
        ? '已复制'
        : '复制失败';

      window.setTimeout(() => {
        copyButton.textContent = originalText;
      }, 1500);

      return;
    }

    const detailButton = target.closest<HTMLElement>('[data-node-detail]');

    if (detailButton) {
      const id = detailButton.dataset.nodeDetail;

      if (id) openDetailModal(id);

      return;
    }

    const deleteButton = target.closest<HTMLElement>('[data-node-delete]');

    if (deleteButton) {
      const id = deleteButton.dataset.nodeDelete || '';
      const name = deleteButton.dataset.nodeName || '';

      openDeleteModal(id, name);

      return;
    }

    if (target.closest('[data-close-node-modal]')) {
      closeCreateModal();
      return;
    }

    if (target.closest('[data-close-detail]')) {
      hideElement('node-detail-modal');
      return;
    }

    if (target.closest('[data-close-delete]')) {
      closeDeleteModal();
      return;
    }
  });

  // 创建节点入口
  page.querySelector('#node-create-open')
    ?.addEventListener('click', openCreateModal);

  page.querySelector('#node-create-empty')
    ?.addEventListener('click', openCreateModal);

  // 创建完成
  page.querySelector('#node-token-finish')
    ?.addEventListener('click', () => {
      closeCreateModal();
      loadNodes();
    });

  // 删除节点
  page.querySelector('#node-delete-confirm')
    ?.addEventListener('click', async () => {
      if (!currentDeleteId) return;

      const button = page.querySelector<HTMLButtonElement>('#node-delete-confirm');
      const error = page.querySelector<HTMLElement>('#node-delete-error');

      if (button) {
        button.disabled = true;
        button.textContent = '正在删除...';
      }

      if (error) {
        error.textContent = '';
      }

      try {
        await apiRequest(
          `/api/nodes/${encodeURIComponent(currentDeleteId)}`,
          { method: 'DELETE' }
        );

        closeDeleteModal();
        await loadNodes();
      } catch (requestError) {
        if (error) {
          error.textContent = requestError instanceof Error
            ? requestError.message
            : '删除失败';
        }
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = '确认删除';
        }
      }
    });

  // 刷新节点列表
  page.querySelector('#nodes-refresh')
    ?.addEventListener('click', loadNodes);

  // ESC 关闭弹窗
  page.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;

    closeCreateModal();
    closeDeleteModal();
    hideElement('node-detail-modal');
  });

  loadNodes();
};
