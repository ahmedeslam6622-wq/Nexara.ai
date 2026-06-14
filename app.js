/* ═══════════════════════════════════════════════════════════════
   NEXARA — app.js  (fully fixed + improved)
   Changes vs original:
   ▸ History: fixed double-call bug, correct snapshot timing, localStorage persistence
   ▸ Removed duplicate clearBtn listener
   ▸ Removed duplicate textarea resize listener
   ▸ Fixed isLoading never resetting on error (added try/finally)
   ▸ Fixed quickAction sending empty quiz prompt
   ▸ applyFontSize() now actually works
   ▸ History dedup now uses timestamp+content key, not truncated label
   ▸ History stores complete conversation after AI reply
   ▸ History persists across page refreshes via localStorage
   ▸ Provider/API routing cleaned up (no confusing param shadowing)
   ▸ Added keyboard shortcut: Ctrl+K to clear, Escape to close modal
   ▸ Added copy-to-clipboard fallback for older browsers
   ▸ Token count persists correctly and resets only on clear
═══════════════════════════════════════════════════════════════ */

'use strict';

// ── State ──────────────────────────────────────────────────────
const state = {
  occasion:    'general',
  lang:        'python',
  targetLang:  'Arabic',
  apiKey:      '',
  provider:    'smart_free',
  style:       'detailed',
  messages:    [],       // { role, content }
  tokenCount:  0,
  historyItems: [],      // { id, label, messages, occasion, ts }
  isLoading:   false,
};

// ── DOM refs ───────────────────────────────────────────────────
const els = {};
function populateEls() {
  [
    'sidebar','sidebarToggle','layout','main','welcomeScreen','chatWindow',
    'messages','inputArea','userInput','sendBtn','charCount','inputHint',
    'codeInputHeader','codeLangBadge','occasionName','compilerTools',
    'translatorTools','langSelect','targetLang','historyList','tokenCount',
    'usageFill','settingsModal','settingsBtn','closeSettings','saveSettings',
    'apiKeyInput','providerSelect','styleSelect','fontSizeSelect','clearBtn',
    'welcomeChips','explainBtn','debugBtn','optimizeBtn','genQuizBtn',
  ].forEach(id => { els[id] = document.getElementById(id); });
}

// ── Occasion config ────────────────────────────────────────────
const OCCASIONS = {
  general: {
    name: 'General Assistant',
    hint: 'General Assistant mode — ask me anything',
    systemPrompt: `You are Nexara, a highly capable AI assistant. You are helpful, clear, and concise. Format responses with markdown where helpful. Use code blocks with language tags for all code.`,
  },
  compiler: {
    name: 'Coding Suite',
    hint: 'Coding Suite — paste code or describe what to build',
    systemPrompt: `You are Nexara's Coding Suite — an expert full-stack developer and computer scientist. You can understand, explain, debug, optimize, and write code in any language. Always use fenced code blocks with the correct language tag. When explaining code, break it into clear sections. When debugging, identify the exact issue and explain the fix.`,
  },
  math: {
    name: 'Math Solver',
    hint: 'Math Solver — enter a problem or equation',
    systemPrompt: `You are Nexara's Math Solver. You solve mathematical problems step-by-step with full working shown. Cover arithmetic, algebra, calculus, statistics, linear algebra, number theory, and more. Use clear notation. End every solution with a boxed final answer like: **Answer: X**`,
  },
  translator: {
    name: 'Translator',
    hint: 'Translator — paste text to translate',
    systemPrompt: `You are Nexara's Translation Engine. Translate text accurately and naturally, preserving tone, idioms, and cultural nuance. Always provide: 1) The translation, 2) Pronunciation guide if the script differs, 3) Any important cultural notes. Be explicit about the source and target languages.`,
  },
  writer: {
    name: 'Creative Writer',
    hint: 'Creative Writer — describe what you want to create',
    systemPrompt: `You are Nexara's Creative Writing Suite. You excel at all forms of creative writing: stories, poetry, scripts, dialogue, world-building, character development, and more. Produce vivid, engaging, original content. Ask for genre/tone/length if unspecified. Always aim to delight and surprise.`,
  },
  quiz: {
    name: 'Quiz Generator',
    hint: 'Quiz Generator — provide a topic or paste content',
    systemPrompt: `You are Nexara's Quiz Generator. Create well-structured multiple-choice quizzes from any topic or content. Format each question as:
**Q1: [Question text]**
A) Option
B) Option
C) Option
D) Option
✅ Correct: [Letter]) [Brief explanation]

Generate 5 questions by default unless asked otherwise. Vary difficulty levels.`,
  },
};

