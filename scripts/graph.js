/* Inline, dependency-free SVG viewer. Keep the report immutable, including during drag. */
const flowGraph = (() => {
  const get = id => document.getElementById('flow-' + id);
  const stage = get('stage');
  const mount = get('svg-mount');
  const layer = get('pan-group');
  const filePicker = get('file-select');
  const filter = get('search');
  const inspector = get('hud-card');
  const more = get('more');
  const blast = get('blast');
  const view = { x: 0, y: 0, scale: 1 };
  const pointers = new Map();
  const count = (n, total, noun) => n + (n === total ? '' : ' of ' + total) + ' ' + noun + (total === 1 ? '' : 's');
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  const H = 54;
  const overviewLimit = () => mount.clientWidth < 530 && (connected.length || files.size) > 9 ? 8 : 12;
  let W, vertical, report, files, connected, focus, anchor, gesture, moved, lastWidth, lastHeight;
  let nodes = new Map();
  let edges = [];

  function load(data) {
    report = data;
    files = new Map(data.nodes.map(n => [n.path, n]));
    connected = data.nodes.filter(n => n.inDegree || n.outDegree);
    filePicker.innerHTML = '<option value="">Select a file</option>' +
      [...files.keys()].sort().map(path => '<option value="' + esc(path) + '">' + esc(path) + '</option>').join('');
    filePicker.disabled = files.size === 0;
    reset();
  }

  function reset() {
    more.setAttribute('aria-pressed', 'false');
    filter.value = '';
    focus = anchor = null;
    render();
  }

  // Prefer connected high-impact files. Search and the file picker cover the entire index.
  function visibleFiles() {
    const limit = more.getAttribute('aria-pressed') === 'true' ? 48 : overviewLimit();
    const query = filter.value.trim().toLowerCase();
    const entries = new Set();
    function add(path) {
      if (entries.size < limit && files.has(path)) entries.add(path);
    }
    function addNeighbors(n) {
      n.imports.forEach(add);
      n.directImporters.forEach(add);
    }
    if (query || anchor) {
      const matches = anchor ? [anchor] : report.nodes.filter(n => n.path.toLowerCase().includes(query));
      matches.forEach(n => add(n.path));
      for (const n of matches) {
        if (entries.size >= limit) break;
        addNeighbors(n);
      }
    } else if (connected.length) {
      for (const n of connected) {
        if (entries.size >= limit) break;
        // Include a neighbor for each new component. An isolated high rank alone conveys no import.
        if (!entries.has(n.path)) {
          const other = [...n.imports, ...n.directImporters].find(p => entries.has(p)) ||
            n.imports[0] || n.directImporters[0];
          if (entries.size === limit - 1 && !entries.has(other)) continue;
          add(n.path);
          add(other);
        }
      }
    } else {
      for (const n of report.nodes.slice(0, limit)) add(n.path);
    }
    return entries;
  }

  function render() {
    const shown = visibleFiles();
    nodes = new Map([...shown].map(path => [path, { file: files.get(path), incoming: [], outgoing: [] }]));
    edges = [];
    for (const { from, to } of report.edges) {
      const a = nodes.get(from), b = nodes.get(to);
      if (!a || !b) continue;
      a.outgoing.push(b);
      b.incoming.push(a);
      edges.push({ a, b });
    }
    get('counts').textContent = count(nodes.size, report.nodes.length, 'file') + ' · ' +
      count(edges.length, report.edges.length, 'import');
    get('empty').hidden = nodes.size > 0;
    get('empty').textContent = filter.value.trim() ? 'No matching paths. Try another filter.' : 'No files in this report.';
    const larger = more.getAttribute('aria-pressed') === 'true';
    more.hidden = !larger && (shown.size < overviewLimit() || (!filter.value && !anchor && shown.size === (connected.length || files.size)));
    more.textContent = larger ? 'Overview' : 'Show more';
    more.title = larger ? 'Return to the high-impact overview' : 'Show up to 48 files. Use the filter to find any path.';
    moved = false;
    draw();
    highlight();
  }

  // Assign increasing import depths, breaking cycles for layout only. Two ordering sweeps
  // keep related siblings close. All the original edges, including back edges, are drawn.
  function layers() {
    const pending = new Set(nodes.values());
    const levels = [];
    while (pending.size) {
      const ready = [...pending].filter(n => !n.incoming.some(p => pending.has(p)));
      if (!ready.length) ready.push(pending.values().next().value);
      for (const n of ready) pending.delete(n);
      levels.push(ready);
    }
    for (const order of [levels, [...levels].reverse()]) {
      for (const row of order) {
        const center = n => {
          const around = [...n.incoming, ...n.outgoing].filter(p => p.slot != null);
          return around.length ? around.reduce((sum, p) => sum + p.slot, 0) / around.length : .5;
        };
        row.sort((a, b) => center(a) - center(b));
        row.forEach((n, i) => { n.slot = (i + .5) / row.length; });
      }
    }
    return levels;
  }

  function draw() {
    lastWidth = mount.clientWidth;
    lastHeight = mount.clientHeight;
    layer.replaceChildren();
    if (!nodes.size || !lastWidth || !lastHeight) { get('zoom').textContent = '—'; return; }
    const narrow = lastWidth < 530;
    W = narrow ? 153 : 193;
    let levels = layers();
    const widest = Math.max(...levels.map(row => row.length));
    const scale = (cols, rows) => Math.min(lastWidth / (cols * (W + 50) - 10), lastHeight / (rows * (H + 40)));
    vertical = narrow || scale(widest, levels.length) > scale(levels.length, widest) * 1.08;
    // Keep labels readable when many files share a rank, including disconnected repositories.
    const across = narrow ? 2 : vertical ? 4 : 6;
    levels = levels.flatMap(row => {
      const size = Math.ceil(row.length / Math.ceil(row.length / across));
      return Array.from({length: Math.ceil(row.length / size)}, (_, i) => row.slice(i * size, (i + 1) * size));
    });
    const breadth = Math.max(...levels.map(row => row.length));
    const columns = vertical ? breadth : levels.length;
    const rows = vertical ? levels.length : breadth;
    const dx = W + clamp((lastWidth - 56 - W * columns) / Math.max(1, columns - 1), vertical ? (narrow ? 18 : 40) : 76, 155);
    const dy = H + clamp((lastHeight - 60 - H * rows) / Math.max(1, rows - 1), vertical ? 41 : 30, 86);
    levels.forEach((row, i) => row.forEach((node, j) => {
      const slot = j - (row.length - 1) / 2;
      node.x = (vertical ? slot : i) * dx;
      node.y = (vertical ? i : slot) * dy;
    }));
    layer.innerHTML = edges.map((_, i) =>
      '<g class="flow-edge" aria-hidden="true" style="--phase:-' + (i * .381 % 1.55) + 's"><path/>' +
      (i < 48 ? '<path class="flow-stream"/>' : '') + '</g>'
    ).join('') + [...nodes.values()].map(card).join('');
    edges.forEach((edge, i) => { edge.el = layer.children[i]; });
    for (const el of layer.querySelectorAll('[data-file]')) nodes.get(el.dataset.file).el = el;
    // Bound labels in proportional fonts, including long Unicode filenames.
    for (const text of layer.querySelectorAll('text')) {
      const room = W / 2 - Number(text.getAttribute('x')) - 9;
      if (text.getComputedTextLength() > room) {
        text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
        text.setAttribute('textLength', room);
      }
    }
    updateGeometry();
    fit();
  }

  function card({ file: n }) {
    const filename = n.path.split('/').at(-1);
    const dir = n.path.slice(0, -filename.length) || './';
    const maxChars = W < 160 ? 17 : 20;
    const short = filename.length > maxChars ? filename.slice(0, maxChars - 6) + '…' + filename.slice(-5) : filename;
    const dirLimit = W < 160 ? 15 : 20;
    const tail = dir.length > dirLimit ? '…' + dir.slice(1 - dirLimit) : dir;
    const tone = { critical: 'rose', structural: 'amber', cosmetic: 'cyan' }[n.tier] || 'muted';
    const x = -W / 2;
    const icon = W < 160 ? 21 : 25;
    const textX = x + icon * 2 - 3;
    return '<g class="node-group" tabindex="0" role="button" data-file="' + esc(n.path) +
      '" aria-label="' + esc(n.path) + '" style="color:var(--' + tone + ')"><title>' + esc(n.path) +
      ' · ' + n.blastCount + ' affected · ' + n.blastRadiusPct + '%</title>' +
      '<rect class="node-card" x="' + x + '" y="-27" width="' + W + '" height="54" rx="9"/>' +
      '<g transform="translate(' + (x + icon) + ',0)"><rect x="-14" y="-15" width="28" height="30" rx="6" fill="currentColor" fill-opacity=".11"/>' +
      '<path d="M-3 -5 -8 0 -3 5 M3 -5 8 0 3 5 M1 -7 -1 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></g>' +
      '<text class="flow-name" x="' + textX + '" y="-2">' + esc(short) + '</text>' +
      '<text class="flow-dir" x="' + textX + '" y="15">' + esc(tail) + '</text></g>';
  }

  // Distinct entry and exit ports keep the direction legible when several imports meet.
  function wire(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const down = Math.abs(dx) < W + 24 || (Math.abs(dy) >= H + 24 && vertical);
    const coord = n => down ? n.x : n.y;
    const along = n => down ? n.y : n.x;
    const half = (down ? H : W) / 2;
    const sign = Math.sign(along(b) - along(a)) || 1;
    const port = (neighbors, target) => {
      const idx = [...neighbors].sort((p, q) => coord(p) - coord(q)).indexOf(target);
      return (idx - (neighbors.length - 1) / 2) * Math.min(down ? 30 : 16, (down ? W - 40 : H - 14) / neighbors.length);
    };
    const offset = b.outgoing.includes(a) ? sign * 12 : 0;
    const x1 = coord(a) + port(a.outgoing, b) + offset, y1 = along(a) + sign * (half + 1);
    const x2 = coord(b) + port(b.incoming, a) + offset, y2 = along(b) - sign * (half + 4);
    const pt = (x, y) => down ? x + ' ' + y : y + ' ' + x;
    const start = 'M' + pt(x1, y1) + ' C';
    const end = ' ' + pt(x2, y2);
    const span = (down ? W : H) / 2 + 20 + Math.abs(x2 - coord(b));
    const via = [...nodes.values()].filter(n => (along(n) - y1) * sign > 0 && (y2 - along(n)) * sign > 0);
    if (via.length && Math.abs(y2 - y1) > half * 2 + 28) {
      const left = Math.min(...via.map(coord)) - span;
      const right = Math.max(...via.map(coord)) + span;
      const x = x1 + x2 <= left + right ? left : right;
      const k = sign * Math.min(42, Math.abs(y2 - y1) / 4);
      return start + pt(x1, y1 + k) + ' ' + pt(x, y1 + k / 2) + ' ' + pt(x, y1 + k * 1.5) +
        ' L' + pt(x, y2 - k * 1.5) + ' C' + pt(x, y2 - k / 2) + ' ' + pt(x2, y2 - k) + end;
    }
    const mid = (y1 + y2) / 2;
    return start + pt(x1, mid) + ' ' + pt(x2, mid) + end;
  }

  function updateGeometry() {
    for (const n of nodes.values()) n.el.setAttribute('transform', 'translate(' + n.x + ' ' + n.y + ')');
    for (const e of edges) {
      const d = wire(e.a, e.b);
      for (const path of e.el.children) path.setAttribute('d', d);
    }
  }

  function transform() {
    layer.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.scale + ')');
    get('zoom').textContent = Math.round(view.scale * 100) + '%';
  }

  function fit() {
    if (!nodes.size || !mount.clientWidth || !layer.childElementCount) return;
    const box = layer.getBBox();
    view.scale = Math.min(1.28, (mount.clientWidth - 32) / box.width, (mount.clientHeight - 38) / box.height);
    view.x = mount.clientWidth / 2 - (box.x + box.width / 2) * view.scale;
    view.y = mount.clientHeight / 2 - (box.y + box.height / 2) * view.scale;
    transform();
  }

  function zoom(factor, x = mount.clientWidth / 2, y = mount.clientHeight / 2) {
    if (!nodes.size) return;
    const scale = clamp(view.scale * factor, Math.min(.08, view.scale), 4);
    view.x = x - (x - view.x) * scale / view.scale;
    view.y = y - (y - view.y) * scale / view.scale;
    view.scale = scale;
    transform();
  }

  function reveal(n) {
    const x = n.x * view.scale + view.x, y = n.y * view.scale + view.y;
    const padX = W * view.scale / 2 + 12, padY = H * view.scale / 2 + 12;
    if (x < padX || x > mount.clientWidth - padX || y < padY || y > mount.clientHeight - padY) {
      view.x += mount.clientWidth / 2 - x;
      view.y += mount.clientHeight / 2 - y;
      transform();
    }
  }

  function select(path) {
    focus = files.get(path) || null;
    if ((focus && !nodes.has(path)) || (!focus && anchor)) {
      anchor = focus;
      filter.value = '';
      render();
    } else {
      highlight();
    }
    if (focus) reveal(nodes.get(path));
  }

  function highlight() {
    const imports = new Set(focus?.imports);
    const deps = new Set(focus?.impactedFiles);
    for (const { file, el } of nodes.values()) {
      if (!el) continue;
      const selected = file === focus;
      el.setAttribute('aria-pressed', String(selected));
      el.dataset.link = !focus || selected ? '' : imports.has(file.path) ? 'import' : deps.has(file.path) ? 'dependent' : 'dim';
    }
    for (const { a, b, el } of edges) {
      if (!el) continue;
      el.dataset.link = !focus ? '' : a.file === focus ? 'import' :
        deps.has(a.file.path) && (b.file === focus || deps.has(b.file.path)) ? 'dependent' : 'dim';
    }
    filePicker.value = focus?.path || '';
    blast.hidden = !focus;
    get('tips').hidden = !!focus;
    get('tips').textContent = !report.edges.length ? 'No resolved imports' : filter.value.trim() ?
      'Matches and direct neighbors' : 'Drag files or canvas · Arrows point to imports';
    if (!focus) {
      const priorities = highestImpact();
      inspector.innerHTML = priorities.length
        ? '<h3>Highest downstream impact</h3><ul class="shortlist">' + priorities.map(node =>
          '<li><button type="button" data-impact-file="' + esc(node.path) + '"><span class="mono">' + esc(node.path) +
          '</span><strong>' + node.blastCount + ' <span class="sr-only">dependents</span></strong></button></li>'
        ).join('') + '</ul><p class="panel-caption">Ranked by transitive dependents in this scan.</p>'
        : '<p class="sub-meta">No downstream import chains detected. Select a file to inspect it.</p>';
      return;
    }
    blast.textContent = 'Blast radius → ' + focus.path.split('/').at(-1);
    const related = (label, paths) => !paths.length ? '' :
      '<details><summary>' + label + ' (' + paths.length + ')</summary><ul class="shortlist">' +
      paths.map(path => '<li><button class="mono" data-select="' + esc(path) + '">' + esc(path) + '</button></li>').join('') +
      '</ul></details>';
    inspector.innerHTML = '<h3>' + esc(focus.path) + '</h3><p class="sub-meta">' + esc(focus.domain) + '</p>' +
      '<dl><dt>Files affected</dt><dd>' + focus.blastCount + ' (' + focus.blastRadiusPct + '%)</dd>' +
      '<dt>Direct imports</dt><dd>' + focus.outDegree + '</dd><dt>Direct importers</dt><dd>' + focus.inDegree + '</dd></dl>' +
      '<p class="panel-caption"><span style="color:var(--mint)">Mint</span> marks imports. <span style="color:var(--rose)">Rose</span> marks dependents.</p>' +
      '<button class="tool-btn" id="open-file-impact">Inspect blast radius →</button>' +
      '<button class="tool-btn" data-select="">Clear</button>' +
      related('Imports', focus.imports) + related('Imported by', focus.directImporters);
  }

  function openBlast() {
    if (stage.classList.contains('fullscreen')) toggleFullscreen(stage.id);
    if (focus) jumpToShockwave(focus.path);
  }
  inspector.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'open-file-impact') openBlast();
    else if (button.hasAttribute('data-impact-file')) jumpToShockwave(button.dataset.impactFile);
    else if (button.hasAttribute('data-select')) select(button.dataset.select);
  });
  blast.addEventListener('click', openBlast);
  more.addEventListener('click', () => {
    more.setAttribute('aria-pressed', String(more.getAttribute('aria-pressed') !== 'true'));
    focus = anchor;
    render();
  });
  filter.addEventListener('input', () => {
    focus = anchor = null;
    more.setAttribute('aria-pressed', 'false');
    render();
  });

  function point(event) {
    const box = mount.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }
  function pinch() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) };
  }
  function pan(dx, dy) {
    view.x += dx;
    view.y += dy;
    transform();
  }
  function move(node, dx, dy) {
    moved = true;
    node.x += dx / view.scale;
    node.y += dy / view.scale;
    updateGeometry();
  }
  function target(event) {
    return nodes.get(event.target.closest('[data-file]')?.dataset.file);
  }
  mount.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const here = point(event), node = target(event);
    pointers.set(event.pointerId, here);
    if (pointers.size === 1) {
      gesture = { node, drag: false };
      (node?.el || mount).focus({ preventScroll: true });
    } else gesture = { drag: true };
    mount.setPointerCapture(event.pointerId);
  });
  mount.addEventListener('pointermove', event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const here = point(event);
    if (pointers.size === 2) {
      const old = pinch();
      pointers.set(event.pointerId, here);
      const next = pinch();
      zoom(next.distance / old.distance, old.x, old.y);
      pan(next.x - old.x, next.y - old.y);
      return;
    }
    if (!gesture.drag && Math.hypot(here.x - last.x, here.y - last.y) < 3) return;
    gesture.drag = true;
    if (gesture.node) move(gesture.node, here.x - last.x, here.y - last.y);
    else pan(here.x - last.x, here.y - last.y);
    pointers.set(event.pointerId, here);
  });
  function release(event) {
    if (!pointers.delete(event.pointerId) || pointers.size) return;
    if (event.type === 'pointerup' && !gesture.drag) select(gesture.node?.file.path);
    gesture = null;
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) mount.addEventListener(type, release);
  mount.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey && !stage.classList.contains('fullscreen')) return;
    event.preventDefault();
    const { x, y } = point(event);
    zoom(Math.exp(-clamp(event.deltaY, -100, 100) * .005), x, y);
  }, { passive: false });
  mount.addEventListener('focusin', event => {
    const node = target(event);
    if (node && !pointers.size) reveal(node);
  });
  mount.addEventListener('click', event => {
    // Assistive technologies may synthesize a click without a pointer sequence.
    if (event.detail === 0 && target(event)) select(target(event).file.path);
  });
  mount.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const node = target(event);
    if (event.key === 'Enter' || event.key === ' ') select(node?.file.path);
    else if (event.key === '+' || event.key === '=') zoom(1.25);
    else if (event.key === '-') zoom(1 / 1.25);
    else if (event.key === '0') fit();
    else if (event.key.startsWith('Arrow')) {
      const step = event.shiftKey ? 32 : 8;
      const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
      const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
      if (node) move(node, dx, dy);
      else pan(dx, dy);
    } else return;
    event.preventDefault();
  });
  stage.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || !stage.classList.contains('fullscreen')) return;
    const all = stage.querySelectorAll('button:not([hidden]), input, [tabindex="0"]');
    const first = all[0], last = all[all.length - 1];
    if (event.shiftKey && event.target === first || !event.shiftKey && event.target === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
  new ResizeObserver(() => {
    if (!report || !mount.clientWidth || !mount.clientHeight) return;
    if (lastWidth === mount.clientWidth && lastHeight === mount.clientHeight) return;
    if (!moved && lastWidth !== mount.clientWidth) {
      if ((lastWidth < 530) !== (mount.clientWidth < 530) && !focus) render();
      else { draw(); highlight(); }
    }
    else { lastWidth = mount.clientWidth; lastHeight = mount.clientHeight; fit(); }
  }).observe(mount);

  return { load, fit, zoom, reset, select };
})();
