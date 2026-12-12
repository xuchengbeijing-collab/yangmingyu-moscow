// ================= 店主专用：统一模板 AI 模型与多 API 网关管理（画笔风） =================
let aiProvidersList = [];
let editingAiProviderId = null;

const GEMINI_DEFAULT_URL = "https://generativelanguage.googleapis.com/v1beta";
const OPENAI_DEFAULT_URL = "https://api.openai.com/v1/chat/completions";

const AI_PROVIDER_PRESETS = {
  groq: {
    name: "Groq（免费高速）",
    provider_type: "openai_compatible",
    base_url: "https://api.groq.com/openai/v1/chat/completions",
    secret_hint: "GROQ_API_KEY",
    text_model: "auto",
    vision_model: "qwen/qwen3.8-27b",
    audio_supported: true,
    vision_supported: true
  },
  gemini: {
    name: "Google Gemini",
    provider_type: "gemini",
    base_url: GEMINI_DEFAULT_URL,
    secret_hint: "GEMINI_API_KEY",
    text_model: "auto",
    vision_model: "auto",
    audio_supported: true,
    vision_supported: true
  },
  zhipu: {
    name: "智谱 GLM",
    provider_type: "openai_compatible",
    base_url: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    secret_hint: "ZHIPU_API_KEY",
    text_model: "auto",
    vision_model: "auto",
    audio_supported: false,
    vision_supported: true
  },
  dashscope: {
    name: "阿里云百炼 Qwen",
    provider_type: "openai_compatible",
    base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    secret_hint: "DASHSCOPE_API_KEY",
    text_model: "auto",
    vision_model: "auto",
    audio_supported: false,
    vision_supported: true
  },
  deepseek: {
    name: "DeepSeek",
    provider_type: "openai_compatible",
    base_url: "https://api.deepseek.com/chat/completions",
    secret_hint: "DEEPSEEK_API_KEY",
    text_model: "auto",
    vision_model: "none",
    audio_supported: false,
    vision_supported: false
  },
  openrouter: {
    name: "OpenRouter",
    provider_type: "openai_compatible",
    base_url: "https://openrouter.ai/api/v1/chat/completions",
    secret_hint: "OPENROUTER_API_KEY",
    text_model: "auto",
    vision_model: "auto",
    audio_supported: false,
    vision_supported: true
  },
  custom: {
    name: "",
    provider_type: "openai_compatible",
    base_url: OPENAI_DEFAULT_URL,
    secret_hint: "",
    text_model: "auto",
    vision_model: "auto",
    audio_supported: false,
    vision_supported: false
  }
};

function maskAiKey(k, hint) {
  const s = String(k || "").trim();
  if (s) {
    if (s.length <= 8) return "已填独立 Key (••••)";
    return `已填 Key (${s.slice(0, 4)}•••${s.slice(-4)})`;
  }
  return hint ? `复用云端 Secret (${hint})` : "未填写 Key";
}

async function loadAiProvidersAdmin() {
  const container = document.getElementById("aiProvidersList");
  if (!container) return;
  if (typeof isOwner === "function" && !isOwner()) {
    container.innerHTML = `<div class="ai-sketch-card off">仅店主账号可查看与管理 AI 接口配置。</div>`;
    return;
  }
  container.innerHTML = `<div style="font-size:13px;color:#786452;padding:10px 0;">正在读取 AI 接口配置...</div>`;

  try {
    const res = await authFetch(`${SUPABASE_URL}/ai_providers?select=*&order=sort_order.asc,created_at.asc`, {
      headers: HEADERS
    });
    if (res.status === 404) {
      container.innerHTML = `
        <div class="ai-sketch-card" style="background:#FFFBEB;border-style:dashed;">
          <div style="font-weight:800;color:#92400E;margin-bottom:6px;">${pencilIcon("alert", true)} 尚未初始化 <code>ai_providers</code> 配置表</div>
          <div style="font-size:12.5px;color:#78350F;line-height:1.6;">
            请在 Supabase Dashboard → <b>SQL Editor</b> 执行一次项目里的 <code>supabase_upgrade_v13_ai_config.sql</code>，即可在后台自由增删 AI 接口、调整顺延顺序与在线测通。<br/>
            （未执行前，系统仍会自动读取 Edge Function Secrets，并按最新可用模型运行。）
          </div>
        </div>
      `;
      return;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      container.innerHTML = `<div class="ai-sketch-card" style="color:#B91C1C;">读取失败（HTTP ${res.status}）：${escHtml(txt.slice(0, 140))}</div>`;
      return;
    }
    aiProvidersList = await res.json();
    renderAiProvidersList();
  } catch (e) {
    container.innerHTML = `<div class="ai-sketch-card" style="color:#B91C1C;">网络异常：${escHtml(e.message || "")}</div>`;
  }
}

