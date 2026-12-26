(() => {
  'use strict';

  const STORE_KEY = 'jurnal-v1';
  const AI_DEFAULT_MODEL = 'gemini-3.8-flash';
  const AI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
  const REST_SECONDS = 90;
  const STEPS_TARGET = 8000;
  const WATER_TARGET = 2000;
  const WATER_GLASS = 250;
  const RING_CIRCUMFERENCE = 2 * Math.PI * 52;

  // ---------------------------------------------------------------- helpers
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const pad = (n) => String(n).padStart(2, '0');

  function dateStr(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function todayStr() { return dateStr(new Date()); }

  function formatQty(n) {
    return String(Math.round(n * 100) / 100).replace('.', ',');
  }

  function formatDate(iso) {
    const today = todayStr();
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (iso === today) return 'Astăzi';
    if (iso === dateStr(y)) return 'Ieri';
    const d = new Date(iso + 'T12:00:00');
    return d.toLocaleDateString('ro-RO', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }

  const hasMacros = (f) => f && (f.protein != null || f.carbs != null || f.fat != null);
  function macroLine(f) {
    const parts = [];
    if (f.protein != null) parts.push('P ' + Math.round(f.protein) + ' g');
    if (f.carbs != null) parts.push('C ' + Math.round(f.carbs) + ' g');
    if (f.fat != null) parts.push('G ' + Math.round(f.fat) + ' g');
    return parts.join(' · ');
  }

  // ---------------------------------------------------------------- state
  const state = {
    profile: null,
    foods: [],
    meals: [],
    workouts: [],
    steps: { date: '', count: 0 },
    water: { date: '', ml: 0 },
    supplements: [],
    weekly: null,
    ai: { key: '', model: AI_DEFAULT_MODEL },
    aiChat: [],
    aiChatProposal: null,
    aiPlan: null,
    coachChat: [],
    coachLastCheck: '',
  };

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      state.profile = data.profile || null;
      state.foods = Array.isArray(data.foods) ? data.foods : [];
      state.meals = Array.isArray(data.meals) ? data.meals : [];
      state.workouts = Array.isArray(data.workouts) ? data.workouts : [];
      if (data.ai && typeof data.ai === 'object') {
        state.ai = { key: String(data.ai.key || ''), model: String(data.ai.model || AI_DEFAULT_MODEL) };
      }
      state.aiChat = Array.isArray(data.aiChat)
        ? data.aiChat.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
        : [];
      state.coachChat = Array.isArray(data.coachChat)
        ? data.coachChat.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string').slice(-60)
        : [];
      state.coachLastCheck = typeof data.coachLastCheck === 'string' ? data.coachLastCheck : '';
      const okPlan = (x) => x && typeof x === 'object' && Number(x.target) > 0;
      state.aiChatProposal = okPlan(data.aiChatProposal)
        ? { target: Math.round(data.aiChatProposal.target), protein: Math.round(data.aiChatProposal.protein) || 0, carbs: Math.round(data.aiChatProposal.carbs) || 0, fat: Math.round(data.aiChatProposal.fat) || 0, summary: String(data.aiChatProposal.summary || '') }
        : null;
      state.aiPlan = okPlan(data.aiPlan)
        ? { target: Math.round(data.aiPlan.target), protein: Math.round(data.aiPlan.protein) || 0, carbs: Math.round(data.aiPlan.carbs) || 0, fat: Math.round(data.aiPlan.fat) || 0, summary: String(data.aiPlan.summary || '') }
        : null;
      if (data.steps && typeof data.steps === 'object') {
        state.steps = { date: String(data.steps.date || ''), count: Math.max(0, Math.round(Number(data.steps.count) || 0)) };
      }
      if (data.water && typeof data.water === 'object') {
        state.water = { date: String(data.water.date || ''), ml: Math.max(0, Math.round(Number(data.water.ml) || 0)) };
      }
      if (data.weekly && typeof data.weekly === 'object' && typeof data.weekly.text === 'string' && data.weekly.text.trim()) {
        state.weekly = {
          text: data.weekly.text.slice(0, 1500),
          tips: Array.isArray(data.weekly.tips)
            ? data.weekly.tips.filter((t) => typeof t === 'string' && t.trim()).slice(0, 4).map((t) => t.slice(0, 300))
            : [],
          at: Number(data.weekly.at) || 0,
        };
      }
      state.supplements = Array.isArray(data.supplements)
        ? data.supplements
          .filter((s) => s && typeof s === 'object' && typeof s.name === 'string' && s.name.trim())
          .map((s) => ({
            id: String(s.id || uid()),
            name: s.name.trim().slice(0, 40),
            time: /^\d{2}:\d{2}$/.test(s.time) ? s.time : '08:00',
            takenDate: s.takenDate ? String(s.takenDate) : '',
          }))
        : [];
    } catch (e) {
      console.warn('Nu am putut citi datele salate.', e);
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      alert('Nu am putut salva datele în browser.');
    }
  }

  // ---------------------------------------------------------------- photos (IndexedDB)
  let dbPromise = null;
  function openPhotoDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) { reject(new Error('IndexedDB lipsă')); return; }
        const req = indexedDB.open('jurnal-poze', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('photos');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  function photoTx(mode, fn) {
    return openPhotoDb()
      .then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction('photos', mode);
        const req = fn(tx.objectStore('photos'));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
      }))
      .catch(() => undefined);
  }
  const savePhoto = (id, data) => photoTx('readwrite', (s) => s.put(data, id));
  const getPhoto = (id) => photoTx('readonly', (s) => s.get(id));
  const deletePhoto = (id) => photoTx('readwrite', (s) => s.delete(id));

  const photoCache = new Map();

  function compressImage(file, maxSize = 640) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Poză invalidă')); };
      img.src = url;
    });
  }

  // ---------------------------------------------------------------- calories math
  function calcCalories(p) {
    const bmrRaw = 10 * p.weight + 6.25 * p.height - 5 * p.age + (p.sex === 'f' ? -161 : 5);
    const bmr = Math.round(bmrRaw);
    const tdee = Math.round(bmrRaw * p.activity);
    const min = p.sex === 'f' ? 1200 : 1500;
    const target = Math.max(min, Math.round(tdee + p.goal));
    return { bmr, tdee, target };
  }

  function calcMacros(p, target) {
    const protein = Math.round(p.weight * (p.goal < 0 ? 2.0 : 1.8));
    const fat = Math.round((target * 0.25) / 9);
    const carbs = Math.max(0, Math.round((target - protein * 4 - fat * 9) / 4));
    return { protein, carbs, fat };
  }

  // The AI plan (agreed in the profile chat) replaces the formula values when it exists.
  function effectiveTargets(p) {
    if (state.aiPlan && state.aiPlan.target > 0) {
      const a = state.aiPlan;
      return { target: a.target, macros: { protein: a.protein, carbs: a.carbs, fat: a.fat }, fromAI: true };
    }
    const c = calcCalories(p);
    return { target: c.target, macros: calcMacros(p, c.target), fromAI: false };
  }

  // ---------------------------------------------------------------- AI (Google Gemini)
  const AI_PROMPT = `Ești un nutriționist. Estimează valorile nutriționale pentru mâncarea descrisă sau din poză.
Utilizatorul scrie de obicei ingredientele cu gramaje (ex: „200 g piept de pui, 150 g orez fiert, 15 g ulei de măsline”). Calculează separat fiecare ingredient pentru gramajul dat (pentru alimentele gătite folosește valorile pentru cel gătit; dacă nu scrie „fiert/copt”, presupune crud), apoi adună totul.
Dacă nu are gramaje, presupune o porție normală pentru o persoană.
Dacă primești „Porție sau gramaj aproximativ” (ex: „250 g”, „o farfurie medie”, „jumătate”), folosește-l pentru a estima cantitatea.
Dacă are poză și nu are gramaje, uită-te atent la poză: identifică felurile de mâncare, estimează masa porției în grame din farfurie și calculează după acea estimare. Spune masa aproximativă în explicație (ex: „~350 g: omletă din 2 ouă, pâine”).
Reguli: nume scurt în română (maxim 50 de caractere), fără gramaje; caloriile și gramele se rotunjesc la numere întregi; explicația are maximum 12 cuvinte în română.
Dacă are și poză, verifică descrierea cu poza. Răspunde doar cu JSON conform schemei.`;

  const FOOD_SCHEMA = {
    type: 'OBJECT',
    properties: {
      nume: { type: 'STRING' },
      calorii: { type: 'NUMBER' },
      proteine_g: { type: 'NUMBER' },
      carbohidrati_g: { type: 'NUMBER' },
      grasimi_g: { type: 'NUMBER' },
      explicatie: { type: 'STRING' },
    },
    required: ['nume', 'calorii', 'proteine_g', 'carbohidrati_g', 'grasimi_g'],
  };

  async function aiRequest(contents, model, schema, systemText) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      contents,
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json', responseSchema: schema },
    };
    if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': state.ai.key },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error('Nu am putut contacta serviciul AI. Verifică internetul.');
    }
    if (!res.ok) {
      let msg = '';
      try { const j = await res.json(); msg = (j.error && j.error.message) || ''; } catch (e) { /* ignoră */ }
      const err = new Error(msg || ('Eroare ' + res.status));
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const cand = data.candidates && data.candidates[0];
    const text = cand && cand.content && (cand.content.parts || []).map((x) => x.text || '').join('');
    if (!text) throw new Error('AI nu a răspuns. Încearcă din nou.');
    return text;
  }

  async function aiJson(contents, schema, systemText) {
    const primary = state.ai.model || AI_DEFAULT_MODEL;
    let text;
    try {
      text = await aiRequest(contents, primary, schema, systemText);
    } catch (err) {
      if (err.status === 404 && primary !== AI_FALLBACK_MODEL) {
        text = await aiRequest(contents, AI_FALLBACK_MODEL, schema, systemText);
      } else {
        throw err;
      }
    }
    const clean = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(clean); } catch (e) { throw new Error('Răspunsul AI nu a putut fi citit. Încearcă din nou.'); }
  }

  async function analyzeFood(description, imageDataUrl, ingredients, portion) {
    if (!state.ai.key) {
      const e = new Error('Lipsește cheia AI.');
      e.code = 'nokey';
      throw e;
    }
    const context = [];
    if (ingredients) context.push('Ingrediente: ' + ingredients);
    if (portion) context.push('Porție sau gramaj aproximativ: ' + portion);
    if (description) context.push('Nume: ' + description);
    const parts = [{ text: AI_PROMPT + (context.length ? '\n' + context.join('\n') : '') }];
    if (imageDataUrl) {
      const m = /^data:([^;]+);base64,(.*)$/.exec(imageDataUrl);
      if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
    }
    const obj = await aiJson([{ role: 'user', parts }], FOOD_SCHEMA);
    const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? n : 0; };
    return {
      name: String(obj.nume || '').slice(0, 60).trim() || 'Mâncare',
      calories: num(obj.calorii),
      protein: num(obj.proteine_g),
      carbs: num(obj.carbohidrati_g),
      fat: num(obj.grasimi_g),
      note: String(obj.explicatie || '').slice(0, 120),
    };
  }

  function aiErrorMessage(err) {
    if (err && err.code === 'nokey') return 'Adaugă întâi cheia AI în tabul Profil.';
    const s = err && err.status;
    if (s === 400 || s === 401 || s === 403) return 'Cheia AI nu este validă sau nu are acces. Verifică cheia în Profil.';
    if (s === 429) return 'Prea multe cereri AI acum. Așteaptă un minut și încearcă din nou.';
    if (s === 404) return 'Modelul AI nu este disponibil. Alege alt model în Profil.';
    if (s >= 500) return 'Serviciul AI are o problemă acum. Încearcă peste câteva momente.';
    return (err && err.message) || 'Estimarea AI nu a reușit.';
  }

  // ---- AI chat: agree on the daily target in the profile tab
  const CHAT_SYSTEM = `Ești un antrenor de nutriție prietenos și practic. Vorbești în română simplă.
Ajută utilizatorul să-și stabilească ținta zilnică de calorii și de macronutrienți.

Reguli:
- Scrie ca într-un chat: mesaje scurte, maximum 70 de cuvinte, fără liste lungi.
- Pune cel mult 2 întrebări pe răspuns. Află ce vrea: slăbit, menținere sau creștere, în cât timp, cum mănâncă de obicei, dacă face sală, ce alimente nu-i plac, la ce ore mănâncă.
- Pornește de la calculul orientativ și ajustează-l după ce afli detalii.
- Limite sigure: nu propune sub 1200 kcal pe zi pentru femei sau sub 1500 kcal pe zi pentru bărbați. Deficitul să nu depășească 700 kcal pe zi, surplusul să nu depășească 600 kcal pe zi.
- Proteine: 1,6–2,2 g pe kg de greutate. Grăsimi: minimum 0,7 g pe kg. Restul de calorii vin din carbohidrați.
- Cere confirmarea utilizatorului. Când spune „da” sau că e mulțumit, pune gata = true. Altfel gata = false și dă cea mai bună propunere curentă.
- Pune mereu în calorii, proteine_g, carbohidrati_g, grasimi_g propunerea curentă (numere întregi), iar în rezumat o explicație de maximum 2 propoziții despre de ce ținta i se potrivește.
- Când dai planul, spune utilizatorului să apese butonul „Aplică planul”.
- Nu da sfaturi medicale. Dacă apar probleme de sănătate, spune să întrebe medicul.
- Răspunde doar cu JSON conform schemei.`;

  const CHAT_SCHEMA = {
    type: 'OBJECT',
    properties: {
      raspuns: { type: 'STRING' },
      gata: { type: 'BOOLEAN' },
      calorii: { type: 'NUMBER' },
      proteine_g: { type: 'NUMBER' },
      carbohidrati_g: { type: 'NUMBER' },
      grasimi_g: { type: 'NUMBER' },
      rezumat: { type: 'STRING' },
    },
    required: ['raspuns', 'gata', 'calorii', 'proteine_g', 'carbohidrati_g', 'grasimi_g', 'rezumat'],
  };

  function optionText(sel, value) {
    const opt = Array.from($(sel).options).find((o) => Number(o.value) === Number(value));
    return opt ? opt.textContent : String(value);
  }

  function profileContext() {
    const p = state.profile;
    const c = calcCalories(p);
    const m = calcMacros(p, c.target);
    const lines = [
      'Datele utilizatorului (din formularul de profil):',
      `- Sex: ${p.sex === 'f' ? 'femeie' : 'bărbat'}; vârstă: ${p.age} ani; înălțime: ${p.height} cm; greutate: ${p.weight} kg.`,
      `- Nivel de activitate ales: ${optionText('#pActivity', p.activity)}.`,
      `- Obiectiv ales în formular: ${optionText('#pGoal', p.goal)}.`,
      `- Calcul orientativ Mifflin-St Jeor: metabolism bazal ${c.bmr} kcal, întreținere ${c.tdee} kcal, țintă ${c.target} kcal; proteine ${m.protein} g, carbohidrați ${m.carbs} g, grăsimi ${m.fat} g.`,
    ];
    if (state.aiPlan) lines.push(`- Plan aplicat acum: ${state.aiPlan.target} kcal; proteine ${state.aiPlan.protein} g, carbohidrați ${state.aiPlan.carbs} g, grăsimi ${state.aiPlan.fat} g.`);
    return lines.join('\n');
  }

  let chatBusy = false;

  function setChatStatus(text, kind) {
    const el = $('#aiChatStatus');
    el.className = 'hint' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  function renderProposal() {
    const pr = state.aiChatProposal;
    const box = $('#aiPlanBox');
    if (!pr) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    $('#aiPlanValues').textContent = `${pr.target} kcal · Proteine ${pr.protein} g · Carbohidrați ${pr.carbs} g · Grăsimi ${pr.fat} g`;
    $('#aiPlanSummary').textContent = pr.summary || '';
    const a = state.aiPlan;
    const applied = !!(a && a.target === pr.target && a.protein === pr.protein && a.carbs === pr.carbs && a.fat === pr.fat);
    const btn = $('#aiPlanApply');
    btn.disabled = applied || chatBusy;
    btn.textContent = applied ? 'Plan aplicat ✓' : 'Aplică planul';
  }

  function renderChat() {
    const box = $('#aiChat');
    if (!state.aiChat.length) {
      box.innerHTML = '<p class="chat-empty muted small">Nicio conversație încă. Scrie mai jos ce vrei să realizezi.</p>';
    } else {
      box.innerHTML = state.aiChat.map((m) =>
        `<div class="bubble ${m.role === 'user' ? 'user' : 'assistant'}">${esc(m.text)}</div>`
      ).join('');
    }
    box.scrollTop = box.scrollHeight;
    renderProposal();
  }

  async function sendChat(text) {
    if (chatBusy) return;
    if (!state.ai.key) {
      setChatStatus('Adaugă întâi cheia AI, mai jos la „Estimare cu AI”.', 'warn');
      return;
    }
    if (!state.profile) {
      setChatStatus('Completează și salvează profilul întâi, ca să am de unde pleca.', 'warn');
      return;
    }

    chatBusy = true;
    $('#aiChatSend').disabled = true;
    setChatStatus('Scriu răspunsul…');
    state.aiChat.push({ role: 'user', text });
    save();
    renderChat();
    renderProposal();

    try {
      const contents = state.aiChat.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.text }],
      }));
      const obj = await aiJson(contents, CHAT_SCHEMA, CHAT_SYSTEM + '\n\n' + profileContext());
      const reply = String(obj.raspuns || '').trim();
      if (!reply) throw new Error('AI nu a răspuns. Încearcă din nou.');
      state.aiChat.push({ role: 'assistant', text: reply.slice(0, 1500) });
      const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
      const target = num(obj.calorii);
      const protein = num(obj.proteine_g);
      const carbs = num(obj.carbohidrati_g);
      const fat = num(obj.grasimi_g);
      if (target >= 800 && protein > 0 && carbs > 0 && fat > 0) {
        state.aiChatProposal = { target, protein, carbs, fat, summary: String(obj.rezumat || '').slice(0, 300) };
      }
      save();
      setChatStatus('');
    } catch (err) {
      // Scoatem mesajul din conversație ca utilizatorul să-l poată trimite din nou.
      state.aiChat.pop();
      $('#aiChatInput').value = text;
      save();
      renderChat();
      setChatStatus(aiErrorMessage(err), 'warn');
    } finally {
      chatBusy = false;
      $('#aiChatSend').disabled = false;
      renderChat();
      renderProposal();
    }
  }

  // ---------------------------------------------------------------- tabs
  function showTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    $$('.bottomnav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    window.scrollTo(0, 0);
    if (name === 'coach') maybeCoachCheckin();
  }

  // ================================================================ FOOD
  function selectedMeal() {
    const id = $('#mealSelect').value;
    return state.meals.find((m) => m.id === id) || null;
  }

  function renderMeals() {
    const sel = $('#mealSelect');
    const prev = sel.value;
    sel.innerHTML = '<option value="">— Fără masă obișnuită —</option>' +
      state.meals.map((m) => {
        const macros = hasMacros(m.macros) ? ` · ${macroLine(m.macros)}` : '';
        return `<option value="${esc(m.id)}">${esc(m.name)} (${m.calories} kcal / porție${macros})</option>`;
      }).join('');
    if (state.meals.some((m) => m.id === prev)) sel.value = prev;
  }

  function syncMealUI() {
    const m = selectedMeal();
    $('#qtyWrap').classList.toggle('hidden', !m);
    $('#mealDelete').classList.toggle('hidden', !m);
    if (!m) $('#foodQty').value = 1;
  }

  function setMacroInputs(macros, q = 1) {
    const vals = ['#foodProt', '#foodCarb', '#foodFat'];
    const keys = ['protein', 'carbs', 'fat'];
    vals.forEach((sel, i) => {
      const v = macros && macros[keys[i]] != null ? Math.round(macros[keys[i]] * q) : '';
      $(sel).value = v;
    });
  }

  function readMacroInputs() {
    const raw = [$('#foodProt').value, $('#foodCarb').value, $('#foodFat').value];
    if (raw.every((v) => v === '')) return null;
    const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? n : 0; };
    return { protein: num(raw[0]), carbs: num(raw[1]), fat: num(raw[2]) };
  }

  function renderSummary(items) {
    const consumed = items.reduce((s, f) => s + (Number(f.calories) || 0), 0);
    $('#consumed').textContent = consumed;

    const totals = { protein: 0, carbs: 0, fat: 0 };
    let withMacros = 0;
    items.forEach((f) => {
      if (!hasMacros(f)) return;
      withMacros++;
      totals.protein += Number(f.protein) || 0;
      totals.carbs += Number(f.carbs) || 0;
      totals.fat += Number(f.fat) || 0;
    });

    const p = state.profile;
    const noProfileHint = $('#noProfileHint');
    const overHint = $('#overHint');
    const bar = $('#progressBar');
    const remainingBox = $('#remainingBox');

    let macroTargets = null;
    let target = null;
    if (p) {
      const eff = effectiveTargets(p);
      target = eff.target;
      macroTargets = eff.macros;
    }

    const macroEls = [
      ['#mProt', '#mProtBar', 'protein'],
      ['#mCarb', '#mCarbBar', 'carbs'],
      ['#mFat', '#mFatBar', 'fat'],
    ];
    macroEls.forEach(([valSel, barSel, key]) => {
      const val = Math.round(totals[key]);
      const tgt = macroTargets ? macroTargets[key] : null;
      $(valSel).textContent = `${val} / ${tgt != null ? tgt + ' g' : '– g'}`;
      const pct = tgt ? Math.min(100, Math.round((val / tgt) * 100)) : 0;
      $(barSel).style.width = pct + '%';
    });
    $('#macroNote').classList.toggle('hidden', !(items.length > withMacros && withMacros > 0));

    if (!p) {
      $('#target').textContent = '–';
      $('#remaining').textContent = '–';
      $('#remainingLabel').textContent = 'Rămân';
      remainingBox.classList.remove('over');
      bar.style.width = '0%';
      bar.classList.remove('over');
      $('#ringFill').style.strokeDashoffset = RING_CIRCUMFERENCE;
      $('#ringFill').classList.remove('over');
      noProfileHint.classList.remove('hidden');
      overHint.classList.add('hidden');
      return;
    }

    $('#target').textContent = target;
    noProfileHint.classList.add('hidden');

    const remaining = target - consumed;
    const over = remaining < 0;
    const pct = Math.min(100, Math.round((consumed / target) * 100));
    $('#remainingLabel').textContent = over ? 'Peste țintă' : 'Rămân';
    $('#remaining').textContent = Math.abs(remaining);
    remainingBox.classList.toggle('over', over);
    bar.style.width = pct + '%';
    bar.classList.toggle('over', over);
    const ring = $('#ringFill');
    ring.style.strokeDashoffset = RING_CIRCUMFERENCE * (1 - pct / 100);
    ring.classList.toggle('over', over);
    if (over) {
      overHint.textContent = `Ai depășit ținta cu ${-remaining} kcal.`;
      overHint.classList.remove('hidden');
    } else {
      overHint.classList.add('hidden');
    }
  }

  function renderFood() {
    const today = todayStr();
    const items = state.foods
      .filter((f) => f.date === today)
      .sort((a, b) => b.createdAt - a.createdAt);

    const list = $('#foodList');
    list.innerHTML = items.map((f) => {
      const subParts = [];
      if (f.mealName) subParts.push(`${formatQty(f.portions || 1)} × ${esc(f.mealName)}`);
      if (hasMacros(f)) subParts.push(macroLine(f));
      const sub = subParts.join(' · ');
      const ing = f.ingredients ? `<div class="muted small ing-line">${esc(f.ingredients)}</div>` : '';
      return `
        <li class="item">
          ${f.photo ? `<button type="button" class="thumb" data-photo="${esc(f.id)}" title="Vezi poza" aria-label="Vezi poza"><img data-photo-img="${esc(f.id)}" alt=""></button>` : ''}
          <div class="item-main">
            <div class="item-name">${esc(f.name)}</div>
            ${ing}
            ${sub ? `<div class="muted small">${sub}</div>` : ''}
          </div>
          <div class="item-kcal">${Number(f.calories) || 0}<span class="small muted"> kcal</span></div>
          <button type="button" class="icon-btn danger" data-del-food="${esc(f.id)}" title="Șterge" aria-label="Șterge intrarea">✕</button>
        </li>`;
    }).join('');

    $('#foodEmpty').classList.toggle('hidden', items.length > 0);
    renderSummary(items);
    renderWeekCalories();

    // load photo thumbnails
    items.forEach(async (f) => {
      if (!f.photo) return;
      let src = photoCache.get(f.id);
      if (!src) {
        src = await getPhoto(f.id);
        if (src) photoCache.set(f.id, src);
      }
      const img = list.querySelector(`img[data-photo-img="${f.id}"]`);
      if (src && img) img.src = src;
    });
  }

  let pendingPhoto = null;
  let aiBusy = false;

  function setAiStatus(text, kind) {
    const el = $('#aiStatus');
    el.className = 'hint' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  async function runFoodAI(description, image, ingredients, portion) {
    if (aiBusy) return;
    aiBusy = true;
    const btn = $('#aiEstimate');
    btn.disabled = true;
    setAiStatus(image ? 'Analizez poza…' : (ingredients ? 'Calculez din ingrediente…' : 'Estimez…'));
    try {
      const est = await analyzeFood(description, image, ingredients, portion);
      $('#foodName').value = est.name;
      $('#foodCal').value = est.calories;
      $('#foodProt').value = est.protein;
      $('#foodCarb').value = est.carbs;
      $('#foodFat').value = est.fat;
      $('#mealSelect').value = '';
      syncMealUI();
      setAiStatus('Estimare AI' + (est.note ? ` (${est.note})` : '') + '. Verifică valorile și ajustează dacă e nevoie.', 'ok');
    } catch (err) {
      setAiStatus(aiErrorMessage(err), 'warn');
    } finally {
      aiBusy = false;
      btn.disabled = false;
    }
  }

  function clearFoodForm() {
    $('#foodForm').reset();
    $('#foodQty').value = 1;
    $('#mealSelect').value = '';
    $('#foodProt').value = '';
    $('#foodCarb').value = '';
    $('#foodFat').value = '';
    pendingPhoto = null;
    $('#photoPreviewWrap').classList.add('hidden');
    $('#photoPreview').removeAttribute('src');
    setAiStatus('');
    syncMealUI();
  }

  function initFood() {
    $('#mealSelect').addEventListener('change', () => {
      const m = selectedMeal();
      syncMealUI();
      if (m) {
        $('#foodName').value = m.name;
        $('#foodQty').value = 1;
        $('#foodCal').value = m.calories;
        setMacroInputs(m.macros, 1);
      }
    });

    $('#foodName').addEventListener('input', () => {
      const m = selectedMeal();
      if (m && $('#foodName').value.trim() !== m.name) {
        $('#mealSelect').value = '';
        syncMealUI();
      }
    });

    $('#foodQty').addEventListener('input', () => {
      const m = selectedMeal();
      if (!m) return;
      const q = parseFloat($('#foodQty').value);
      if (q > 0) {
        $('#foodCal').value = Math.round(m.calories * q);
        setMacroInputs(m.macros, q);
      }
    });

    $('#mealDelete').addEventListener('click', () => {
      const m = selectedMeal();
      if (!m) return;
      if (!confirm(`Ștergi masa obișnuită „${m.name}”?`)) return;
      state.meals = state.meals.filter((x) => x.id !== m.id);
      save();
      $('#mealSelect').value = '';
      renderMeals();
      syncMealUI();
    });

    $('#foodIngredients').addEventListener('input', () => {
      const m = selectedMeal();
      if (m) { $('#mealSelect').value = ''; syncMealUI(); }
    });

    $('#aiEstimate').addEventListener('click', () => {
      const ingredients = $('#foodIngredients').value.trim();
      const text = $('#foodName').value.trim();
      const portion = $('#foodPortion').value.trim();
      if (!ingredients && !text && !pendingPhoto) {
        alert('Scrie ce ai mâncat, ingredientele sau atașează o poză, apoi apasă „Estimează cu AI”.');
        $('#foodName').focus();
        return;
      }
      runFoodAI(text, pendingPhoto, ingredients, portion);
    });

    $('#barcodeBtn').addEventListener('click', openBarcode);
    $('#barcodeClose').addEventListener('click', closeBarcode);
    $('#barcodeManual').addEventListener('click', () => { closeBarcode(); manualBarcodeEntry(); });

    $('#foodPhoto').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        pendingPhoto = await compressImage(file);
        $('#photoPreview').src = pendingPhoto;
        $('#photoPreviewWrap').classList.remove('hidden');
      } catch (err) {
        alert('Poza nu a putut fi citită. Încearcă din nou.');
        return;
      }
      if (state.ai.key) {
        $('#mealSelect').value = '';
        syncMealUI();
        runFoodAI($('#foodName').value.trim(), pendingPhoto, $('#foodIngredients').value.trim(), $('#foodPortion').value.trim());
      } else {
        setAiStatus('Poza e atașată. Pentru estimare din poză, adaugă cheia AI în tabul Profil.', 'warn');
      }
    });

    $('#photoRemove').addEventListener('click', () => {
      pendingPhoto = null;
      $('#photoPreviewWrap').classList.add('hidden');
      $('#photoPreview').removeAttribute('src');
    });

    $('#saveMealBtn').addEventListener('click', () => {
      const name = $('#foodName').value.trim();
      const calRaw = $('#foodCal').value;
      const cal = Math.round(Number(calRaw));
      if (!name || calRaw === '' || !(cal >= 0)) {
        alert('Scrie întâi numele și caloriile, apoi salvează masa.');
        return;
      }
      const m = selectedMeal();
      const q = m ? (parseFloat($('#foodQty').value) || 1) : 1;
      const perPortion = Math.max(0, Math.round(cal / q));
      const macrosNow = readMacroInputs();
      const macros = macrosNow
        ? { protein: Math.round(macrosNow.protein / q), carbs: Math.round(macrosNow.carbs / q), fat: Math.round(macrosNow.fat / q) }
        : null;

      let meal = state.meals.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (meal) {
        if (!confirm(`Masa „${meal.name}” există deja. O actualizezi la ${perPortion} kcal pe porție?`)) return;
        meal.calories = perPortion;
        meal.macros = macros;
      } else {
        meal = { id: uid(), name, calories: perPortion, macros };
        state.meals.push(meal);
      }
      save();
      renderMeals();
      $('#mealSelect').value = meal.id;
      syncMealUI();
      $('#foodName').value = name;
      $('#foodCal').value = m && m.id === meal.id ? Math.round(perPortion * q) : perPortion;
      if (macros) setMacroInputs(macros, m && m.id === meal.id ? q : 1);
      if (m && m.id === meal.id) $('#foodQty').value = q;
    });

    $('#foodForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('#foodName').value.trim();
      const calRaw = $('#foodCal').value;
      const calories = Math.round(Number(calRaw));
      if (!name) {
        if ($('#foodIngredients').value.trim()) {
          alert('Apasă „✨ Estimează caloriile cu AI” ca să calculez numele și caloriile din ingrediente.');
        } else {
          $('#foodName').focus();
        }
        return;
      }
      if (calRaw === '' || !(calories >= 0)) {
        alert('Introdu un număr de calorii.');
        $('#foodCal').focus();
        return;
      }
      const m = selectedMeal();
      const q = m ? (parseFloat($('#foodQty').value) || 1) : 1;
      const macros = readMacroInputs();

      const entry = {
        id: uid(),
        date: todayStr(),
        name,
        calories,
        portions: m ? q : 1,
        mealName: m ? m.name : null,
        ingredients: $('#foodIngredients').value.trim(),
        protein: macros ? macros.protein : null,
        carbs: macros ? macros.carbs : null,
        fat: macros ? macros.fat : null,
        photo: false,
        createdAt: Date.now(),
      };
      if (pendingPhoto) {
        await savePhoto(entry.id, pendingPhoto);
        photoCache.set(entry.id, pendingPhoto);
        entry.photo = true;
      }
      state.foods.push(entry);
      save();
      clearFoodForm();
      renderFood();
    });

    $('#foodList').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del-food]');
      if (del) {
        const id = del.dataset.delFood;
        state.foods = state.foods.filter((f) => f.id !== id);
        save();
        photoCache.delete(id);
        deletePhoto(id);
        renderFood();
        return;
      }
      const thumb = e.target.closest('[data-photo]');
      if (thumb) {
        const id = thumb.dataset.photo;
        let src = photoCache.get(id);
        if (!src) {
          src = await getPhoto(id);
          if (src) photoCache.set(id, src);
        }
        if (src) {
          $('#viewerImg').src = src;
          $('#photoViewer').classList.remove('hidden');
        }
      }
    });

    $('#photoViewer').addEventListener('click', () => $('#photoViewer').classList.add('hidden'));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') $('#photoViewer').classList.add('hidden');
    });
  }

  // ---- barcode (OpenFoodFacts: bază gratuită, fără cheie)
  let barcodeStream = null;
  let barcodeTimer = null;
  let barcodeBusy = false;

  function stopBarcodeCamera() {
    if (barcodeTimer) { clearInterval(barcodeTimer); barcodeTimer = null; }
    if (barcodeStream) {
      barcodeStream.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* ignoră */ } });
      barcodeStream = null;
    }
    const video = $('#barcodeVideo');
    if (video) video.srcObject = null;
  }

  function closeBarcode() {
    stopBarcodeCamera();
    $('#barcodeModal').classList.add('hidden');
  }

  function manualBarcodeEntry() {
    const code = prompt('Scrie codul de bare de pe ambalaj (numerele de sub bare):');
    if (code === null) return;
    lookupBarcode(code);
  }

  async function openBarcode() {
    const modal = $('#barcodeModal');
    const status = $('#barcodeStatus');
    const canScan = ('BarcodeDetector' in window) && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
    if (!canScan) { manualBarcodeEntry(); return; }
    modal.classList.remove('hidden');
    status.textContent = 'Pornesc camera…';
    try {
      const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
      barcodeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      const video = $('#barcodeVideo');
      video.srcObject = barcodeStream;
      await video.play().catch(() => {});
      status.textContent = 'Îndreaptă camera spre codul de bare.';
      let last = 0;
      barcodeTimer = setInterval(async () => {
        if (Date.now() - last < 250) return;
        last = Date.now();
        try {
          const codes = await detector.detect(video);
          if (codes && codes.length && codes[0].rawValue) {
            const code = codes[0].rawValue;
            stopBarcodeCamera();
            modal.classList.add('hidden');
            lookupBarcode(code);
          }
        } catch (e) { /* încearcă din nou */ }
      }, 300);
    } catch (e) {
      stopBarcodeCamera();
      modal.classList.add('hidden');
      status.textContent = '';
      manualBarcodeEntry();
    }
  }

  async function lookupBarcode(code) {
    if (barcodeBusy) return;
    code = String(code || '').replace(/\D/g, '');
    if (code.length < 8) { alert('Codul de bare nu pare corect. Scrie toate cifrele.'); return; }
    barcodeBusy = true;
    setAiStatus('Caut produsul după codul de bare…');
    try {
      const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_ro,brands,nutriments,serving_quantity`);
      if (!res.ok) throw new Error('offline');
      const data = await res.json();
      if (!data || data.status !== 1 || !data.product) {
        setAiStatus('Nu am găsit produsul în baza de date. Scrie numele și valorile de pe etichetă.', 'warn');
        return;
      }
      const p = data.product;
      const n = p.nutriments || {};
      const name = String(p.product_name_ro || p.product_name || '').trim();
      if (!name) { setAiStatus('Produsul nu are nume în baza de date. Scrie-l tu.', 'warn'); return; }
      const kcal100 = Number(n['energy-kcal_100g'] != null ? n['energy-kcal_100g'] : (Number(n.energy_100g) || 0) / 4.184);
      const prot100 = Number(n.proteins_100g) || 0;
      const carb100 = Number(n.carbohydrates_100g) || 0;
      const fat100 = Number(n.fat_100g) || 0;
      if (!(kcal100 > 0)) { setAiStatus('Produsul nu are calorii în baza de date. Scrie valorile de pe etichetă.', 'warn'); return; }
      let grams = 0;
      const m = /(\d+(?:[.,]\d+)?)\s*(g|gr|grame|gram)\b/i.exec($('#foodPortion').value);
      if (m) grams = Number(m[1].replace(',', '.'));
      if (!(grams > 0)) {
        const def = Math.round(Number(p.serving_quantity) || 100) || 100;
        const ans = prompt(`Produs: ${name}\nCâte grame ai mâncat? (100 g = porție standard)`, String(def));
        if (ans === null) return;
        grams = Number(String(ans).replace(',', '.'));
      }
      if (!(grams > 0)) {
        setAiStatus('Scrie câte grame ai mâncat la „Porție sau gramaj aproximativ” și încearcă din nou.', 'warn');
        return;
      }
      const q = grams / 100;
      const brand = String(p.brands || '').trim();
      const fullName = (name + (brand ? ' (' + brand.split(',')[0].trim() + ')' : '')).slice(0, 60);
      $('#foodName').value = fullName;
      $('#foodCal').value = Math.round(kcal100 * q);
      $('#foodProt').value = Math.round(prot100 * q);
      $('#foodCarb').value = Math.round(carb100 * q);
      $('#foodFat').value = Math.round(fat100 * q);
      $('#mealSelect').value = '';
      syncMealUI();
      setAiStatus(`Din codul de bare: ${name} · ${formatQty(grams)} g. Verifică valorile și adaugă.`, 'ok');
    } catch (e) {
      setAiStatus('Nu am putut căuta produsul (verifică internetul). Scrie numele și valorile de pe etichetă.', 'warn');
    } finally {
      barcodeBusy = false;
    }
  }

  // ================================================================ WORKOUTS
  const normName = (s) => String(s || '').trim().toLowerCase();

  // Accepts both the old format ({sets: 3, reps: 10, weight: 60}) and the new one ({sets: [{weight, reps}]}).
  function exSetsList(x) {
    if (Array.isArray(x.sets)) {
      return x.sets.map((s) => ({
        weight: Math.max(0, Number(s.weight) || 0),
        reps: Math.max(1, parseInt(s.reps, 10) || 1),
      }));
    }
    const n = Math.max(1, parseInt(x.sets, 10) || 1);
    const reps = Math.max(1, parseInt(x.reps, 10) || 1);
    const weight = Math.max(0, Number(x.weight) || 0);
    const out = [];
    for (let i = 0; i < n; i++) out.push({ weight, reps });
    return out;
  }

  function sortedWorkouts() {
    return [...state.workouts].sort((a, b) =>
      (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0)
    );
  }

  function findLastExercise(name) {
    const target = normName(name);
    if (!target) return null;
    for (const w of sortedWorkouts()) {
      const ex = (w.exercises || []).find((x) => normName(x.name) === target);
      if (ex) return { date: w.date, sets: exSetsList(ex) };
    }
    return null;
  }

  function formatSetsShort(sets) {
    return sets.map((s) => (s.weight > 0 ? formatQty(s.weight) + ' kg × ' : '') + s.reps).join(' · ');
  }

  function renumberSets(row) {
    $$('.set-row', row).forEach((r, i) => { $('.set-num', r).textContent = i + 1; });
  }

  function addSetRow(row, prefill) {
    const wrap = $('.sets', row);
    const el = document.createElement('div');
    el.className = 'set-row';
    el.innerHTML = `
      <span class="set-num"></span>
      <input class="set-weight" type="number" inputmode="decimal" step="0.5" min="0" placeholder="0" aria-label="Greutate (kg)">
      <input class="set-reps" type="number" inputmode="numeric" step="1" min="1" placeholder="10" aria-label="Repetări">
      <button type="button" class="set-check" title="Bifează seria făcută" aria-label="Serie făcută" aria-pressed="false">✓</button>
      <button type="button" class="icon-btn danger set-del" title="Scoate seria" aria-label="Scoate seria">✕</button>`;
    if (prefill) {
      if (prefill.weight > 0) $('.set-weight', el).value = prefill.weight;
      if (prefill.reps > 0) $('.set-reps', el).value = prefill.reps;
    }
    wrap.appendChild(el);
    renumberSets(row);
    return el;
  }

  function readSetRow(r) {
    return {
      weight: Math.max(0, parseFloat($('.set-weight', r).value) || 0),
      reps: parseInt($('.set-reps', r).value, 10) || 0,
    };
  }

  function updateLastHint(row) {
    const hint = $('.ex-last', row);
    const last = findLastExercise($('.ex-name', row).value);
    if (!last) {
      hint.classList.add('hidden');
      hint.textContent = '';
      return;
    }
    hint.innerHTML = `Ultima dată (${esc(formatDate(last.date))}): <strong>${esc(formatSetsShort(last.sets))}</strong>`;
    hint.classList.remove('hidden');
  }

  function addExerciseRow() {
    const row = document.createElement('div');
    row.className = 'exercise-row';
    row.innerHTML = `
      <div class="ex-top">
        <input class="ex-name" type="text" list="exerciseList" placeholder="Ex: Împins la piept" maxlength="40" aria-label="Exercițiu" autocomplete="off">
        <button type="button" class="icon-btn danger ex-remove" title="Șterge exercițiul" aria-label="Șterge exercițiul">✕</button>
      </div>
      <p class="ex-last muted small hidden"></p>
      <div class="sets-head" aria-hidden="true"><span>Serie</span><span>Kg</span><span>Repetări</span><span></span><span></span></div>
      <div class="sets"></div>
      <button type="button" class="btn ghost btn-sm ex-addset">+ Adaugă serie</button>`;
    $('#exerciseRows').appendChild(row);
    addSetRow(row);
    return row;
  }

  function resetWorkoutRows() {
    $('#exerciseRows').innerHTML = '';
    addExerciseRow();
  }

  // ---- rest timer
  let restEnd = 0;
  let restTick = null;

  function tickRest() {
    const left = Math.max(0, Math.ceil((restEnd - Date.now()) / 1000));
    $('#restLeft').textContent = Math.floor(left / 60) + ':' + pad(left % 60);
    if (left <= 0) stopRest();
  }
  function startRest(sec) {
    restEnd = Date.now() + sec * 1000;
    $('#restTimer').classList.remove('hidden');
    clearInterval(restTick);
    tickRest();
    restTick = setInterval(tickRest, 250);
  }
  function stopRest() {
    clearInterval(restTick);
    restTick = null;
    $('#restTimer').classList.add('hidden');
  }

  function renderWorkouts() {
    const items = sortedWorkouts();
    const list = $('#workoutList');
    list.innerHTML = items.map((w) => {
      let totalSets = 0;
      let volume = 0;
      const blocks = (w.exercises || []).map((x) => {
        const sets = exSetsList(x);
        totalSets += sets.length;
        volume += sets.reduce((s, st) => s + st.weight * st.reps, 0);
        return `<div class="ex-block">
          <div class="ex-block-name">${esc(x.name)}</div>
          <div class="set-chips">${sets.map((st, i) =>
            `<span class="set-chip"><span class="muted small">${i + 1}</span> ${st.weight > 0 ? formatQty(st.weight) + ' kg × ' : ''}${st.reps}</span>`
          ).join('')}</div>
        </div>`;
      }).join('');
      const stats = `${totalSets} ${totalSets === 1 ? 'serie' : 'serii'}` +
        (volume > 0 ? ` · ${Math.round(volume).toLocaleString('ro-RO')} kg volum` : '');
      return `
      <li class="session">
        <div class="session-head">
          <div>
            <strong>${esc(formatDate(w.date))}</strong>
            <div class="muted small">${stats}</div>
          </div>
          <button type="button" class="icon-btn danger" data-del-workout="${esc(w.id)}" title="Șterge antrenamentul" aria-label="Șterge antrenamentul">✕</button>
        </div>
        ${blocks}
      </li>`;
    }).join('');
    $('#workoutEmpty').classList.toggle('hidden', items.length > 0);
  }

  function initWorkouts() {
    $('#workoutDate').value = todayStr();
    resetWorkoutRows();

    $('#addExercise').addEventListener('click', () => {
      const row = addExerciseRow();
      $('.ex-name', row).focus();
    });

    $('#restAdd').addEventListener('click', () => {
      if (restTick) restEnd += 15000;
    });
    $('#restSkip').addEventListener('click', stopRest);

    $('#exerciseRows').addEventListener('click', (e) => {
      const row = e.target.closest('.exercise-row');
      if (!row) return;

      // remove exercise
      if (e.target.closest('.ex-remove')) {
        if ($$('.exercise-row').length <= 1) {
          $('.ex-name', row).value = '';
          $('.sets', row).innerHTML = '';
          addSetRow(row);
          updateLastHint(row);
        } else {
          row.remove();
        }
        return;
      }

      // add set (copies previous set values)
      if (e.target.closest('.ex-addset')) {
        const rows = $$('.set-row', row);
        const last = rows[rows.length - 1];
        const prefill = last ? readSetRow(last) : null;
        const el = addSetRow(row, prefill);
        $('.set-weight', el).focus();
        return;
      }

      // remove set
      const del = e.target.closest('.set-del');
      if (del) {
        const setEl = del.closest('.set-row');
        if ($$('.set-row', row).length <= 1) {
          $('.set-weight', setEl).value = '';
          $('.set-reps', setEl).value = '';
          setEl.classList.remove('done');
          $('.set-check', setEl).setAttribute('aria-pressed', 'false');
        } else {
          setEl.remove();
        }
        renumberSets(row);
        return;
      }

      // check set done -> start rest, and add a new set row if it was the last one
      const check = e.target.closest('.set-check');
      if (check) {
        const setEl = check.closest('.set-row');
        const on = !setEl.classList.contains('done');
        setEl.classList.toggle('done', on);
        check.setAttribute('aria-pressed', String(on));
        if (!on) return;
        const val = readSetRow(setEl);
        if (!(val.reps >= 1)) {
          setEl.classList.remove('done');
          check.setAttribute('aria-pressed', 'false');
          $('.set-reps', setEl).focus();
          return;
        }
        startRest(REST_SECONDS);
        const rows = $$('.set-row', row);
        if (setEl === rows[rows.length - 1]) {
          addSetRow(row, val);
        }
      }
    });

    $('#exerciseRows').addEventListener('change', (e) => {
      if (e.target.classList.contains('ex-name')) {
        updateLastHint(e.target.closest('.exercise-row'));
      }
    });

    $('#workoutForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const date = $('#workoutDate').value;
      if (!date) { alert('Alege data antrenamentului.'); return; }

      const exercises = [];
      for (const row of $$('.exercise-row')) {
        const name = $('.ex-name', row).value.trim();
        const allSets = $$('.set-row', row)
          .map((r) => Object.assign(readSetRow(r), { done: r.classList.contains('done') }))
          .filter((s) => s.reps >= 1);

        if (!name) {
          if (allSets.length === 0) continue; // rând gol, îl ignorăm
          $('.ex-name', row).focus();
          alert('Scrie numele exercițiului.');
          return;
        }
        if (allSets.length === 0) {
          alert(`Completează cel puțin o serie cu repetări pentru „${name}”.`);
          $('.set-reps', row).focus();
          return;
        }
        const doneSets = allSets.filter((s) => s.done);
        const chosen = doneSets.length ? doneSets : allSets;
        exercises.push({ name, sets: chosen.map((s) => ({ weight: s.weight, reps: s.reps })) });
      }
      if (exercises.length === 0) { alert('Adaugă cel puțin un exercițiu cu o serie.'); return; }

      state.workouts.push({ id: uid(), date, exercises, createdAt: Date.now() });
      save();
      resetWorkoutRows();
      renderWorkouts();
      renderGymProgress();
      stopRest();
      $('#workoutDate').value = todayStr();
    });

    $('#workoutList').addEventListener('click', (e) => {
      const del = e.target.closest('[data-del-workout]');
      if (!del) return;
      const id = del.dataset.delWorkout;
      const w = state.workouts.find((x) => x.id === id);
      if (!w) return;
      if (!confirm(`Ștergi antrenamentul din ${formatDate(w.date)}?`)) return;
      state.workouts = state.workouts.filter((x) => x.id !== id);
      save();
      renderWorkouts();
      renderGymProgress();
    });
  }

  // ================================================================ PROFILE
  function renderProfile() {
    const p = state.profile;
    const form = $('#profileForm');

    if (p) {
      $$('input[name="sex"]', form).forEach((r) => { r.checked = r.value === p.sex; });
      $('#pAge').value = p.age;
      $('#pHeight').value = p.height;
      $('#pWeight').value = p.weight;
      $('#pActivity').value = String(p.activity);
      $('#pGoal').value = String(p.goal);
    }

    const card = $('#resultCard');
    if (p) {
      const c = calcCalories(p);
      const eff = effectiveTargets(p);
      const m = eff.macros;
      $('#rBmr').textContent = c.bmr + ' kcal';
      $('#rTdee').textContent = c.tdee + ' kcal';
      $('#rTarget').textContent = eff.target + ' kcal';
      $('#rMacros').textContent = `Proteine ${m.protein} g · Carbohidrați ${m.carbs} g · Grăsimi ${m.fat} g`;
      const planNote = $('#rPlanNote');
      if (eff.fromAI) {
        planNote.textContent = 'Țintă stabilită cu AI' + (state.aiPlan.summary ? ': ' + state.aiPlan.summary : '.');
        planNote.classList.remove('hidden');
      } else {
        planNote.classList.add('hidden');
      }
      $('#planClear').classList.toggle('hidden', !eff.fromAI);
      card.classList.remove('hidden');
    } else {
      card.classList.add('hidden');
    }
    renderProposal();

    const keyInput = $('#aiKey');
    keyInput.value = state.ai.key || '';
    const modelSel = $('#aiModel');
    if (state.ai.model && !Array.from(modelSel.options).some((o) => o.value === state.ai.model)) {
      const opt = document.createElement('option');
      opt.value = state.ai.model;
      opt.textContent = state.ai.model;
      modelSel.appendChild(opt);
    }
    if (state.ai.model) modelSel.value = state.ai.model;
    $('#aiProfileStatus').textContent = state.ai.key ? 'Cheia AI este salvată în acest browser.' : 'Fără cheie, estimarea cu AI nu funcționează.';
  }

  function initProfile() {
    $('#profileForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const sexEl = $('input[name="sex"]:checked', $('#profileForm'));
      const age = parseInt($('#pAge').value, 10);
      const height = parseFloat($('#pHeight').value);
      const weight = parseFloat($('#pWeight').value);
      const activity = parseFloat($('#pActivity').value);
      const goal = parseFloat($('#pGoal').value);

      if (!(age >= 10 && age <= 100) || !(height >= 100 && height <= 250) || !(weight >= 30 && weight <= 300)) {
        alert('Verifică vârsta, înălțimea și greutatea.');
        return;
      }
      state.profile = { sex: sexEl ? sexEl.value : 'm', age, height, weight, activity, goal };
      save();
      renderProfile();
      renderFood();
      alert('Profilul a fost salvat. Ținta zilnică este ' + effectiveTargets(state.profile).target + ' kcal.');
    });

    $('#aiChatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (chatBusy) return;
      const input = $('#aiChatInput');
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      input.value = '';
      sendChat(text);
    });

    $('#aiChatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('#aiChatForm').requestSubmit();
      }
    });

    $('#aiChatReset').addEventListener('click', () => {
      if (state.aiChat.length && !confirm('Ștergi conversația și propunerea curentă?')) return;
      state.aiChat = [];
      state.aiChatProposal = null;
      save();
      setChatStatus('');
      renderChat();
    });

    $('#aiPlanApply').addEventListener('click', () => {
      const pr = state.aiChatProposal;
      if (!pr) return;
      const same = state.aiPlan && state.aiPlan.target === pr.target && state.aiPlan.protein === pr.protein && state.aiPlan.carbs === pr.carbs && state.aiPlan.fat === pr.fat;
      if (same) return;
      state.aiPlan = { target: pr.target, protein: pr.protein, carbs: pr.carbs, fat: pr.fat, summary: pr.summary || '' };
      save();
      renderProfile();
      renderFood();
      setChatStatus(`Plan aplicat: ${pr.target} kcal pe zi. Îl poți schimba din chat sau cu „Revino la calculul standard”.`, 'ok');
    });

    $('#planClear').addEventListener('click', () => {
      if (!state.aiPlan) return;
      if (!confirm('Revii la calculul standard, făcut din profil?')) return;
      state.aiPlan = null;
      save();
      renderProfile();
      renderFood();
      setChatStatus('Planul AI a fost scos. Folosesc calculul din profil.', 'ok');
    });

    $('#aiSave').addEventListener('click', () => {
      const key = $('#aiKey').value.trim();
      if (!key) {
        alert('Lipește cheia API Gemini.');
        $('#aiKey').focus();
        return;
      }
      state.ai = { key, model: $('#aiModel').value || AI_DEFAULT_MODEL };
      save();
      $('#aiKey').value = key;
      $('#aiProfileStatus').textContent = 'Cheia AI a fost salvată în acest browser. Poți estima mâncarea din tabul Mâncare.';
    });

    $('#aiClear').addEventListener('click', () => {
      if (state.ai.key && !confirm('Ștergi cheia AI din acest browser?')) return;
      state.ai = { key: '', model: $('#aiModel').value || AI_DEFAULT_MODEL };
      save();
      $('#aiKey').value = '';
      $('#aiProfileStatus').textContent = 'Cheia AI a fost ștearsă.';
    });

    $$('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => showTab(btn.dataset.goto));
    });
  }

  // ================================================================ NATIVE (Android)
  const capNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const capPlugins = (capNative && window.Capacitor.Plugins) || {};
  const nativeHealth = capPlugins.Health || null;
  const nativeNotify = capPlugins.LocalNotifications || null;

  // ================================================================ STEPS
  const STEPS_MANUAL_HINT = 'Scrie totalul de pe telefon sau adaugă rapid. Pagina nu poate citi senzorii telefonului.';
  let stepsFromHealth = false;
  let healthAvailable = false;
  let healthGranted = false;

  function setStepsHint() {
    const hint = $('#stepsHint');
    const row = $('#stepsConnectRow');
    if (!hint) return;
    let text = STEPS_MANUAL_HINT;
    let showConnect = false;
    if (capNative && nativeHealth) {
      if (stepsFromHealth) {
        text = 'Pașii se citesc automat din Health Connect. Poți scrie și manual.';
      } else if (!healthAvailable) {
        text = 'Health Connect nu e disponibil pe acest telefon. Scrie pașii manual.';
      } else if (healthGranted) {
        text = 'Ai dat accesul, dar Health Connect nu are încă pași azi. Deschide aplicația de sănătate a telefonului (de ex. Samsung Health) → Setări → Health Connect și pornește sincronizarea pașilor, apoi apasă „Verifică din nou”.';
        showConnect = true;
      } else {
        text = 'Conectează Health Connect ca să vezi pașii de azi automat, sau scrie-i manual.';
        showConnect = true;
      }
    }
    hint.textContent = text;
    if (row) row.classList.toggle('hidden', !showConnect);
    const btn = $('#stepsConnect');
    if (btn) btn.textContent = (healthGranted && !stepsFromHealth) ? 'Verifică din nou pașii din Health Connect' : 'Conectează pașii din telefon (Health Connect)';
  }

  async function refreshHealthSteps() {
    if (!nativeHealth) return;
    try {
      if (!healthAvailable) {
        const av = await nativeHealth.isAvailable();
        healthAvailable = !!(av && av.available);
        if (!healthAvailable) { setStepsHint(); return; }
      }
      const st = await nativeHealth.checkAuthorization({ read: ['steps'], write: [] });
      healthGranted = !!(st && Array.isArray(st.readAuthorized) && st.readAuthorized.includes('steps'));
      if (!healthGranted) { stepsFromHealth = false; setStepsHint(); return; }
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const res = await nativeHealth.readSamples({
        dataType: 'steps',
        startDate: start.toISOString(),
        endDate: new Date().toISOString(),
        limit: 1000,
      });
      const samples = (res && Array.isArray(res.samples)) ? res.samples : [];
      if (!samples.length) { stepsFromHealth = false; setStepsHint(); return; }
      const total = Math.round(samples.reduce((sum, s) => sum + (Number(s && s.value) || 0), 0));
      stepsFromHealth = true;
      if (stepsToday() !== total) {
        state.steps = { date: todayStr(), count: total };
        save();
        renderSteps();
      }
      setStepsHint();
    } catch (e) {
      stepsFromHealth = false;
      setStepsHint();
    }
  }

  async function connectHealth() {
    if (!nativeHealth) return;
    try {
      await nativeHealth.requestAuthorization({ read: ['steps'], write: [] });
      await refreshHealthSteps();
      if (!healthGranted) {
        alert('Nu ai dat accesul la pași. Poți încerca din nou sau îi poți scrie manual.');
      } else if (!stepsFromHealth) {
        alert('Ai dat accesul, dar Health Connect nu are încă pași azi.\n\nDeschide aplicația de sănătate a telefonului (de exemplu Samsung Health) → Setări → Health Connect și pornește sincronizarea pașilor. Apoi revino aici și apasă „Verifică din nou”.');
      }
    } catch (e) {
      alert('Nu am putut deschide Health Connect: ' + (e && e.message ? e.message : 'eroare'));
    }
  }

  function stepsToday() {
    const today = todayStr();
    if (state.steps.date !== today) state.steps = { date: today, count: 0 };
    return state.steps.count;
  }

  function setSteps(value) {
    const n = Math.max(0, Math.round(Number(value) || 0));
    state.steps = { date: todayStr(), count: n };
    save();
    renderSteps();
  }

  function renderSteps() {
    const count = stepsToday();
    const pct = Math.min(100, Math.round((count / STEPS_TARGET) * 100));
    $('#stepsCount').textContent = count.toLocaleString('ro-RO');
    $('#stepsPct').textContent = pct + '% din țintă';
    $('#stepsBar').style.width = pct + '%';
    const input = $('#stepsInput');
    if (document.activeElement !== input) input.value = count || '';
    setStepsHint();
  }

  // ================================================================ NOTIFICATIONS (Android)
  const NOTIF_ID_BASE = 7300;

  async function syncSupplementNotifications(ask) {
    if (!nativeNotify) return;
    try {
      const supps = sortedSupps();
      const pending = await nativeNotify.getPending();
      const old = ((pending && pending.notifications) || [])
        .filter((n) => n.id >= NOTIF_ID_BASE && n.id < NOTIF_ID_BASE + 100)
        .map((n) => ({ id: n.id }));
      if (old.length) await nativeNotify.cancel({ notifications: old });
      if (!supps.length) return;
      let perm = await nativeNotify.checkPermissions();
      if ((!perm || perm.display !== 'granted') && ask) {
        perm = await nativeNotify.requestPermissions();
      }
      if (!perm || perm.display !== 'granted') return;
      const notifications = supps.map((s, i) => {
        const parts = s.time.split(':');
        return {
          id: NOTIF_ID_BASE + i,
          title: 'Suplimente',
          body: 'E timpul să iei: ' + s.name,
          schedule: {
            on: { hour: Number(parts[0]), minute: Number(parts[1]) },
            allowWhileIdle: true,
            isExactNotification: false,
          },
        };
      });
      await nativeNotify.schedule({ notifications });
    } catch (e) {
      console.warn('Notificările nu au putut fi programate.', e);
    }
  }

  // ================================================================ SUPPLEMENTS
  const SNOOZE_MS = 30 * 60 * 1000;
  const snoozeUntil = {};

  const suppTakenToday = (s) => s.takenDate === todayStr();
  const sortedSupps = () => [...state.supplements].sort((a, b) => a.time.localeCompare(b.time));
  const suppById = (id) => state.supplements.find((s) => s.id === id) || null;

  function renderSupps() {
    const today = todayStr();
    const items = sortedSupps();
    $('#suppList').innerHTML = items.map((s) => {
      const taken = s.takenDate === today;
      return `
        <li class="item supp-item${taken ? ' done' : ''}">
          <button type="button" class="supp-check" data-supp-toggle="${esc(s.id)}" aria-pressed="${taken}" title="Bifează dacă l-ai luat azi" aria-label="Luate azi">✓</button>
          <div class="item-main">
            <div class="item-name">${esc(s.name)}</div>
            <div class="small muted">${taken ? 'Luat azi' : 'De luat'}</div>
          </div>
          <div class="item-time">${esc(s.time)}</div>
          <button type="button" class="icon-btn danger" data-del-supp="${esc(s.id)}" title="Șterge suplimentul" aria-label="Șterge suplimentul">✕</button>
        </li>`;
    }).join('');
    $('#suppEmpty').classList.toggle('hidden', items.length > 0);
    const takenCount = items.filter((s) => s.takenDate === today).length;
    $('#suppCount').textContent = `${takenCount}/${items.length} azi`;
  }

  function dueSupps() {
    const now = new Date();
    const hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
    const nowMs = now.getTime();
    return sortedSupps().filter((s) =>
      !suppTakenToday(s) && s.time <= hm && !(snoozeUntil[s.id] && snoozeUntil[s.id] > nowMs)
    );
  }

  function checkReminders() {
    const due = dueSupps();
    const box = $('#suppReminder');
    if (!due.length) {
      box.classList.add('hidden');
      return;
    }
    $('#suppReminderText').textContent = due.map((s) => `${s.name} (${s.time})`).join(' · ');
    box.classList.remove('hidden');
  }

  function initStepsSupps() {
    renderSteps();
    renderSupps();
    checkReminders();

    const stepsInput = $('#stepsInput');
    stepsInput.addEventListener('focus', () => stepsInput.select());
    stepsInput.addEventListener('change', () => setSteps(stepsInput.value));
    stepsInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); stepsInput.blur(); }
    });
    $$('[data-step-add]').forEach((btn) => {
      btn.addEventListener('click', () => setSteps(stepsToday() + Number(btn.dataset.stepAdd)));
    });

    $('#suppForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#suppName').value.trim();
      if (!name) { $('#suppName').focus(); return; }
      const time = $('#suppTime').value || '08:00';
      state.supplements.push({ id: uid(), name: name.slice(0, 40), time, takenDate: '' });
      save();
      $('#suppName').value = '';
      renderSupps();
      checkReminders();
      syncSupplementNotifications(true);
    });

    $('#suppList').addEventListener('click', (e) => {
      const toggle = e.target.closest('[data-supp-toggle]');
      if (toggle) {
        const s = suppById(toggle.dataset.suppToggle);
        if (!s) return;
        s.takenDate = suppTakenToday(s) ? '' : todayStr();
        delete snoozeUntil[s.id];
        save();
        renderSupps();
        checkReminders();
        return;
      }
      const del = e.target.closest('[data-del-supp]');
      if (del) {
        const id = del.dataset.delSupp;
        state.supplements = state.supplements.filter((s) => s.id !== id);
        delete snoozeUntil[id];
        save();
        renderSupps();
        checkReminders();
        syncSupplementNotifications(false);
      }
    });

    $('#suppReminderDone').addEventListener('click', () => {
      dueSupps().forEach((s) => { s.takenDate = todayStr(); delete snoozeUntil[s.id]; });
      save();
      renderSupps();
      checkReminders();
    });
    $('#suppReminderLater').addEventListener('click', () => {
      const until = Date.now() + SNOOZE_MS;
      dueSupps().forEach((s) => { snoozeUntil[s.id] = until; });
      checkReminders();
    });

    setInterval(checkReminders, 20000);

    // Android: pași din Health Connect + notificări pentru suplimente
    const connectBtn = $('#stepsConnect');
    if (connectBtn) connectBtn.addEventListener('click', connectHealth);
    setStepsHint();
    if (nativeHealth) {
      refreshHealthSteps();
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) { refreshHealthSteps(); checkReminders(); }
      });
    }
    if (nativeNotify) {
      syncSupplementNotifications(false);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) syncSupplementNotifications(false);
      });
    }
  }

  // ================================================================ WATER
  function waterToday() {
    const today = todayStr();
    if (state.water.date !== today) state.water = { date: today, ml: 0 };
    return state.water.ml;
  }

  function addWater(delta) {
    const ml = Math.max(0, Math.round(waterToday() + delta));
    state.water = { date: todayStr(), ml };
    save();
    renderWater();
  }

  function renderWater() {
    const ml = waterToday();
    const pct = Math.min(100, Math.round((ml / WATER_TARGET) * 100));
    $('#waterCount').textContent = ml.toLocaleString('ro-RO');
    $('#waterPct').textContent = ml >= WATER_TARGET ? 'Țintă atinsă ✓' : pct + '% din țintă';
    $('#waterBar').style.width = pct + '%';
    const glasses = Math.round((ml / WATER_GLASS) * 10) / 10;
    $('#waterGlasses').textContent = (glasses === 1 ? '1 pahar' : formatQty(glasses) + ' pahare') +
      ' din ' + (WATER_TARGET / WATER_GLASS);
  }

  function initWater() {
    renderWater();
    $('#waterForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#waterInput');
      const ml = Math.round(Number(input.value));
      if (!(ml > 0)) { input.focus(); return; }
      addWater(ml);
      input.value = '';
      input.blur();
    });
    $('#waterReset').addEventListener('click', () => {
      if (!waterToday()) return;
      if (!confirm('Resetezi apa de azi la 0 ml?')) return;
      state.water = { date: todayStr(), ml: 0 };
      save();
      renderWater();
    });
  }

  // ================================================================ PROGRESS
  const WEEKDAYS_RO = ['Du', 'Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ'];

  function lastDays(n) {
    const out = [];
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      out.push(dateStr(d));
    }
    return out;
  }

  function dayTotals(date) {
    let kcal = 0, protein = 0, carbs = 0, fat = 0, count = 0, macroCount = 0;
    for (const f of state.foods) {
      if (f.date !== date) continue;
      count++;
      kcal += Number(f.calories) || 0;
      if (hasMacros(f)) {
        macroCount++;
        protein += Number(f.protein) || 0;
        carbs += Number(f.carbs) || 0;
        fat += Number(f.fat) || 0;
      }
    }
    return { kcal: Math.round(kcal), protein: Math.round(protein), carbs: Math.round(carbs), fat: Math.round(fat), count, macroCount };
  }

  // ---- weekly calorie chart (last 7 days)
  function renderWeekCalories() {
    const chart = $('#calChart');
    if (!chart) return;
    const days = lastDays(7).map((date) => {
      const t = dayTotals(date);
      const d = new Date(date + 'T12:00:00');
      return { date, label: WEEKDAYS_RO[d.getDay()], dayNum: d.getDate(), kcal: t.count ? t.kcal : null, isToday: date === todayStr() };
    });
    const target = state.profile ? effectiveTargets(state.profile).target : null;
    const values = days.map((d) => d.kcal || 0);
    const max = Math.max(target || 0, ...values, 1);

    const cols = days.map((d) => {
      const kcal = d.kcal;
      const pct = kcal == null ? 0 : (kcal / max) * 100;
      const over = target != null && kcal != null && kcal > target;
      const cls = kcal == null ? ' zero' : (over ? ' over' : (d.isToday ? ' today' : ''));
      const val = kcal == null ? '' : `<span class="bar-val${d.isToday ? ' today' : ''}" style="bottom:calc(${pct.toFixed(1)}% + 3px)">${kcal}</span>`;
      const tip = `${formatDate(d.date)}: ${kcal == null ? 'nimic înregistrat' : kcal + ' kcal'}`;
      return `<div class="bar-col" title="${esc(tip)}">${val}<div class="bar-track"><div class="bar${cls}" style="height:${kcal == null ? '2px' : Math.max(2, pct).toFixed(1) + '%'}"></div></div></div>`;
    }).join('');
    const targetLine = target != null
      ? `<div class="bar-target" style="bottom:${Math.min(100, (target / max) * 100).toFixed(1)}%"></div>`
      : '';
    const labels = days.map((d) => `<span class="chart-day${d.isToday ? ' today' : ''}">${d.label}<small>${d.dayNum}</small></span>`).join('');
    chart.innerHTML = `<div class="bar-plot">${cols}${targetLine}</div><div class="chart-days">${labels}</div>`;

    const logged = days.filter((d) => d.kcal != null);
    const avg = logged.length ? Math.round(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : 0;
    $('#weekAvg').textContent = logged.length ? `media ${avg} kcal` : 'fără date';
    if (!logged.length) {
      $('#calChartNote').textContent = 'Încă nu ai mese în ultimele 7 zile. Adaugă mese în tabul Mâncare ca să vezi graficul.';
      return;
    }
    let note = `${logged.length} din 7 zile cu mese.`;
    if (target != null) {
      const overCount = logged.filter((d) => d.kcal > target).length;
      note += ` Linia punctată este ținta ta: ${target} kcal. Peste țintă: ${overCount} ${overCount === 1 ? 'zi' : 'zile'}.`;
    } else {
      note += ' Completează profilul ca să vezi și linia țintei.';
    }
    $('#calChartNote').textContent = note;
  }

  // ---- gym strength chart (heaviest set per exercise, over time)
  function gymExercises() {
    const map = new Map();
    for (const w of sortedWorkouts()) {
      for (const x of (w.exercises || [])) {
        const key = normName(x.name);
        if (!key) continue;
        const weighted = exSetsList(x).filter((s) => s.weight > 0);
        if (!weighted.length) continue;
        const best = weighted.reduce((a, b) =>
          (b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps)) ? b : a
        );
        let e = map.get(key);
        if (!e) {
          e = { key, name: String(x.name).trim(), byDate: new Map() };
          map.set(key, e);
        }
        const prev = e.byDate.get(w.date);
        if (!prev || best.weight > prev.weight || (best.weight === prev.weight && best.reps > prev.reps)) {
          e.byDate.set(w.date, { weight: best.weight, reps: best.reps });
        }
      }
    }
    return Array.from(map.values()).map((e) => ({
      key: e.key,
      name: e.name,
      points: Array.from(e.byDate.entries())
        .map(([date, v]) => ({ date, weight: v.weight, reps: v.reps }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }));
  }

  function svgLineChart(points) {
    const W = 320, H = 180, L = 40, R = 14, T = 18, B = 34;
    const n = points.length;
    // Scale with round steps (1 / 2 / 2.5 / 5 / 10 / ...) so the kg labels are easy to read.
    const weights = points.map((p) => p.weight);
    const min = Math.min(...weights), max = Math.max(...weights);
    const span = Math.max(max - min, 5);
    const niceSteps = [1, 2, 2.5, 5, 10, 20, 25, 50, 100];
    const step = niceSteps.find((s) => s >= span / 2) || 100;
    const lo = Math.max(0, Math.floor((min - span * 0.05) / step) * step);
    let hi = Math.ceil((max + span * 0.05) / step) * step;
    if (hi <= lo) hi = lo + step;
    const gridVals = [];
    for (let v = lo; v <= hi + 1e-9; v += step) gridVals.push(Math.round(v * 10) / 10);
    const baseY = T + (H - T - B);
    const xAt = (i) => (n === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1));
    const yAt = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const pts = points.map((p, i) => ({ ...p, cx: xAt(i), cy: yAt(p.weight) }));

    const grid = gridVals.map((v, i) => {
      const label = formatQty(v) + (i === gridVals.length - 1 ? ' kg' : '');
      return `<line class="lc-grid" x1="${L}" y1="${yAt(v).toFixed(1)}" x2="${W - R}" y2="${yAt(v).toFixed(1)}"/>` +
        `<text class="lc-axis" x="${L - 6}" y="${(yAt(v) + 3).toFixed(1)}" text-anchor="end">${label}</text>`;
    }).join('');

    const coords = pts.map((p) => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`).join(' ');
    const area = n > 1
      ? `<path class="lc-area" d="M${pts[0].cx.toFixed(1)},${baseY} ${pts.map((p) => 'L' + p.cx.toFixed(1) + ',' + p.cy.toFixed(1)).join(' ')} L${pts[n - 1].cx.toFixed(1)},${baseY} Z"/>`
      : '';
    const line = n > 1 ? `<polyline class="lc-line" points="${coords}"/>` : '';
    const dots = pts.map((p, i) =>
      `<circle class="lc-dot${i === n - 1 ? ' lc-dot-last' : ''}" cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="${i === n - 1 ? 5 : 4}"/>` +
      `<text class="lc-label" x="${p.cx.toFixed(1)}" y="${(p.cy - 9).toFixed(1)}" text-anchor="middle">${formatQty(p.weight)}</text>`
    ).join('');

    const idxs = n <= 5 ? pts.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
    const xLabels = idxs.map((i) => {
      const d = new Date(pts[i].date + 'T12:00:00');
      return `<text class="lc-axis" x="${pts[i].cx.toFixed(1)}" y="${H - 8}" text-anchor="middle">${pad(d.getDate())}.${pad(d.getMonth() + 1)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Greutatea la sală pe sesiuni">${grid}${area}${line}${dots}${xLabels}</svg>`;
  }

  function renderGymProgress() {
    const list = gymExercises();
    const sel = $('#gymExercise');
    const chart = $('#gymChart');
    const gain = $('#gymGain');
    if (!list.length) {
      sel.innerHTML = '';
      $('#gymSelectWrap').classList.add('hidden');
      chart.classList.add('hidden');
      chart.innerHTML = '';
      $('#gymSummary').textContent = '';
      gain.className = 'chip hidden';
      $('#gymEmpty').classList.remove('hidden');
      return;
    }
    $('#gymEmpty').classList.add('hidden');
    $('#gymSelectWrap').classList.remove('hidden');
    chart.classList.remove('hidden');

    const prev = sel.value;
    const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name, 'ro'));
    sel.innerHTML = sorted.map((e) =>
      `<option value="${esc(e.key)}">${esc(e.name)} (${e.points.length} ${e.points.length === 1 ? 'sesiune' : 'sesiuni'})</option>`
    ).join('');
    let current = sorted.find((e) => e.key === prev);
    if (!current) {
      current = [...sorted].sort((a, b) =>
        b.points.length - a.points.length ||
        b.points[b.points.length - 1].date.localeCompare(a.points[a.points.length - 1].date)
      )[0];
    }
    sel.value = current.key;
    chart.innerHTML = svgLineChart(current.points);

    const first = current.points[0];
    const last = current.points[current.points.length - 1];
    const diff = Math.round((last.weight - first.weight) * 10) / 10;
    if (current.points.length === 1) {
      gain.className = 'chip hidden';
      $('#gymSummary').textContent = `O singură sesiune: ${formatQty(last.weight)} kg (${formatDate(last.date)}). Mai adaugă antrenamente ca să vezi progresul.`;
    } else {
      gain.className = 'chip' + (diff < 0 ? ' soft-blue' : '');
      gain.textContent = (diff > 0 ? '+' : '') + formatQty(diff) + ' kg';
      const change = diff === 0 ? 'la fel' : (diff > 0 ? '+' : '') + formatQty(diff) + ' kg';
      $('#gymSummary').textContent = `Prima dată: ${formatQty(first.weight)} kg (${formatDate(first.date)}) · Ultima dată: ${formatQty(last.weight)} kg (${formatDate(last.date)}) · ${change}.`;
    }
  }

  // ---- weekly AI summary
  const WEEKLY_SYSTEM = `Ești un antrenor de nutriție și sală prietenos. Scrii în română simplă.
Primești datele reale ale utilizatorului din ultimele 7 zile: mesele (calorii și macronutrienți pe zile), ținta zilnică, antrenamentele, pașii, apa și suplimentele.
Scrie:
- „rezumat”: maximum 70 de cuvinte. Spune cum a mers săptămâna față de țintă: câte zile a mâncat aproape de țintă, cum stă cu proteinele, dacă a făcut antrenamente, cât bea apă, câți pași face. Folosește numerele reale. Fii încurajator, nu critic.
- „sfaturi”: 2 sau 3 sfaturi concrete și ușor de făcut, fiecare de maximum 25 de cuvinte, legate de datele lui (de exemplu: mai multă proteină la o masă, apă mai multă, pași, o greutate la sală).
Reguli: dacă lipsesc datele (de exemplu nu are țintă sau nu are antrenamente), spune-o pe scurt și dă un sfat simplu. Nu inventa cifre. Nu da sfaturi medicale; dacă apar dureri sau probleme de sănătate, trimite-l la medic. Fără diete minune. Răspunde doar cu JSON conform schemei.`;

  const WEEKLY_SCHEMA = {
    type: 'OBJECT',
    properties: {
      rezumat: { type: 'STRING' },
      sfaturi: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: ['rezumat', 'sfaturi'],
  };

  let weeklyBusy = false;

  function weeklyDataText(days) {
    const lines = [];
    const p = state.profile;
    if (p) {
      const eff = effectiveTargets(p);
      lines.push(`Profil: ${p.sex === 'f' ? 'femeie' : 'bărbat'}, ${p.age} ani, ${p.height} cm, ${p.weight} kg, obiectiv: ${optionText('#pGoal', p.goal)}.`);
      lines.push(`Ținta zilnică: ${eff.target} kcal (proteine ${eff.macros.protein} g, carbohidrați ${eff.macros.carbs} g, grăsimi ${eff.macros.fat} g).`);
    } else {
      lines.push('Profil: necompletat, deci nu există țintă zilnică.');
    }
    lines.push('Ultimele 7 zile (de acum 7 zile până azi):');
    for (const date of days) {
      const t = dayTotals(date);
      const d = new Date(date + 'T12:00:00');
      const name = d.toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'numeric' });
      const tag = date === todayStr() ? ' (azi)' : '';
      if (!t.count) {
        lines.push(`- ${name}${tag}: nimic înregistrat.`);
        continue;
      }
      const macros = t.macroCount
        ? `; proteine ${t.protein} g, carbohidrați ${t.carbs} g, grăsimi ${t.fat} g`
        : '; macronutrienți necunoscuți';
      lines.push(`- ${name}${tag}: ${t.kcal} kcal${macros}; mese: ${t.count}.`);
    }
    const ws = sortedWorkouts().filter((w) => days.includes(w.date));
    if (!ws.length) {
      lines.push('Antrenamente: niciunul în ultimele 7 zile.');
    } else {
      lines.push(`Antrenamente: ${ws.length} în ultimele 7 zile.`);
      for (const w of ws) {
        const ex = (w.exercises || []).map((x) => `${x.name}: ${formatSetsShort(exSetsList(x))}`).join('; ');
        lines.push(`- ${w.date}: ${ex.slice(0, 300)}`);
      }
    }
    lines.push(`Pași azi: ${stepsToday()}. Apă azi: ${waterToday()} ml din ${WATER_TARGET} ml.`);
    const supps = state.supplements;
    if (supps.length) {
      lines.push(`Suplimente luate azi: ${supps.filter(suppTakenToday).length} din ${supps.length}.`);
    }
    return lines.join('\n');
  }

  function setWeeklyStatus(text, kind) {
    const el = $('#weeklyStatus');
    el.className = 'hint' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  function renderWeekly() {
    const w = state.weekly;
    const box = $('#weeklyBox');
    if (w) {
      box.classList.remove('hidden');
      $('#weeklyText').textContent = w.text;
      $('#weeklyTips').innerHTML = w.tips.map((t) => `<li>${esc(t)}</li>`).join('');
      $('#weeklyTips').classList.toggle('hidden', !w.tips.length);
      $('#weeklyWhen').textContent = w.at
        ? 'Făcut pe ' + new Date(w.at).toLocaleString('ro-RO', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
        : '';
    } else {
      box.classList.add('hidden');
    }
    const btn = $('#weeklyBtn');
    btn.disabled = weeklyBusy;
    btn.textContent = weeklyBusy ? 'Scriu rezumatul…' : (w ? 'Refă rezumatul săptămânii' : 'Fă rezumatul săptămânii');
  }

  async function generateWeekly() {
    if (weeklyBusy) return;
    if (!state.ai.key) {
      setWeeklyStatus('Adaugă întâi cheia AI în tabul Profil, apoi apasă din nou.', 'warn');
      return;
    }
    const days = lastDays(7);
    const hasData = state.foods.some((f) => days.includes(f.date)) || state.workouts.some((w) => days.includes(w.date));
    if (!hasData) {
      setWeeklyStatus('În ultimele 7 zile nu am mese sau antrenamente înregistrate. Adaugă câteva și revino.', 'warn');
      return;
    }
    weeklyBusy = true;
    renderWeekly();
    setWeeklyStatus('Analizez săptămâna…');
    try {
      const dataText = weeklyDataText(days);
      const obj = await aiJson([{ role: 'user', parts: [{ text: dataText }] }], WEEKLY_SCHEMA, WEEKLY_SYSTEM);
      const text = String(obj.rezumat || '').trim();
      if (!text) throw new Error('AI nu a răspuns. Încearcă din nou.');
      const tips = Array.isArray(obj.sfaturi)
        ? obj.sfaturi.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 4)
        : [];
      state.weekly = { text: text.slice(0, 1500), tips: tips.map((t) => t.slice(0, 300)), at: Date.now() };
      save();
      setWeeklyStatus('');
    } catch (err) {
      setWeeklyStatus(aiErrorMessage(err), 'warn');
    } finally {
      weeklyBusy = false;
      renderWeekly();
    }
  }

  function initProgress() {
    renderWeekCalories();
    renderGymProgress();
    renderWeekly();
    $('#gymExercise').addEventListener('change', renderGymProgress);
    $('#weeklyBtn').addEventListener('click', generateWeekly);
  }

  // ================================================================ COACH
  const COACH_SYSTEM = `Ești un coach personal de nutriție și sală. Vorbești în română simplă, prietenos și practic.
Primești datele reale ale utilizatorului pentru ziua de azi: ținta, ce a mâncat, macronutrienții, apa, pașii, antrenamentele și suplimentele.
Reguli:
- Răspunde scurt: maximum 80 de cuvinte, fără liste lungi.
- Folosește datele reale (numerele) și spune concret ce mai are de făcut azi: mese, apă, pași, antrenament, suplimente.
- Dacă întreabă ce să mănânce, propune 1–2 variante simple, cu estimare de calorii și proteină, care se potrivesc cu ce i-a mai rămas din țintă.
- Încurajează, nu critica. Nu inventa cifre pe care nu le ai.
- Nu da sfaturi medicale; dacă apar dureri sau probleme de sănătate, spune să întrebe medicul. Fără diete minune.
- Răspunde doar cu JSON conform schemei.`;

  const COACH_SCHEMA = {
    type: 'OBJECT',
    properties: { raspuns: { type: 'STRING' } },
    required: ['raspuns'],
  };

  let coachBusy = false;

  function coachStatus(text, kind) {
    const el = $('#coachStatus');
    if (!el) return;
    el.className = 'hint' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  function coachTodayText() {
    const today = todayStr();
    const lines = [];
    if (state.profile) {
      const eff = effectiveTargets(state.profile);
      lines.push(`Ținta zilnică: ${eff.target} kcal; proteine ${eff.macros.protein} g, carbohidrați ${eff.macros.carbs} g, grăsimi ${eff.macros.fat} g.`);
    } else {
      lines.push('Profilul nu este completat, deci nu există țintă zilnică.');
    }
    const t = dayTotals(today);
    const items = state.foods.filter((f) => f.date === today).sort((a, b) => a.createdAt - b.createdAt);
    if (t.count) {
      lines.push(`Mâncat azi: ${t.kcal} kcal din ${t.count} intrări; proteine ${t.protein} g, carbohidrați ${t.carbs} g, grăsimi ${t.fat} g.`);
      lines.push('Mese azi: ' + items.map((f) => `${f.name} (${f.calories} kcal)`).join('; ').slice(0, 600) + '.');
    } else {
      lines.push('Mâncat azi: nimic înregistrat încă.');
    }
    if (state.profile) {
      const eff = effectiveTargets(state.profile);
      const rem = eff.target - t.kcal;
      lines.push(rem >= 0 ? `Calorii rămase: ${rem} kcal.` : `Peste țintă cu ${-rem} kcal.`);
    }
    const ml = waterToday();
    lines.push(`Apă azi: ${ml} ml din ${WATER_TARGET} ml (mai are ${Math.max(0, WATER_TARGET - ml)} ml).`);
    lines.push(`Pași azi: ${stepsToday()} din ${STEPS_TARGET}.`);
    const ws = state.workouts.filter((w) => w.date === today);
    lines.push(ws.length ? `Antrenament azi: ${ws.map((w) => (w.exercises || []).map((x) => x.name).join(', ')).join(' | ').slice(0, 200)}.` : 'Antrenament azi: niciunul înregistrat.');
    const supps = state.supplements;
    if (supps.length) {
      const pending = supps.filter((s) => !suppTakenToday(s)).map((s) => s.name);
      lines.push(`Suplimente: ${supps.length - pending.length} din ${supps.length} luate azi.` + (pending.length ? ` De luat: ${pending.join(', ')}.` : ''));
    } else {
      lines.push('Suplimente: niciunul adăugat.');
    }
    return lines.join('\n');
  }

  function localCheckinText() {
    const today = todayStr();
    const parts = [];
    if (state.profile) {
      const eff = effectiveTargets(state.profile);
      const t = dayTotals(today);
      const rem = eff.target - t.kcal;
      parts.push(t.count ? `Ai mâncat ${t.kcal} kcal; mai ai ${Math.max(0, rem)} kcal până la țintă.` : `Nu ai înregistrat nicio masă azi. Ținta este ${eff.target} kcal.`);
    } else {
      parts.push('Nu ai profilul completat, așa că nu am ținta de calorii.');
    }
    const ml = waterToday();
    parts.push(ml >= WATER_TARGET ? `Apă: ${ml} ml, ținta este atinsă.` : `Apă: ${ml} ml din ${WATER_TARGET} ml; mai ai ${WATER_TARGET - ml} ml.`);
    const st = stepsToday();
    parts.push(st >= STEPS_TARGET ? `Pași: ${st}, ținta este atinsă.` : `Pași: ${st} din ${STEPS_TARGET}.`);
    const ws = state.workouts.filter((w) => w.date === today);
    if (ws.length) parts.push('Ai antrenament înregistrat azi.');
    if (state.supplements.length) {
      const pending = state.supplements.filter((s) => !suppTakenToday(s));
      if (pending.length) parts.push('Suplimente de luat: ' + pending.map((s) => s.name).join(', ') + '.');
    }
    return 'Verificarea zilei: ' + parts.join(' ');
  }

  function renderCoach() {
    const box = $('#coachChat');
    if (!box) return;
    if (!state.coachChat.length) {
      box.innerHTML = '<p class="chat-empty muted small">Apasă „Verifică-mă acum” sau scrie ceva coach-ului.</p>';
    } else {
      box.innerHTML = state.coachChat.map((m) =>
        `<div class="bubble ${m.role === 'user' ? 'user' : 'assistant'}">${esc(m.text)}</div>`
      ).join('');
    }
    box.scrollTop = box.scrollHeight;
  }

  async function coachReply(userText) {
    const history = state.coachChat.slice(-12).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }],
    }));
    const context = 'Datele de azi ale utilizatorului:\n' + coachTodayText();
    let contents;
    if (userText) {
      history.push({ role: 'user', parts: [{ text: userText }] });
      contents = history;
    } else {
      contents = history.concat([{ role: 'user', parts: [{ text: 'Verifică-mi ziua de azi: spune-mi scurt ce am făcut bine și ce mai am de făcut (mese, apă, pași, antrenament, suplimente).' }] }]);
    }
    return await aiJson(contents, COACH_SCHEMA, COACH_SYSTEM + '\n\n' + context);
  }

  async function sendCoach(text, opts) {
    const isCheck = !!(opts && opts.check);
    if (coachBusy) return;
    if (!state.ai.key) {
      if (isCheck) {
        state.coachChat.push({ role: 'assistant', text: localCheckinText() });
        state.coachLastCheck = todayStr();
        if (state.coachChat.length > 60) state.coachChat = state.coachChat.slice(-60);
        save();
        renderCoach();
        return;
      }
      coachStatus('Adaugă întâi cheia AI în tabul Profil, apoi poți vorbi cu coach-ul.', 'warn');
      return;
    }
    coachBusy = true;
    const sendBtn = $('#coachSend');
    if (sendBtn) sendBtn.disabled = true;
    coachStatus(isCheck ? 'Verific ziua…' : 'Scriu răspunsul…');
    if (text) { state.coachChat.push({ role: 'user', text }); save(); renderCoach(); }
    try {
      const obj = await coachReply(text);
      const reply = String(obj.raspuns || '').trim();
      if (!reply) throw new Error('AI nu a răspuns. Încearcă din nou.');
      state.coachChat.push({ role: 'assistant', text: reply.slice(0, 1500) });
      if (state.coachChat.length > 60) state.coachChat = state.coachChat.slice(-60);
      if (isCheck) state.coachLastCheck = todayStr();
      save();
      coachStatus('');
    } catch (err) {
      if (text) {
        state.coachChat.pop();
        const inp = $('#coachInput');
        if (inp && !inp.value) inp.value = text;
        save();
        renderCoach();
      }
      coachStatus(aiErrorMessage(err), 'warn');
    } finally {
      coachBusy = false;
      if (sendBtn) sendBtn.disabled = false;
      renderCoach();
    }
  }

  function maybeCoachCheckin() {
    const today = todayStr();
    if (state.coachLastCheck === today) return;
    if (!state.ai.key && !state.profile) return;
    sendCoach('', { check: true });
  }

  function initCoach() {
    renderCoach();
    $('#coachForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (coachBusy) return;
      const input = $('#coachInput');
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      input.value = '';
      sendCoach(text);
    });
    $('#coachInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('#coachForm').requestSubmit();
      }
    });
    $('#coachCheck').addEventListener('click', () => sendCoach('', { check: true }));
    $('#coachReset').addEventListener('click', () => {
      if (state.coachChat.length && !confirm('Ștergi conversația cu coach-ul?')) return;
      state.coachChat = [];
      state.coachLastCheck = '';
      save();
      coachStatus('');
      renderCoach();
    });
    $$('[data-coach-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (coachBusy) return;
        sendCoach(btn.dataset.coachQ);
      });
    });
  }

  // ================================================================ INIT
  function init() {
    load();

    const now = new Date();
    const label = now.toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#todayLabel').textContent = label;

    $$('.bottomnav button').forEach((btn) => {
      btn.addEventListener('click', () => showTab(btn.dataset.tab));
    });

    initFood();
    initWorkouts();
    initProfile();

    renderMeals();
    syncMealUI();
    renderFood();
    renderWorkouts();
    renderProfile();
    renderChat();
    initCoach();
    initProgress();
    initWater();
    initStepsSupps();
  }

  init();
})();
