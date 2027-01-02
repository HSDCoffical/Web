
type NodeItem = {
  id: string;
  name?: string;
  platform?: string; 
  status?: string;
};

type ModelItem = {
  id: string;
  node_id: string;
  model_id: string;
  model_name: string;
  runtime: string;
  model_version?: string;
  status: string;
  last_reported_at?: number | null;
  node_name?: string;
  node_platform?: string;
};

export const initNodeModels = () => {
  const page = document.querySelector<HTMLElement>(
    '[data-node-models-page]'
  );

  if (!page || page.dataset.initialized === 'true') return;
  page.dataset.initialized = 'true';

  const get = <T extends HTMLElement>(id: string) =>
    page.querySelector<T>(`#${id}`);

  const list = get<HTMLDivElement>('nm-list');
  const loading = get<HTMLDivElement>('nm-loading');
  const empty = get<HTMLDivElement>('nm-empty');
  const errorBox = get<HTMLDivElement>('nm-error');
  const modal = get<HTMLDivElement>('nm-modal');
  const form = get<HTMLFormElement>('nm-form');
  const nodeSelect = get<HTMLSelectElement>('nm-node');
  const submitButton = get<HTMLButtonElement>('nm-submit');
  const formError = get<HTMLDivElement>('nm-form-error');

  if (
    !list || !loading || !empty || !errorBox ||
    !modal || !form || !nodeSelect || !submitButton || !formError
  ) {
    return;
  }

  let nodes: NodeItem[] = [];
  let models: ModelItem[] = [];

  const api = async (
    url: string,
    options: RequestInit = {}
  ): Promise<any> => {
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
      throw new Error(
        result.message || `请求失败：${response.status}`
      );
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

  const setError = (message: string) => {
    errorBox.textContent = message;
    errorBox.hidden = !message;
  };

  const setFormError = (message: string) => {
    formError.textContent = message;
    formError.hidden = !message;
  };

  const runtimeNames: Record<string, string> = {
    ollama: 'Ollama',
    vllm: 'vLLM',
    'lm-studio': 'LM Studio',
    llamacpp: 'llama.cpp',
    transformers: 'Transformers',
    other: '其他',
  };

  const statusNames: Record<string, string> = {
    unreported: '待上报',
    running: '运行中',
    stopped: '已停止',
    error: '运行异常',
  };

  const formatTime = (value?: number | null) => {
    if (!value) return '暂无上报记录';

    const date = new Date(
      value < 100000000000 ? value * 1000 : value
    );

    if (Number.isNaN(date.getTime())) return '未知时间';

    return date.toLocaleString('zh-CN');
  };

  const render = () => {
    get<HTMLElement>('nm-total')!.textContent =
      String(models.length);

    get<HTMLElement>('nm-running')!.textContent =
      String(models.filter(item => item.status === 'running').length);

    get<HTMLElement>('nm-pending')!.textContent =
      String(models.filter(item => item.status === 'unreported').length);

    empty.hidden = models.length !== 0;

    if (!models.length) {
      list.innerHTML = '';
      return;
    }

    list.innerHTML = models.map(model => {
      const status = statusNames[model.status] || '未知状态';
      const runtime = runtimeNames[model.runtime] || model.runtime;

      return `
        <article class="nm-model-card">
          <div class="nm-model-main">
            <div class="nm-model-title">
              <strong>${escapeHTML(model.model_name)}</strong>
              <span class="nm-status nm-status-${escapeHTML(model.status)}">
                ${escapeHTML(status)}
              </span>
            </div>

            <div class="nm-model-id">
              ${escapeHTML(model.model_id)}
            </div>

            <div class="nm-model-meta">
              <span>节点：${escapeHTML(model.node_name || model.node_id)}</span>
              <span>平台：${escapeHTML(model.node_platform || '未知')}</span>
              <span>运行环境：${escapeHTML(runtime)}</span>
              <span>版本：${escapeHTML(model.model_version || '未填写')}</span>
            </div>

            <div class="nm-model-time">
              最近状态上报：${escapeHTML(formatTime(model.last_reported_at))}
            </div>
          </div>

          <div class="nm-model-actions">
            <button
              type="button"
              class="nm-delete"
              data-delete-model="${escapeHTML(model.id)}"
            >删除登记</button>
          </div>
        </article>
      `;
    }).join('');
  };

  const loadNodes = async () => {
    const result = await api('/api/nodes/list');
    const data = result.data || {};

    nodes = Array.isArray(data.nodes) ? data.nodes : [];

    const previousValue = nodeSelect.value;

    nodeSelect.innerHTML = `
      <option value="">请选择部署节点</option>
      ${nodes.map(node => `
        <option value="${escapeHTML(node.id)}">
          ${escapeHTML(node.name || node.id)}
          (${node.status === 'online' ? '在线' : '离线'})
        </option>
      `).join('')}
    `;

    if (nodes.some(node => node.id === previousValue)) {
      nodeSelect.value = previousValue;
    }
  };

  const loadModels = async () => {
    setError('');
    loading.hidden = false;
    empty.hidden = true;
    list.innerHTML = '';

    try {
      const result = await api('/api/nodes/models');
      models = Array.isArray(result.data?.models)
        ? result.data.models
        : [];

      render();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '模型列表加载失败'
      );
    } finally {
      loading.hidden = true;
    }
  };

  const refresh = async () => {
    try {
      await Promise.all([loadNodes(), loadModels()]);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '数据加载失败'
      );
    }
  };

  const openModal = async () => {
    form.reset();
    setFormError('');
    modal.hidden = false;

    try {
      await loadNodes();

      if (nodes.length === 0) {
        setFormError('你还没有注册部署节点，请先注册节点。');
      }
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : '节点列表加载失败'
      );
    }
  };

  const closeModal = () => {
    modal.hidden = true;
    setFormError('');
  };

  get<HTMLButtonElement>('nm-create')?.addEventListener(
    'click',
    openModal
  );

  get<HTMLButtonElement>('nm-refresh')?.addEventListener(
    'click',
    refresh
  );

  page.addEventListener('click', async event => {
    const target = event.target;

    if (!(target instanceof Element)) return;

    if (target.closest('[data-nm-close]')) {
      closeModal();
      return;
    }

    const deleteButton = target.closest<HTMLButtonElement>(
      '[data-delete-model]'
    );

    if (!deleteButton) return;

    const id = deleteButton.dataset.deleteModel;
    if (!id) return;

    if (!window.confirm('确定删除这个模型登记吗？')) return;

    deleteButton.disabled = true;
    deleteButton.textContent = '正在删除...';

    try {
      await api(
        `/api/nodes/models/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );

      await loadModels();
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : '删除失败'
      );

      deleteButton.disabled = false;
      deleteButton.textContent = '删除登记';
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    setFormError('');

    const nodeId = nodeSelect.value;
    const modelName =
      get<HTMLInputElement>('nm-name')?.value.trim() || '';
    const modelId =
      get<HTMLInputElement>('nm-id')?.value.trim() || '';
    const runtime =
      get<HTMLSelectElement>('nm-runtime')?.value || 'other';
    const modelVersion =
      get<HTMLInputElement>('nm-version')?.value.trim() || '';

    if (!nodeId) {
      setFormError('请先选择部署节点。');
      return;
    }

    if (!modelName || !modelId) {
      setFormError('模型名称和模型 ID 都不能为空。');
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = '正在登记...';

    try {
      await api('/api/nodes/models', {
        method: 'POST',
        body: JSON.stringify({
          nodeId,
          modelName,
          modelId,
          runtime,
          modelVersion,
        }),
      });

      closeModal();
      await loadModels();
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : '模型登记失败'
      );
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = '确认登记';
    }
  });

  refresh();
};