function formatModelBadge(modelVal) {
  const m = String(modelVal || "auto").trim() || "auto";
  return m.toLowerCase() === "auto" ? "auto（优先低版本省成本）" : m;
}

function renderAiProvidersList() {
  const container = document.getElementById("aiProvidersList");
  if (!container) return;
  if (!aiProvidersList || aiProvidersList.length === 0) {
    container.innerHTML = `
      <div class="ai-sketch-card off" style="text-align:center;padding:22px;">
        <div style="font-size:14px;font-weight:700;color:#5C432D;margin-bottom:8px;">还没有配置 AI 路线</div>
        <button type="button" class="ai-sketch-btn primary" onclick="openAiProviderModal()">+ 添加第一条 API</button>
      </div>
    `;
    return;
  }

  container.innerHTML = aiProvidersList.map((p, idx) => {
    const isGemini = p.provider_type === "gemini";
    const textVal = String(p.text_model || "auto").trim() || "auto";
    const visionVal = String(p.vision_model || "auto").trim() || "auto";
    const showVision = p.vision_supported !== false && visionVal.toLowerCase() !== "none";
    const displayUrl = String(p.base_url || "").trim() || (isGemini ? GEMINI_DEFAULT_URL : "");
    const isFirst = idx === 0;
    const isLast = idx === aiProvidersList.length - 1;
    const safeId = escHtml(p.id);

    return `
      <div class="ai-sketch-card ${p.enabled ? "" : "off"}" id="aiCard_${safeId}">
        <div class="ai-sketch-card-top">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
            <span class="ai-order-pill">#${idx + 1}</span>
            <b style="font-size:15px;color:#2C1E14;">${escHtml(p.name)}</b>
            <span class="ai-sketch-chip">${isGemini ? "Gemini 协议" : "OpenAI 兼容"}</span>
            <span class="ai-sketch-chip ${textVal === "auto" ? "auto" : ""}">📝 ${escHtml(formatModelBadge(textVal))}</span>
            ${showVision ? `<span class="ai-sketch-chip ${visionVal === "auto" ? "auto" : ""}">📷 ${escHtml(formatModelBadge(visionVal))}</span>` : ""}
            ${p.audio_supported ? `<span class="ai-sketch-chip">${isGemini ? "🎙 语音直传" : "🎙 Whisper 语音"}</span>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <button type="button" class="ai-sketch-btn" title="上移优先级" ${isFirst ? "disabled style='opacity:0.4;cursor:not-allowed;'" : ""} onclick="moveAiProvider('${safeId}', -1)">↑</button>
            <button type="button" class="ai-sketch-btn" title="下移优先级" ${isLast ? "disabled style='opacity:0.4;cursor:not-allowed;'" : ""} onclick="moveAiProvider('${safeId}', 1)">↓</button>
            <button type="button" class="ai-sketch-btn" onclick="toggleAiProviderEnabled('${safeId}', ${!p.enabled})">${p.enabled ? "已开启" : "已停用"}</button>
            <button type="button" class="ai-sketch-btn" id="aiTestBtn_${safeId}" onclick="testAiProviderCard('${safeId}')">⚡ 测试</button>
            <button type="button" class="ai-sketch-btn" onclick="openAiProviderModal('${safeId}')">${pencilIcon("edit", true)} 编辑</button>
            <button type="button" class="ai-sketch-btn danger" onclick="deleteAiProvider('${safeId}')">${pencilIcon("trash", true)}</button>
          </div>
        </div>
        <div class="ai-sketch-meta">
          <span>🔑 ${escHtml(maskAiKey(p.api_key, p.secret_hint))}</span>
          ${displayUrl ? `<span style="word-break:break-all;">🌐 ${escHtml(displayUrl)}</span>` : ""}
          <span id="aiTestResult_${safeId}" style="font-weight:700;"></span>
        </div>
      </div>
    `;
  }).join("");
}

function onAiProviderTypeChange() {
  const pType = document.getElementById("aiProvType").value;
  const isGemini = pType === "gemini";
  const urlInput = document.getElementById("aiProvBaseUrl");
  if (urlInput) {
    const cur = urlInput.value.trim();
    if (!cur || cur === GEMINI_DEFAULT_URL || cur === OPENAI_DEFAULT_URL) {
      urlInput.value = isGemini ? GEMINI_DEFAULT_URL : OPENAI_DEFAULT_URL;
    }
    urlInput.placeholder = isGemini ? GEMINI_DEFAULT_URL : "https://api.groq.com/openai/v1/chat/completions";
  }
}

function onAiVisionToggleChange() {
  const checked = document.getElementById("aiProvVisionOn").checked;
  const wrap = document.getElementById("aiProvVisionModelWrap");
  if (wrap) wrap.style.display = checked ? "block" : "none";
  if (checked && !document.getElementById("aiProvVisionModel").value.trim()) {
    document.getElementById("aiProvVisionModel").value = "auto";
  }
}

function applyAiProviderPreset(key, btnEl) {
  const p = AI_PROVIDER_PRESETS[key];
  if (!p) return;
  document.querySelectorAll("#aiPresetRow .ai-preset-pill").forEach(b => b.classList.remove("active"));
  if (btnEl) btnEl.classList.add("active");
  document.getElementById("aiProvName").value = p.name;
  document.getElementById("aiProvType").value = p.provider_type;
  document.getElementById("aiProvBaseUrl").value = p.base_url;
  document.getElementById("aiProvSecretHint").value = p.secret_hint;
  document.getElementById("aiProvTextModel").value = p.text_model;
  document.getElementById("aiProvVisionOn").checked = p.vision_supported;
  document.getElementById("aiProvVisionModel").value = p.vision_model === "none" ? "" : p.vision_model;
  document.getElementById("aiProvAudioOn").checked = p.audio_supported;
  document.getElementById("aiDiscoveredModelsBox").style.display = "none";
  onAiProviderTypeChange();
  onAiVisionToggleChange();
}

function openAiProviderModal(providerId = null) {
  editingAiProviderId = providerId;
  const modal = document.getElementById("aiProviderModal");
  const titleEl = document.getElementById("aiProviderModalTitle");
  const presetRow = document.getElementById("aiPresetRow");
  const msgEl = document.getElementById("aiProvModalMsg");
  if (msgEl) msgEl.textContent = "";
  document.getElementById("aiDiscoveredModelsBox").style.display = "none";
  document.querySelectorAll("#aiPresetRow .ai-preset-pill").forEach(b => b.classList.remove("active"));

  const item = providerId ? aiProvidersList.find(x => String(x.id) === String(providerId)) : null;
  if (item) {
    const isGemini = item.provider_type === "gemini";
    titleEl.textContent = `编辑 AI 接口 · ${item.name}`;
    if (presetRow) presetRow.style.display = "none";
    document.getElementById("aiProvName").value = item.name || "";
    document.getElementById("aiProvType").value = item.provider_type || "openai_compatible";
    document.getElementById("aiProvBaseUrl").value = item.base_url || (isGemini ? GEMINI_DEFAULT_URL : "");
    document.getElementById("aiProvApiKey").value = item.api_key || "";
    document.getElementById("aiProvSecretHint").value = item.secret_hint || "";
    document.getElementById("aiProvTextModel").value = item.text_model || "auto";
    document.getElementById("aiProvVisionOn").checked = item.vision_supported !== false && item.vision_model !== "none";
    document.getElementById("aiProvVisionModel").value = (item.vision_model && item.vision_model !== "none") ? item.vision_model : "auto";
    document.getElementById("aiProvAudioOn").checked = Boolean(item.audio_supported);
  } else {
    titleEl.textContent = "新增 AI 接口路线";
    if (presetRow) presetRow.style.display = "flex";
    document.getElementById("aiProvApiKey").value = "";
    const deepseekPill = document.querySelector("#aiPresetRow .ai-preset-pill[data-preset='deepseek']");
    applyAiProviderPreset("deepseek", deepseekPill);
  }
  onAiProviderTypeChange();
  onAiVisionToggleChange();
  if (typeof initPasswordEyeButtons === "function") initPasswordEyeButtons();
  modal.classList.add("open");
}

function closeAiProviderModal() {
  document.getElementById("aiProviderModal").classList.remove("open");
  editingAiProviderId = null;
}

function setAiTextModelAuto() {
  document.getElementById("aiProvTextModel").value = "auto";
  if (document.getElementById("aiProvVisionOn").checked) {
    document.getElementById("aiProvVisionModel").value = "auto";
  }
}

async function discoverModelsInModal() {
  const msgEl = document.getElementById("aiProvModalMsg");
  const box = document.getElementById("aiDiscoveredModelsBox");
  const pType = document.getElementById("aiProvType").value;
  const baseUrl = document.getElementById("aiProvBaseUrl").value.trim();
  const apiKey = document.getElementById("aiProvApiKey").value.trim();
  const secretHint = document.getElementById("aiProvSecretHint").value.trim();

  if (msgEl) { msgEl.style.color = "#C86D14"; msgEl.textContent = "正在拉取在线可用模型..."; }
  box.style.display = "none";

  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        mode: "discover_models",
        provider_type: pType,
        base_url: baseUrl,
        api_key: apiKey,
        secret_hint: secretHint,
        provider_id: editingAiProviderId || undefined
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok || !Array.isArray(data.models)) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    if (!data.models.length) {
      if (msgEl) { msgEl.style.color = "#B91C1C"; msgEl.textContent = "未查询到可用模型"; }
      return;
    }
    if (msgEl) { msgEl.style.color = "#15803D"; msgEl.textContent = `✅ 找到 ${data.models.length} 个可用模型，点击即可填入（或保持 auto）`; }
    box.innerHTML = data.models.map(m =>
      `<button type="button" class="ai-model-pick-btn" data-model="${escHtml(m)}" onclick="pickDiscoveredModel(this.dataset.model)">${escHtml(m)}</button>`
    ).join("");
    box.style.display = "flex";
  } catch (e) {
    if (msgEl) { msgEl.style.color = "#B91C1C"; msgEl.textContent = "探测失败：" + (e.message || ""); }
  }
}

function pickDiscoveredModel(modelName) {
  document.getElementById("aiProvTextModel").value = modelName;
  if (document.getElementById("aiProvVisionOn").checked && /(4v|vl|vision|gemma-4|gpt-4o|gemini|qwen3\.8|llama-4-scout|llama-4-maverick)/i.test(modelName)) {
    document.getElementById("aiProvVisionModel").value = modelName;
  }
}

async function testAiProviderInModal() {
  const msgEl = document.getElementById("aiProvModalMsg");
  const pType = document.getElementById("aiProvType").value;
  const baseUrl = document.getElementById("aiProvBaseUrl").value.trim();
  const apiKey = document.getElementById("aiProvApiKey").value.trim();
  const secretHint = document.getElementById("aiProvSecretHint").value.trim();
  const model = document.getElementById("aiProvTextModel").value.trim() || "auto";

  if (msgEl) { msgEl.style.color = "#C86D14"; msgEl.textContent = "正在实测接口连通性..."; }
  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        mode: "test_provider",
        provider_type: pType,
        base_url: baseUrl,
        api_key: apiKey,
        secret_hint: secretHint,
        model,
        provider_id: editingAiProviderId || undefined
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    if (msgEl) {
      msgEl.style.color = "#15803D";
      msgEl.textContent = `✅ 连通成功！命中 ${data.resolved_model}（${data.latency_ms} ms）`;
    }
  } catch (e) {
    if (msgEl) { msgEl.style.color = "#B91C1C"; msgEl.textContent = `❌ 测通失败：${e.message || ""}`; }
  }
}

async function testAiProviderCard(providerId) {
  const item = aiProvidersList.find(x => String(x.id) === String(providerId));
  if (!item) return;
  const btn = document.getElementById(`aiTestBtn_${providerId}`);
  const outEl = document.getElementById(`aiTestResult_${providerId}`);
  if (btn) btn.disabled = true;
  if (outEl) { outEl.style.color = "#C86D14"; outEl.textContent = "⏳ 测试中..."; }
  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        mode: "test_provider",
        provider_id: item.id,
        provider_type: item.provider_type,
        base_url: item.base_url,
        secret_hint: item.secret_hint,
        model: item.text_model || "auto"
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    if (outEl) {
      outEl.style.color = "#15803D";
      outEl.textContent = `✅ 命中 ${data.resolved_model} (${data.latency_ms}ms)`;
    }
  } catch (e) {
    if (outEl) { outEl.style.color = "#B91C1C"; outEl.textContent = `❌ ${e.message || "失败"}`; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveAiProviderForm() {
  const name = document.getElementById("aiProvName").value.trim();
  const provider_type = document.getElementById("aiProvType").value;
  const base_url = document.getElementById("aiProvBaseUrl").value.trim() || (provider_type === "gemini" ? GEMINI_DEFAULT_URL : "");
  const api_key = document.getElementById("aiProvApiKey").value.trim();
  const secret_hint = document.getElementById("aiProvSecretHint").value.trim();
  const text_model = document.getElementById("aiProvTextModel").value.trim() || "auto";
  const vision_supported = document.getElementById("aiProvVisionOn").checked;
  const vision_model = vision_supported
    ? (document.getElementById("aiProvVisionModel").value.trim() || "auto")
    : "none";
  const audio_supported = document.getElementById("aiProvAudioOn").checked;

  if (!name) { alert("请填写接口名称"); return; }
  if (!base_url) { alert("请填写接口地址 (Base URL)"); return; }
  if (!api_key && !secret_hint) { alert("请填写 API Key，或指定云端 Secret 名称"); return; }

  const btn = document.getElementById("btnSaveAiProvider");
  btn.disabled = true;
  try {
    const payload = {
      name,
      provider_type,
      base_url,
      api_key,
      secret_hint,
      text_model,
      vision_model,
      audio_supported,
      vision_supported,
      updated_at: new Date().toISOString()
    };
    if (editingAiProviderId) {
      const res = await authFetch(`${SUPABASE_URL}/ai_providers?id=eq.${encodeURIComponent(editingAiProviderId)}`, {
        method: "PATCH",
        headers: HEADERS,
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } else {
      const maxOrder = aiProvidersList.reduce((acc, x) => Math.max(acc, Number(x.sort_order) || 0), 0);
      payload.sort_order = maxOrder + 10;
      payload.enabled = true;
      const res = await authFetch(`${SUPABASE_URL}/ai_providers`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }
    closeAiProviderModal();
    await loadAiProvidersAdmin();
  } catch (e) {
    alert("保存失败：" + (e.message || ""));
  } finally {
    btn.disabled = false;
  }
}

async function toggleAiProviderEnabled(providerId, enabled) {
  try {
    const res = await authFetch(`${SUPABASE_URL}/ai_providers?id=eq.${encodeURIComponent(providerId)}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ enabled, updated_at: new Date().toISOString() })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadAiProvidersAdmin();
  } catch (e) {
    alert("操作失败：" + (e.message || ""));
  }
}