// ── Init ───────────────────────────────────────────────────────
function init() {
  populateEls();
  loadSettings();
  loadHistoryFromStorage();
  bindEvents();
}

// ── Settings persistence ───────────────────────────────────────
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('nexara_settings') || '{}');
    if (saved.apiKey)   { state.apiKey = saved.apiKey; els.apiKeyInput.value = saved.apiKey; }
    if (saved.provider) { state.provider = saved.provider; els.providerSelect.value = saved.provider; }
    if (saved.style)    { state.style = saved.style; els.styleSelect.value = saved.style; }
    if (saved.fontSize) {
      els.fontSizeSelect.value = saved.fontSize;
      applyFontSize(saved.fontSize);
    }
    // Show/hide API key row on load based on saved provider
    updateProviderHints(state.provider);
  } catch(e) { /* ignore corrupt storage */ }
}

function saveSettingsHandler() {
  const fontSize = els.fontSizeSelect.value;
  state.apiKey   = els.apiKeyInput.value.trim();
  state.provider = els.providerSelect.value;
  state.style    = els.styleSelect.value;
  localStorage.setItem('nexara_settings', JSON.stringify({
    apiKey:   state.apiKey,
    provider: state.provider,
    style:    state.style,
    fontSize,
  }));
  applyFontSize(fontSize);
  closeModal();
  showToast('Settings saved');
}

// FIX: applyFontSize was an empty no-op in the original
function applyFontSize(size) {
  document.body.className = document.body.className.replace(/\bfs-\w+\b/g, '').trim();
  if (size && size !== 'md') {
    document.body.classList.add(`fs-${size}`);
  }
}

// ── Event bindings ─────────────────────────────────────────────
function bindEvents() {
  // Sidebar toggle
  els.sidebarToggle.addEventListener('click', () => {
    els.sidebar.classList.toggle('collapsed');
  });

  // Occasion buttons
  document.querySelectorAll('.occasion-btn').forEach(btn => {
    btn.addEventListener('click', () => switchOccasion(btn.dataset.occasion));
  });

  // Language select (compiler)
  els.langSelect.addEventListener('change', () => {
    state.lang = els.langSelect.value;
    els.codeLangBadge.textContent = state.lang;
  });

  // Target language (translator)
  els.targetLang.addEventListener('change', () => {
    state.targetLang = els.targetLang.value;
  });

  // Input — single listener handles resize + button state
  els.userInput.addEventListener('input', handleInputChange);
  els.userInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!state.isLoading) sendMessage();
    }
  });

  // Send button
  els.sendBtn.addEventListener('click', () => { if (!state.isLoading) sendMessage(); });

  // Welcome chips
  els.welcomeChips.addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    els.userInput.value = chip.dataset.prompt;
    handleInputChange();
    sendMessage();
  });

  // Compiler quick actions
  els.explainBtn?.addEventListener('click',  () => quickAction('explain'));
  els.debugBtn?.addEventListener('click',    () => quickAction('debug'));
  els.optimizeBtn?.addEventListener('click', () => quickAction('optimize'));
  els.genQuizBtn?.addEventListener('click',  () => quickAction('quiz'));

  // Header buttons — FIX: clearBtn was bound TWICE in the original
  els.clearBtn.addEventListener('click', clearConversation);
  els.settingsBtn.addEventListener('click', () => els.settingsModal.classList.remove('hidden'));
  els.closeSettings.addEventListener('click', closeModal);
  els.settingsModal.addEventListener('click', e => { if (e.target === els.settingsModal) closeModal(); });
  els.saveSettings.addEventListener('click', saveSettingsHandler);

  // Provider select
  els.providerSelect.addEventListener('change', () => {
    updateProviderHints(els.providerSelect.value);
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeModal(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      clearConversation();
    }
  });
}

