// The animation is driven by hop distance. The side list includes every record,
// even if an exceptionally crowded ring needs to draw a representative subset.
const blastMotion = matchMedia('(prefers-reduced-motion: reduce)');
let blastPaused = blastMotion.matches;
let blastFilter = 'all';
let currentBlast = null;
const blastPanel = document.getElementById('shockwave-inspector');
const ringTones = ['#ff7494', '#ffc366', '#54d8ff'];

function blastData(source) {
  const nodes = new Map(REPORT.nodes.map(n => [n.path, n]));
  const parents = new Map([[source.path, null]]);
  const queue = [source.path];
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i];
    for (const dependent of nodes.get(file)?.directImporters ?? []) {
      if (parents.has(dependent)) continue;
      parents.set(dependent, file);
      queue.push(dependent);
    }
  }
  const hops = [...(source.blastHops ?? [])].sort((a,b) => a.hop - b.hop || a.path.localeCompare(b.path));
  const groups = [[], [], []];
  for (const hit of hops) groups[Math.min(3,hit.hop)-1].push(hit);
  return {source, hops, groups, parents};
}

function blastRadar({source, groups, hops, parents}) {
  const polar = (r, theta) => [r * Math.cos(theta), r * Math.sin(theta)].map(x => +x.toFixed(2));
  const dots = new Map();
  let grid = '', marks = '', sectors = '', traces = '';
  for (let i = 0; i < 120; i++) {
    const theta = Math.PI * i / 60;
    const [x1,y1] = polar(i % 10 === 0 ? 144 : i % 5 === 0 ? 148 : 151, theta);
    const [x2,y2] = polar(154, theta);
    grid += `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${i % 10 ? '#426079' : '#99bacb'}"/>`;
  }
  groups.forEach((hits, ring) => {
    const r = [48, 91, 134][ring];
    const tone = ringTones[ring];
    grid += `<circle r="${r}" fill="none" stroke="${tone}" opacity=".43"/><circle r="${r-8}" fill="none" stroke="${tone}" opacity=".19" stroke-dasharray="1 5"/>`;
    const visible = hits.slice(0, [14, 26, 40][ring]);
    visible.forEach((hit, i) => {
      const angle = (Math.PI * 2 * i / visible.length) + [-.61,.56,-1.24][ring];
      const [x,y] = polar(r, angle);
      const index = dots.size + 1;
      dots.set(hit.path, {x, y, index});
      const caption = `${hit.path} · ${hit.hop} ${hit.hop === 1 ? 'hop' : 'hops'}`;
      marks += `<g class="blast-target" data-trace="${esc(hit.path)}" role="button" tabindex="0" aria-label="Inspect ${esc(caption)}" transform="translate(${x} ${y})" style="--lit:${tone};--lag:${(.84 * (ring + 1)).toFixed(2)}s">
        <title>${esc(caption)}</title>
        <circle r="10" fill="transparent"/><circle class="hit-bloom" r="9" fill="${tone}" opacity=".18"/>
        <circle class="hit-core" r="5.5" fill="${tone}" stroke="#09111e" stroke-width="1.6"/>
        <circle r="1.9" fill="#fff"/>
      </g>`;
    });
  });
  for (const [file, {x,y}] of dots) {
    const parent = parents.get(file);
    const start = parent === source.path ? {x:0,y:0} : dots.get(parent);
    if (!start) continue;
    traces += `<path d="M${start.x} ${start.y} L${x} ${y}" class="blast-trace" data-edge-to="${esc(file)}"/>`;
  }
  for (let i = 0; i < 32; i++) {
    const [a,b] = polar(143, -i*Math.PI/72), [c,d] = polar(143, -(i+1.1)*Math.PI/72);
    sectors += `<path d="M0 0 L${a} ${b} L${c} ${d}Z" opacity="${(.34*(1-i/32)**1.6).toFixed(3)}"/>`;
  }
  return `<div class="radar-stage">
    <span class="blast-readout"><b>${source.blastRadiusPct}%</b> of runtime files</span>
    <span class="blast-depth"><b>${source.maxBlastDepth || 0}</b> max hops</span>
    <svg viewBox="0 0 320 320" aria-label="Impact by distance from ${esc(source.path)}" role="group"><g transform="translate(160 160)">
      <defs><radialGradient id="blast-falloff"><stop stop-color="#17f2c5" stop-opacity=".14"/><stop offset="1" stop-color="#118ca8" stop-opacity=".025"/></radialGradient></defs>
      <circle r="144" fill="url(#blast-falloff)" stroke="#234558"/>
      <path d="M-144 0H144 M0 -144V144 M-101 -101L101 101M-101 101L101 -101" stroke="#32566a" stroke-width=".75" opacity=".64" stroke-dasharray="3 5"/>${grid}
      <g class="radar-sweep" fill="#00f5bb">${sectors}<path d="M0 0H143" stroke="#45ffe0" stroke-width="1.6"/><circle cx="143" r="2.5" fill="#b0ffee"/></g>
      <g fill="none">${traces}<circle class="blast-wave" r="1" stroke="#00f5c2" stroke-width="1.6"/></g>
      ${marks}
      <circle r="15" fill="#0a1520" stroke="#00f5a0" stroke-width="1.5"/><circle r="10" fill="#00f5a0" opacity=".27"/><circle r="5" fill="#c2fff3"/>
    </g></svg>
    <p class="trace-detail" id="trace-detail">${hops.length ? 'Point to a dot or file to trace its import path.' : 'No runtime dependents found.'}</p>
    ${dots.size < hops.length ? `<small>Plot shows ${dots.size} of ${hops.length} dependents. The list includes all.</small>` : ''}
  </div>`;
}

