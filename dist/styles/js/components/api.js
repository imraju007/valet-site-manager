/* ═══════════════════════════════════════════════════════
   API + UTILITIES
═══════════════════════════════════════════════════════ */
function toast(msg, type='ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

async function api(action, payload=null, method=null) {
  const isGet = method==='GET' || (!payload && method!=='POST');
  let url = `api.php?action=${encodeURIComponent(action)}`;
  const opts = { headers: {'Content-Type':'application/json', 'X-CSRF-Token': CSRF_TOKEN} };
  if (isGet) {
    if (payload) url += '&' + new URLSearchParams(payload);
    opts.method = 'GET';
  } else {
    opts.method = 'POST';
    opts.body = JSON.stringify(payload ?? {});
  }
  try {
    const r = await fetch(url, opts);
    return r.json();
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

async function browsePick(type, inputEl, ext) {
  const q = { type };
  if (type === 'file' && ext) q.ext = ext;
  const r = await api('pick_path', q, 'GET');
  if (r.ok && r.path) inputEl.value = r.path;
}

/** Append picked path(s) to a newline-separated textarea, skipping duplicates. */
async function browsePickAppend(type, textareaEl, ext) {
  const q = { type };
  if (type === 'file' && ext) q.ext = ext;
  const r = await api('pick_path', q, 'GET');
  if (!r.ok) { toast(r.error || 'Could not open file picker', 'err'); return; }

  const picked = r.paths?.length ? r.paths : (r.path ? [r.path] : []);
  if (!picked.length) return;

  const lines = textareaEl.value.split('\n').map(l => l.trim()).filter(Boolean);
  picked.forEach(p => { if (!lines.includes(p)) lines.push(p); });
  textareaEl.value = lines.join('\n');
  textareaEl.dispatchEvent(new Event('input', { bubbles: true }));
}

function fmtBytes(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b/1024).toFixed(1) + ' KB';
  return (b/1048576).toFixed(1) + ' MB';
}

function openModal(id)  { $(`#${id}`).classList.add('open') }
function closeModal(id) { $(`#${id}`).classList.remove('open') }
function closeAllModals(){ $$('.modal.open').forEach(m=>m.classList.remove('open')) }