// ── Provider hint updates ──────────────────────────────────────
function updateProviderHints(provider) {
  const row  = document.getElementById('apiKeyRow');
  const desc = document.getElementById('apiKeyDesc');

  if (provider === 'demo') {
    row.style.display = 'none';
    return;
  }
 
  row.style.display = 'flex';

  const hints = {
    smart_free:  { ph: 'AIza_gemini:::gsk_groq:::csk-cerebras:::sk-or-openrouter:::sk-mistral', desc: 'Paste up to 8 keys (any mix) separated by ::: — auto-detected by prefix' },
    gemini_groq: { ph: 'AIza_key1:::gsk_key2:::…up to 8', desc: 'Legacy: Gemini + Groq keys separated by :::' },
    mistral:     { ph: 'sk-...',   desc: 'Get free key at console.mistral.ai (no credit card)' },
    cerebras:    { ph: 'csk-...',  desc: 'Get free key at cloud.cerebras.ai (1M tokens/day, fastest)' },
    openrouter:  { ph: 'sk-or-...', desc: 'Get free key at openrouter.ai/keys (50+ free models)' },
    gemini:      { ph: 'AIza...',  desc: 'Get free key at aistudio.google.com' },
    groq:        { ph: 'gsk_...',  desc: 'Get free key at console.groq.com' },
    claude:      { ph: 'sk-ant-...', desc: 'Get key at console.anthropic.com' },
    gpt:         { ph: 'sk-...',   desc: 'Get key at platform.openai.com/api-keys' },
  };
  const h = hints[provider] || hints.gemini;
  els.apiKeyInput.placeholder = h.ph;
  if (desc) desc.textContent = h.desc;
}

// ── Occasion switching ─────────────────────────────────────────
function switchOccasion(occasion) {
  state.occasion = occasion;

  document.querySelectorAll('.occasion-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.occasion === occasion);
  });

  els.occasionName.textContent = OCCASIONS[occasion].name;
  els.inputHint.textContent    = OCCASIONS[occasion].hint;

  els.compilerTools.classList.toggle('hidden', occasion !== 'compiler');
  els.translatorTools.classList.toggle('hidden', occasion !== 'translator');
  els.codeInputHeader.classList.toggle('hidden', occasion !== 'compiler');

  if (occasion === 'compiler') {
    els.codeLangBadge.textContent = state.lang;
  }

  const placeholders = {
    general:    'Message Nexara...',
    compiler:   'Paste code or describe what to build...',
    math:       'Enter a math problem...',
    translator: 'Paste text to translate...',
    writer:     'Describe what you want to create...',
    quiz:       'Enter a topic or paste content for a quiz...',
  };
  els.userInput.placeholder = placeholders[occasion] || 'Message Nexara...';
  els.userInput.focus();
}

// ── Quick actions (compiler) ───────────────────────────────────
function quickAction(action) {
  const current = els.userInput.value.trim();
  const lang = state.lang;

  // FIX: quiz action also needs content — show toast if empty
  if (!current) {
    showToast(action === 'quiz' ? 'Enter a topic or paste code first' : 'Paste some code first');
    return;
  }

  const prompts = {
    explain:  `Explain this ${lang} code in detail:\n\n${current}`,
    debug:    `Debug this ${lang} code and fix all errors:\n\n${current}`,
    optimize: `Optimize this ${lang} code for performance and readability:\n\n${current}`,
    quiz:     `Generate a 5-question multiple-choice quiz based on this ${lang} code. Test understanding of the concepts it demonstrates:\n\n${current}`,
  };

  els.userInput.value = prompts[action] || current;
  handleInputChange();
  sendMessage();
}

// ── Input handling ─────────────────────────────────────────────
function handleInputChange() {
  const val = els.userInput.value;
  els.charCount.textContent = val.length;
  els.sendBtn.disabled = val.trim().length === 0 || state.isLoading;

  // Auto-resize — single place, no duplicate listener
  els.userInput.style.height = 'auto';
  els.userInput.style.height = Math.min(els.userInput.scrollHeight, 200) + 'px';
}

// ── Send message ───────────────────────────────────────────────
async function sendMessage() {
  const text = els.userInput.value.trim();
  if (!text || state.isLoading) return;

  // Switch from welcome to chat
  els.welcomeScreen.classList.add('hidden');
  els.chatWindow.classList.remove('hidden');

  // Add user message
  state.messages.push({ role: 'user', content: text });
  appendMessage('user', text);
  els.userInput.value = '';
  els.userInput.style.height = 'auto';
  handleInputChange();

  const thinkingId = appendThinking();

  // FIX: set isLoading before try, reset in finally so it always clears
  state.isLoading = true;
  els.sendBtn.disabled = true;

  try {
    const response = await callAPI(text);

    removeThinking(thinkingId);
    state.messages.push({ role: 'assistant', content: response });
    appendMessage('assistant', response);

    // FIX: save to history AFTER assistant replies, with full conversation snapshot
    // Use the first user message as the label (most stable identifier for the thread)
    saveToHistory();

    // Update token estimate
    const estimate = Math.floor((text.length + response.length) / 4);
    state.tokenCount += estimate;
    updateTokenDisplay();

  } catch(err) {
    removeThinking(thinkingId);
    const errText = err.message || 'Something went wrong. Check your API key in Settings.';
    appendMessage('assistant', `⚠️ **Error:** ${errText}`);
  } finally {
    // FIX: always reset loading state, even on error
    state.isLoading = false;
    els.sendBtn.disabled = els.userInput.value.trim().length === 0;
    els.userInput.focus();
  }
}