async function moveAiProvider(providerId, delta) {
  const idx = aiProvidersList.findIndex(x => String(x.id) === String(providerId));
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= aiProvidersList.length) return;
  const a = aiProvidersList[idx];
  const b = aiProvidersList[targetIdx];
  aiProvidersList[idx] = b;
  aiProvidersList[targetIdx] = a;

  try {
    await Promise.all(
      aiProvidersList.map((row, i) =>
        authFetch(`${SUPABASE_URL}/ai_providers?id=eq.${encodeURIComponent(row.id)}`, {
          method: "PATCH",
          headers: HEADERS,
          body: JSON.stringify({ sort_order: (i + 1) * 10 })
        })
      )
    );
    await loadAiProvidersAdmin();
  } catch (e) {
    alert("调整顺序失败：" + (e.message || ""));
  }
}

async function deleteAiProvider(providerId) {
  const item = aiProvidersList.find(x => String(x.id) === String(providerId));
  if (!item) return;
  if (!confirm(`确定移除 AI 接口「${item.name}」吗？`)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/ai_providers?id=eq.${encodeURIComponent(providerId)}`, {
      method: "DELETE",
      headers: HEADERS
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadAiProvidersAdmin();
  } catch (e) {
    alert("删除失败：" + (e.message || ""));
  }
}
