const view = document.querySelector('#view');
const buttons = [...document.querySelectorAll('nav button')];

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function table(headers, rows) {
  if (!rows.length) return '<p class="muted">Nothing to show.</p>';
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

async function render(name) {
  buttons.forEach((b) => {
    if (b.dataset.view === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  view.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (name === 'skills') {
      const skills = await api('/api/skills');
      view.innerHTML = `<h2>Routable skills</h2>${table(['Id', 'Trust', 'Version', 'Description'], skills.map((s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.trust)}</td><td>${esc(s.version || '')}</td><td>${esc(s.description)}</td></tr>`))}`;
    } else if (name === 'health') {
      const report = await api('/api/health');
      view.innerHTML = `<h2>Health</h2><p class="muted">${esc(JSON.stringify(report.summary))}</p>${table(['Id', 'Labels'], report.skills.map((s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.labels.join(', '))}</td></tr>`))}`;
    } else if (name === 'quarantine') {
      const rows = await api('/api/quarantine');
      view.innerHTML = `<h2>Quarantine</h2>
        <form id="approve"><label>Skill id <input name="id" placeholder="skill id…" required></label><label>Approved by <input name="by" placeholder="your name…" required></label><button type="submit">Approve skill</button></form>
        ${table(['Id', 'Licence', 'Description'], rows.map((s) => `<tr><td>${esc(s.id)}</td><td>${esc(s.license || 'undeclared')}</td><td>${esc(s.description)}</td></tr>`))}`;
      view.querySelector('#approve').addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData(event.target);
        if (!confirm(`Approve ${data.get('id')} into third-party?`)) return;
        try {
          await api('/api/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: data.get('id'), by: data.get('by') }) });
          render('quarantine');
        } catch (err) {
          view.insertAdjacentHTML('afterbegin', `<p class="error">${esc(err.message)}</p>`);
        }
      });
    } else if (name === 'benchmarks') {
      const latest = await api('/api/benchmarks');
      const rows = Object.entries(latest).map(([id, row]) => `<tr><td>${esc(id)}</td><td>${esc(row.verdict || '')}</td><td>${esc(row.at || '')}</td></tr>`);
      view.innerHTML = `<h2>Latest benchmarks</h2>${table(['Skill', 'Verdict', 'When'], rows)}`;
    } else {
      const events = await api('/api/security');
      view.innerHTML = `<h2>Security events</h2>${table(['When', 'Type', 'Detail'], events.map((e) => `<tr><td>${esc(e.at || '')}</td><td>${esc(e.type)}</td><td>${esc(e.id || e.spec || e.reason || '')}</td></tr>`))}`;
    }
  } catch (err) {
    view.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
  view.focus();
}

buttons.forEach((button) => button.addEventListener('click', () => render(button.dataset.view)));
render('skills');