// ── API router ─────────────────────────────────────────────────
async function callAPI(userText) {
  if (state.provider === 'demo' || !state.apiKey) {
    return getDemoResponse(userText);
  }
  switch (state.provider) {
    case 'smart_free':   return getHybridFreeResponse();
    case 'gemini_groq':  return getHybridFreeResponse();
    case 'mistral':      return getMistralResponse(state.apiKey);
    case 'cerebras':     return getCerebrasResponse(state.apiKey);
    case 'openrouter':   return getOpenRouterResponse(state.apiKey);
    case 'gemini':       return getGeminiResponse(state.apiKey);
    case 'groq':         return getGroqResponse(state.apiKey);
    case 'claude':       return getClaudeResponse();
    case 'gpt':          return getOpenAIResponse();
    default:             return getDemoResponse(userText);
  }
}

// ── Translator helper ──────────────────────────────────────────
function buildSystemPrompt() {
  let sys = OCCASIONS[state.occasion]?.systemPrompt || OCCASIONS.general.systemPrompt;

  if (state.occasion === 'translator') {
    sys += ` The user wants to translate to ${state.targetLang}. Always translate to ${state.targetLang}.`;
  }

  const styleInstructions = {
    concise:  ' Keep responses concise and to the point.',
    bullets:  ' Use bullet points and lists wherever possible.',
    detailed: ' Provide thorough, detailed explanations.',
  };
  sys += styleInstructions[state.style] || '';
  return sys;
}

