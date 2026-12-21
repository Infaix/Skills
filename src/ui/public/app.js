const view = document.querySelector('#view');
const buttons = [...document.querySelectorAll('nav button')];

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function table(headers, rows) {
  if (!rows.length) return '<p class="muted">Nothing to show.</p>';
  return `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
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
      view.innerHTML = `<h2>Routable skills</h2>${table(['Id', 'Trust', 'Version', 'Description'], skills.map((s) => `<tr><td>${s.id}</td><td>${s.trust}</td><td>${s.version || ''}</td><td>${s.description}</td></tr>`))}`;
    } else if (name === 'health') {
      const report = await api('/api/health');
      view.innerHTML = `<h2>Health</h2><p class="muted">${JSON.stringify(report.summary)}</p>${table(['Id', 'Labels'], report.skills.map((s) => `<tr><td>${s.id}</td><td>${s.labels.join(', ')}</td></tr>`))}`;
    } else if (name === 'quarantine') {
      const rows = await api('/api/quarantine');
      view.innerHTML = `<h2>Quarantine</h2>
        <form id="approve"><label>Skill id <input name="id" placeholder="skill id…" required></label><label>Approved by <input name="by" placeholder="your name…" required></label><button type="submit">Approve skill</button></form>
        ${table(['Id', 'Licence', 'Description'], rows.map((s) => `<tr><td>${s.id}</td><td>${s.license || 'undeclared'}</td><td>${s.description}</td></tr>`))}`;
      view.querySelector('#approve').addEventListener('submit', async (event) => {
        event.preventDefault();
        const data = new FormData(event.target);
        if (!confirm(`Approve ${data.get('id')} into a trusted collection?`)) return;
        try {
          await api('/api/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: data.get('id'), by: data.get('by') }) });
          render('quarantine');
        } catch (err) {
          view.insertAdjacentHTML('afterbegin', `<p class="error">${err.message}</p>`);
        }
      });
    } else if (name === 'benchmarks') {
      const latest = await api('/api/benchmarks');
      const rows = Object.entries(latest).map(([id, row]) => `<tr><td>${id}</td><td>${row.verdict || ''}</td><td>${row.at || ''}</td></tr>`);
      view.innerHTML = `<h2>Latest benchmarks</h2>${table(['Skill', 'Verdict', 'When'], rows)}`;
    } else {
      const events = await api('/api/security');
      view.innerHTML = `<h2>Security events</h2>${table(['When', 'Type', 'Detail'], events.map((e) => `<tr><td>${e.at || ''}</td><td>${e.type}</td><td>${e.id || e.spec || e.reason || ''}</td></tr>`))}`;
    }
  } catch (err) {
    view.innerHTML = `<p class="error">${err.message}</p>`;
  }
  view.focus();
}

buttons.forEach((button) => button.addEventListener('click', () => render(button.dataset.view)));
render('skills');