function showBlastTrace(path) {
  const chain = new Set();
  for (let p = path; p && !chain.has(p); p = currentBlast.parents.get(p)) chain.add(p);
  blastPanel.querySelectorAll('[data-edge-to], .blast-target, .blast-file').forEach(el => {
    el.classList.toggle('traced', chain.has(el.dataset.edgeTo || el.dataset.trace));
  });
  const label = document.getElementById('trace-detail');
  if (path) label.textContent = [...chain].reverse().join(' → ');
  else label.textContent = currentBlast.hops.length ? 'Point to a dot or file to trace its import path.' : 'No runtime dependents found.';
}

function renderBlastList() {
  const {groups, source, hops} = currentBlast;
  const imports = blastFilter === 'imports';
  const files = imports ? source.imports.map(path => ({path})) : blastFilter === 'all' ? hops : groups[Number(blastFilter)];
  blastPanel.querySelectorAll('[data-ring]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ring === blastFilter)));
  blastPanel.querySelector('.blast-list').innerHTML = files.length ? files.map(({path,hop}) => {
    const label = hop ? `${hop} ${hop === 1 ? 'hop' : 'hops'}` : 'Import';
    const color = hop ? ringTones[Math.min(2,hop-1)] : 'var(--mint)';
    return `<button type="button" class="blast-file" data-trace="${esc(path)}"><span class="mono">${esc(path)}</span><span style="color:${color}">${label}</span><span aria-hidden="true">↗</span></button>`;
  }).join('') : `<p class="panel-caption">${imports ? 'No resolved local imports.' : 'No runtime dependents at this distance.'}</p>`;
  blastPanel.querySelector('.blast-list').scrollTop = 0;
}

function updateBlastMotion() {
  blastPanel.classList.toggle('is-paused', blastPaused);
  const toggle = blastPanel.querySelector('[data-motion]');
  if (toggle) {
    toggle.textContent = blastPaused ? 'Play motion' : 'Pause motion';
    toggle.setAttribute('aria-pressed', String(!blastPaused));
  }
}

function inspectFile(path) {
  const source = REPORT.nodes.find(x => x.path === path);
  if (!source) return;
  selectedPath = path;
  currentBlast = blastData(source);
  blastFilter = 'all';
  const {groups, hops} = currentBlast;
  const facts = [source.domain, source.lines != null ? source.lines + ' lines' : '', source.churn != null ? source.churn + ' recent commits' : '', 'Risk ' + source.riskScore + '/100'];
  blastPanel.innerHTML = `<div class="blast-top"><div>
    <p class="blast-caption"><span class="tier-badge tier-${esc(source.tier)}">${esc(source.tier.replace('_','-'))}</span> Selected file</p>
    <h3 class="mono" tabindex="-1">${esc(path)}</h3>
    <p class="sub-meta">${facts.filter(Boolean).map(esc).join(' · ')}</p></div>
    <div class="blast-tools"><button type="button" class="tool-btn" data-motion></button><button class="tool-btn" type="button" data-browse>Choose file ↓</button></div></div>
    <div class="blast-body">${blastRadar(currentBlast)}
      <div class="blast-results">
        <div class="blast-rings" role="group" aria-label="Filter by import distance">${groups.map((files,i) =>
          `<button type="button" data-ring="${i}" style="--lit:${ringTones[i]}"><span><i></i>${['Direct','2 hops','3+ hops'][i]}</span><strong>${files.length}</strong></button>`).join('')}</div>
        <div class="blast-tabs"><button type="button" data-ring="all">Dependents · ${hops.length}</button><button type="button" data-ring="imports">Imports · ${source.imports.length}</button></div>
        <div class="blast-list"></div>
      </div>
    </div>`;
  renderBlastList();
  updateBlastMotion();
  renderTable();
}

blastMotion.addEventListener('change', e => { blastPaused = e.matches; updateBlastMotion(); });
blastPanel.addEventListener('click', e => {
  const target = e.target.closest('[data-motion], [data-browse], [data-ring], [data-trace]');
  if (!target) return;
  if (target.hasAttribute('data-motion')) {
    blastPaused = !blastPaused;
    updateBlastMotion();
  } else if (target.hasAttribute('data-browse')) {
    document.getElementById('search-box').focus();
    document.getElementById('file-inventory').scrollIntoView({block:'start'});
  } else if (target.hasAttribute('data-ring')) {
    blastFilter = target.dataset.ring === blastFilter ? 'all' : target.dataset.ring;
    renderBlastList();
  } else {
    jumpToShockwave(target.dataset.trace);
  }
});
blastPanel.addEventListener('keydown', e => {
  if (e.target.closest('.blast-target') && ['Enter',' '].includes(e.key)) {
    e.preventDefault();
    jumpToShockwave(e.target.closest('.blast-target').dataset.trace);
  }
});
for (const event of ['pointerover', 'focusin', 'pointerout', 'focusout']) {
  blastPanel.addEventListener(event, e => {
    const hit = e.target.closest('[data-trace]');
    if (!hit || hit.contains(e.relatedTarget)) return;
    showBlastTrace(event.endsWith('out') ? null : hit.dataset.trace);
  });
}