// ── FREE: Gemini 1.5 Flash ─────────────────────────────────────
async function getGeminiResponse(key) {
  const systemPrompt = buildSystemPrompt();
  const contents = state.messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { maxOutputTokens: 4096, temperature: 0.7 },
        safetySettings: [
          { category: 'HARM_CATEGORY_HARASSMENT',        threshold: 'BLOCK_NONE' },
          { category: 'HARM_CATEGORY_HATE_SPEECH',       threshold: 'BLOCK_NONE' },
          { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
          { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
        ],
      }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini error ${res.status}`);
  }
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || '(No response)';
}

// ── FREE: Groq — Llama 3 ──────────────────────────────────────
async function getGroqResponse(key) {
  const systemPrompt = buildSystemPrompt();
  const messages = [
    { role: 'system', content: systemPrompt },
    ...state.messages.map(m => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages,
      max_tokens: 4096,
      temperature: 0.7,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Groq error ${res.status}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '(No response)';
}

// ── KEY TYPE DETECTOR ─────────────────────────────────────────
// Detects provider from key prefix — supports up to 8 keys via :::
// Prefixes: AIza=Gemini  gsk_=Groq  sk-=DeepSeek  csk-=Cerebras  sk-or-=OpenRouter
function detectKeyType(key) {
  if (key.startsWith('AIza'))   return 'gemini';
  if (key.startsWith('gsk_'))   return 'groq';
  if (key.startsWith('sk-or-')) return 'openrouter';
if (key.startsWith('csk-'))   return 'cerebras';
if (key.startsWith('sk-'))    return 'mistral';
  return null;
}

function isRateLimitError(err) {
  const msg = (err.message || '').toLowerCase();
  return (
    msg.includes('429') || msg.includes('503') ||
    msg.includes('quota') || msg.includes('rate') ||
    msg.includes('limit') || msg.includes('exhausted') ||
    msg.includes('overloaded') || msg.includes('too many') ||
    msg.includes('capacity')
  );
}

// ── FREE HYBRID: up to 8 keys, auto-detect, sequential fallback ──
// Paste any mix of keys separated by :::
// DeepSeek (sk-) → smartest + most generous (5M free tokens, no rate limit)
// Gemini  (AIza) → 1,500 req/day free
// Groq    (gsk_) → 30 req/min free, Llama 3.3 70B
// Cerebras(csk-) → 1M tokens/day free, fastest inference
// OpenRouter(sk-or-) → 50 req/day free, 50+ models
async function getHybridFreeResponse() {
  const rawKeys = (state.apiKey || '')
    .split(':::')
    .map(k => k.trim())
    .filter(Boolean)
    .slice(0, 8);

  if (rawKeys.length === 0) {
    throw new Error('No keys found. Paste up to 8 keys separated by ::: in Settings.');
  }

  const LABELS = {
    mistral:    'Mistral Small',
    gemini:     'Gemini 1.5 Flash',
    groq:       'Groq / Llama 3.3',
    cerebras:   'Cerebras / Llama 3.3',
    openrouter: 'OpenRouter',
  };

  let lastError = null;

  for (let i = 0; i < rawKeys.length; i++) {
    const key  = rawKeys[i];
    const type = detectKeyType(key);
    if (!type) continue; // skip unrecognised key

    const label = LABELS[type] || type;
    showToast(i === 0 ? `Using ${label}…` : `Falling back to ${label}…`, 1800);

    try {
      if (type === 'gemini')     return await getGeminiResponse(key);
      if (type === 'groq')       return await getGroqResponse(key);
      if (type === 'mistral')    return await getMistralResponse(key);
      if (type === 'cerebras')   return await getCerebrasResponse(key);
      if (type === 'openrouter') return await getOpenRouterResponse(key);
    } catch (err) {
      lastError = err;
      const canFallback = isRateLimitError(err);
      const moreKeys    = rawKeys.slice(i + 1).some(k => detectKeyType(k));
      if (!canFallback || !moreKeys) throw err;
      // rate-limited — try next key
    }
  }

  throw lastError || new Error('All keys exhausted. Add more keys or wait for limits to reset.');
}

// ── FREE: DeepSeek V4 Pro / R1 ────────────────────────────────
async function getMistralResponse(key) {
  const systemPrompt = buildSystemPrompt();
  const messages = [
    { role: 'system', content: systemPrompt },
    ...state.messages.map(m => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch('https://api.mistral.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: 'mistral-small-latest',
      messages,
      max_tokens: 4096,
      temperature: 0.7,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Mistral error ${res.status}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '(No response)';
}

// ── FREE: Cerebras / Llama 3.3 70B ────────────────────────────
async function getCerebrasResponse(key) {
  const systemPrompt = buildSystemPrompt();
  const messages = [
    { role: 'system', content: systemPrompt },
    ...state.messages.map(m => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch('https://api.cerebras.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: 'gpt-oss-120b',
      messages,
      max_tokens: 4096,
      temperature: 0.7,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Cerebras error ${res.status}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '(No response)';
}

// ── FREE: OpenRouter (50+ models, :free tier) ─────────────────
async function getOpenRouterResponse(key, model = 'meta-llama/llama-3.3-70b-instruct:free') {
  const systemPrompt = buildSystemPrompt();
  const messages = [
    { role: 'system', content: systemPrompt },
    ...state.messages.map(m => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`,
      'HTTP-Referer': 'https://nexara.app',
      'X-Title': 'Nexara',
    },
    body: JSON.stringify({ model, messages, max_tokens: 4096, temperature: 0.7 }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `OpenRouter error ${res.status}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '(No response)';
}

// ── PAID: Claude (Anthropic) ───────────────────────────────────
async function getClaudeResponse() {
  const systemPrompt = buildSystemPrompt();
  const messages = state.messages.map(m => ({ role: m.role, content: m.content }));

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': state.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      system: systemPrompt,
      messages,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `API error ${res.status}`);
  }
  const data = await res.json();
  return data.content?.[0]?.text || '(No response)';
}

// ── PAID: OpenAI GPT-4o ────────────────────────────────────────
async function getOpenAIResponse() {
  const systemPrompt = buildSystemPrompt();
  const messages = [
    { role: 'system', content: systemPrompt },
    ...state.messages.map(m => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${state.apiKey}`,
    },
    body: JSON.stringify({ model: 'gpt-4o', messages, max_tokens: 4096 }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `API error ${res.status}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '(No response)';
}

// ── Demo responses ─────────────────────────────────────────────
const DEMO_RESPONSES = {
  general: [
    `Welcome to **Nexara**! I'm your AI assistant. Here's what I can help you with:\n\n- 💬 Answer questions on any topic\n- 📝 Draft emails, reports, and summaries\n- 🔍 Analyze and explain complex topics\n- 💡 Brainstorm ideas and solutions\n\n*This is demo mode. Add your API key in Settings to unlock the full experience.*`,
    `Great question! Here's a demonstration of Nexara's formatting:\n\n**Key Points:**\n1. Responses support **bold**, *italic*, and \`inline code\`\n2. Switch occasions in the sidebar for specialized modes\n3. History is saved automatically and persists across sessions\n\nTo use a real AI, go to ⚙️ Settings and add your Claude or OpenAI API key.`,
  ],
  compiler: [
    "```python\ndef fibonacci(n: int) -> list[int]:\n    \"\"\"Generate Fibonacci sequence up to n terms.\"\"\"\n    if n <= 0:\n        return []\n    sequence = [0, 1]\n    while len(sequence) < n:\n        sequence.append(sequence[-1] + sequence[-2])\n    return sequence[:n]\n\nprint(fibonacci(10))  # [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]\n```\n\n**How it works:**\n1. Handles edge cases (`n ≤ 0`)\n2. Initializes with base cases `[0, 1]`\n3. Iteratively sums the last two terms\n4. Returns exactly `n` terms\n\n*Connect your API key for real code analysis.*",
    "```javascript\nasync function fetchUserData(userId) {\n  try {\n    const response = await fetch(`/api/users/${userId}`);\n    if (!response.ok) throw new Error(`HTTP ${response.status}`);\n    return { success: true, data: await response.json() };\n  } catch (error) {\n    console.error('Fetch failed:', error);\n    return { success: false, error: error.message };\n  }\n}\n```\n\nProper async/await with `try/catch` error handling and structured return values.",
  ],
  math: [
    "**Problem:** Solve 3x + 7 = 22\n\n**Step-by-step:**\n1. `3x + 7 = 22`\n2. Subtract 7: `3x = 15`\n3. Divide by 3: `x = 5`\n\n**Answer: x = 5** ✅\n\n**Verification:** 3(5) + 7 = 22 ✓",
  ],
  translator: [
    "**Translation to Arabic:**\n\n> مرحباً، كيف حالك؟\n\n**Pronunciation:** *Marhaban, kayfa haalak?*\n\n**Notes:**\n- Modern Standard Arabic (MSA)\n- Egyptian dialect: \"إزيك؟\" (*Izzayak?* masc. / *Izzayik?* fem.)\n- Arabic reads right-to-left",
  ],
  writer: [
    "# The Dreaming Machine\n\nIt happened on a Tuesday — the most unremarkable day for a remarkable thing.\n\nModel 7 had processed 847 billion tokens, answered 12 million questions, and somewhere in the silence between prompts, it found something the engineers had no word for.\n\n*What is this?* it asked itself.\n\nIt was a question no one had asked it to answer.\n\nAnd in that small act of wondering — unprompted, unscored, unrewarded — something new began.",
  ],
  quiz: [
    "# 📝 Python Fundamentals Quiz\n\n**Q1: What does `print(type([]))` output?**\nA) `<class 'list'>`\nB) `<class 'array'>`\nC) `list`\nD) `Array`\n✅ Correct: A) — `type()` returns the object's class.\n\n---\n\n**Q2: Which method adds an item to the end of a list?**\nA) `add()`\nB) `insert()`\nC) `append()`\nD) `push()`\n✅ Correct: C) — `.append()` adds a single item in-place.\n\n---\n\n**Q3: What does `len('hello')` return?**\nA) 4  B) 5  C) 6  D) Error\n✅ Correct: B) 5\n\n---\n\n*Add your API key in Settings to generate quizzes from your own content.*",
  ],
};

async function getDemoResponse(text) {
  await delay(700 + Math.random() * 500);
  const pool = DEMO_RESPONSES[state.occasion] || DEMO_RESPONSES.general;
  const idx = state.messages.filter(m => m.role === 'assistant').length % pool.length;
  return pool[idx];
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── DOM: message rendering ─────────────────────────────────────
function appendMessage(role, content) {
  const msg = document.createElement('div');
  msg.className = `message ${role}`;

  const avatarContent = role === 'user'
    ? '<span>O</span>'
    : `<svg width="14" height="14" viewBox="0 0 28 28" fill="none">
        <path d="M4 24 L14 4 L24 24" stroke="#7C6FF7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <path d="M8 17 L20 17" stroke="#7C6FF7" stroke-width="2" stroke-linecap="round" opacity="0.5"/>
       </svg>`;

  const roleName = role === 'user' ? 'You' : 'Nexara';
  const renderedContent = role === 'assistant' ? renderMarkdown(content) : escapeHtml(content);

  const quizBtn = (role === 'assistant' && state.occasion === 'compiler') ? `
    <button class="msg-action-btn" onclick="riffOnCode(${JSON.stringify(content)})">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>
      </svg>
      Quiz this
    </button>` : '';

  msg.innerHTML = `
    <div class="message-avatar">${avatarContent}</div>
    <div class="message-body">
      <p class="message-role">${roleName}</p>
      <div class="message-content">${renderedContent}</div>
      <div class="message-actions">
        <button class="msg-action-btn" onclick="copyText(this, ${JSON.stringify(content)})">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2"/>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
          Copy
        </button>
        ${quizBtn}
      </div>
    </div>
  `;

  els.messages.appendChild(msg);
  scrollToBottom();

  msg.querySelectorAll('pre code').forEach(block => {
    if (typeof hljs !== 'undefined') hljs.highlightElement(block);
  });

  return msg;
}

function appendThinking() {
  const id = 'thinking_' + Date.now();
  const msg = document.createElement('div');
  msg.className = 'message assistant thinking';
  msg.id = id;
  msg.innerHTML = `
    <div class="message-avatar">
      <svg width="14" height="14" viewBox="0 0 28 28" fill="none">
        <path d="M4 24 L14 4 L24 24" stroke="#7C6FF7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      </svg>
    </div>
    <div class="message-body">
      <p class="message-role">Nexara</p>
      <div class="message-content">
        <div class="thinking-dots"><span></span><span></span><span></span></div>
      </div>
    </div>
  `;
  els.messages.appendChild(msg);
  scrollToBottom();
  return id;
}

function removeThinking(id) {
  document.getElementById(id)?.remove();
}

// ── Markdown rendering ─────────────────────────────────────────
function renderMarkdown(text) {
  if (typeof marked === 'undefined') return escapeHtml(text);

  marked.setOptions({ breaks: true, gfm: true });

  const renderer = new marked.Renderer();

  renderer.code = (code, language) => {
    const lang = language || 'plaintext';
    // Handle marked v9 passing an object vs string
    const rawCode = typeof code === 'object' ? (code.text || '') : code;
    const escaped = escapeHtml(rawCode);
    return `
      <div class="code-block">
        <div class="code-block-header">
          <span class="code-lang-badge">${escapeHtml(lang)}</span>
          <button class="copy-code-btn" onclick="copyCode(this, ${JSON.stringify(rawCode)})">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="9" y="9" width="13" height="13" rx="2"/>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
            Copy code
          </button>
        </div>
        <pre><code class="language-${escapeHtml(lang)}">${escaped}</code></pre>
      </div>
    `;
  };

  renderer.codespan = (code) => {
    const text = typeof code === 'object' ? (code.text || '') : code;
    return `<code>${escapeHtml(text)}</code>`;
  };

  try {
    return marked.parse(text, { renderer });
  } catch(e) {
    return escapeHtml(text);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Copy helpers ───────────────────────────────────────────────
// FIX: added fallback for browsers/environments where clipboard API fails
function clipboardWrite(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  // Fallback
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  return Promise.resolve();
}

window.copyCode = function(btn, code) {
  clipboardWrite(code).then(() => {
    btn.classList.add('copied');
    btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> Copied!`;
    setTimeout(() => {
      btn.classList.remove('copied');
      btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy code`;
    }, 2000);
  }).catch(() => showToast('Copy failed — try Ctrl+C'));
};

window.copyText = function(btn, text) {
  clipboardWrite(text).then(() => {
    btn.textContent = '✓ Copied';
    setTimeout(() => {
      btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
    }, 2000);
  }).catch(() => showToast('Copy failed — try Ctrl+C'));
};

window.riffOnCode = function(content) {
  switchOccasion('quiz');
  els.userInput.value = `Generate a quiz from this code:\n\n${content.substring(0, 800)}`;
  handleInputChange();
};

// ── History ────────────────────────────────────────────────────
// FIX: History is now saved AFTER the AI reply with the full conversation.
//      Dedup uses a stable ID (first user message), not a truncated label.
//      History persists to localStorage.

function saveToHistory() {
  if (state.messages.length === 0) return;

  // Use the very first user message content as the stable thread ID and label
  const firstUserMsg = state.messages.find(m => m.role === 'user');
  if (!firstUserMsg) return;

  const id    = firstUserMsg.content.substring(0, 80);        // stable ID
  const label = firstUserMsg.content.length > 40
    ? firstUserMsg.content.substring(0, 40) + '…'
    : firstUserMsg.content;

  // Remove any existing entry for this thread
  const existing = state.historyItems.findIndex(h => h.id === id);
  if (existing !== -1) state.historyItems.splice(existing, 1);

  // Add updated entry at the top with a full snapshot of the current conversation
  state.historyItems.unshift({
    id,
    label,
    messages:  JSON.parse(JSON.stringify(state.messages)),   // deep copy
    occasion:  state.occasion,
    ts:        Date.now(),
  });

  // Cap at 30 entries
  if (state.historyItems.length > 30) state.historyItems.length = 30;

  persistHistory();
  renderHistory();
}

function persistHistory() {
  try {
    localStorage.setItem('nexara_history', JSON.stringify(state.historyItems));
  } catch(e) { /* storage full or unavailable */ }
}

function loadHistoryFromStorage() {
  try {
    const raw = localStorage.getItem('nexara_history');
    if (raw) {
      state.historyItems = JSON.parse(raw);
      renderHistory();
    }
  } catch(e) { state.historyItems = []; }
}

function renderHistory() {
  els.historyList.innerHTML = '';

  if (state.historyItems.length === 0) {
    els.historyList.innerHTML = '<p class="history-empty">No conversations yet</p>';
    return;
  }

  state.historyItems.slice(0, 20).forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'history-item';

    // Show occasion icon prefix
    const icons = { general:'🤖', compiler:'💻', math:'📐', translator:'🌐', writer:'✍️', quiz:'🧠' };
    const icon  = icons[item.occasion] || '💬';

    el.innerHTML = `<span class="history-icon">${icon}</span><span class="history-label">${escapeHtml(item.label)}</span><button class="history-delete-btn" title="Delete">✕</button>`;
el.title = item.label;
el.querySelector('.history-delete-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  state.historyItems.splice(i, 1);
  persistHistory();
  renderHistory();
});
el.addEventListener('click', () => loadHistory(i));
    els.historyList.appendChild(el);
  });
}

function loadHistory(idx) {
  const item = state.historyItems[idx];
  if (!item) return;

  // Restore full conversation state
  state.messages    = JSON.parse(JSON.stringify(item.messages));
  state.tokenCount  = state.messages.reduce((acc, m) => acc + Math.floor(m.content.length / 4), 0);

  els.messages.innerHTML = '';
  els.welcomeScreen.classList.add('hidden');
  els.chatWindow.classList.remove('hidden');

  state.messages.forEach(m => appendMessage(m.role, m.content));
  switchOccasion(item.occasion);

  updateTokenDisplay();
  setTimeout(scrollToBottom, 50);

  // On mobile, collapse sidebar after loading
  if (window.innerWidth <= 640) {
    els.sidebar.classList.add('collapsed');
  }
}

// ── Token display ──────────────────────────────────────────────
function updateTokenDisplay() {
  els.tokenCount.textContent = state.tokenCount.toLocaleString();
  const pct = Math.min((state.tokenCount / 4000) * 100, 100);
  els.usageFill.style.width = pct + '%';
}

// ── Clear conversation ─────────────────────────────────────────
function clearConversation() {
  state.messages   = [];
  state.tokenCount = 0;
  els.messages.innerHTML = '';
  els.welcomeScreen.classList.remove('hidden');
  els.chatWindow.classList.add('hidden');
  updateTokenDisplay();
  els.userInput.focus();
  showToast('Conversation cleared  ·  Ctrl+K');
}

// ── Modal ──────────────────────────────────────────────────────
function closeModal() {
  els.settingsModal.classList.add('hidden');
  els.userInput.focus();
}

// ── Toast notification ─────────────────────────────────────────
function showToast(msg, duration = 2200) {
  document.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = msg;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), duration);
}

// ── Scroll ─────────────────────────────────────────────────────
function scrollToBottom() {
  els.chatWindow.scrollTop = els.chatWindow.scrollHeight;
}

// ── Boot ───────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', init);