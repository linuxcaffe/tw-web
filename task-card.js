/**
 * TaskActionHandler - runs a card's actions (start, stop, done, delete, …) through TW.api.write
 * and reports back through callbacks; no dependency on a page's app object
 */
class TaskActionHandler {
    /**
     * @param {Object} options - Options de configuration
     * @param {Function} options.onTaskUpdate - called after a task changed
     * @param {Function} options.onTaskDelete - called after a task was deleted or completed
     * @param {Function} options.onEditRequest - called to open the editor
     * @param {Function} options.showNotification - shows a notification
     */
    constructor(options = {}) {
        this.onTaskUpdate = options.onTaskUpdate || (() => {});
        this.onTaskDelete = options.onTaskDelete || (() => {});
        this.onEditRequest = options.onEditRequest || (() => {});
        this.showNotification = options.showNotification || (() => {});
        this._busy = new Set();
    }

    async performTaskAction(taskUuid, action) {
        if (this._busy.has(taskUuid)) return;       // a second press while the first is on its way
        this._busy.add(taskUuid);
        try { await this._perform(taskUuid, action); } finally { this._busy.delete(taskUuid); }
    }

    async _perform(taskUuid, action) {
        const actionMap = {
            'start': 'POST',
            'stop': 'POST',
            'done': 'POST',
            'delete': 'DELETE'
        };

        const method = actionMap[action];
        const endpoint = action === 'delete' ? `api/task/${taskUuid}/delete` : `api/task/${taskUuid}/${action}`;

        try {
            const data = await TW.api.write(method, endpoint);

            if (TW.api.handleWriteResult(data)) return;
            if (data.success) {
                if (action === 'delete' || action === 'done') {
                    this.onTaskDelete(taskUuid);
                } else if (data.task) {
                    this.onTaskUpdate(data.task);
                } else {
                    this.onTaskUpdate(null);
                }
                const msg = data.warnings?.length
                    ? data.warnings.join('\n')
                    : (data.message || `Task ${action} successful`);
                window.twNav?.showOutput(msg);
            } else if (!(data.timed_out && data.cmd)) {
                window.twNav?.showOutput(data.message || data.error || `Failed to ${action} task`);
            }
        } catch (error) {
            window.twNav?.showOutput(TW.api.networkError(error));
        }
    }
    

    
    confirmDelete(taskUuid) {
        if (confirm('Are you sure you want to delete this task?')) {
            this.performTaskAction(taskUuid, 'delete');
        }
    }
}

/**
 * ScriptTaskActionHandler - the List's handler (main.js)
 */
class ScriptTaskActionHandler extends TaskActionHandler {
    constructor() {
        super({
            onTaskUpdate: (task) => {
                if (task) {
                    const taskIndex = app.tasks.findIndex(t => t.uuid === task.uuid);
                    if (taskIndex !== -1) {
                        app.tasks[taskIndex] = task;
                    }
                }
                app.renderTasks();
            },
            onTaskDelete: (taskUuid) => {
                app.removeTaskCard(taskUuid);
                app.tasks = app.tasks.filter(task => task.uuid !== taskUuid);
            },
            onEditRequest: (task) => {
                if (typeof taskEditor !== 'undefined') {
                    taskEditor.showForTask(task);
                } else {
                    console.error('taskEditor is not defined');
                }
            },
            showNotification: (message, type) => app.showNotification(message, type)
        });
    }
}


class TaskCardManager {
    static SYSTEM_TAGS = new Set(['PENDING','UNBLOCKED','TAGGED','ACTIVE','ANNOTATED','RECURRING','WAITING','DELETED','COMPLETED']);

    constructor(actionHandler = null) {
        this.actionHandler = actionHandler || new TaskActionHandler();
        // Single delegated listener for all action buttons
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-task-action]');
            if (!btn) return;
            const uuid   = btn.dataset.taskUuid;
            const action = btn.dataset.taskAction;
            if (!uuid || !action) return;
            if (action === 'delete') {
                this.actionHandler.confirmDelete(uuid);
            } else if (action === 'edit') {
                const card = btn.closest('.task-card');
                if (card && typeof taskEditor !== 'undefined') {
                    taskEditor.showForTask(JSON.parse(card.dataset.taskData));
                }
            } else {
                this.actionHandler.performTaskAction(uuid, action);
            }
        });
    }

    createTaskCard(task, { dep = false, parentId = null } = {}) {
        const pri    = String(task.priority || '');
        const tags   = (task.tags || []).filter(t => !TaskCardManager.SYSTEM_TAGS.has(t));
        const active = !!task.start;

        const priClass = ['1','2','H'].includes(pri) ? 'pri-high'
                       : ['3','4','M'].includes(pri) ? 'pri-med'
                       : ['5','6','L'].includes(pri) ? 'pri-low' : '';

        const proj      = task.project ? `<span class="card-proj">${this._e(task.project)}</span>` : '';
        const dueHtml   = this._due(task.due);
        const schedHtml = this._sched(task.scheduled);
        const durHtml   = task.sched_duration ? `<span class="card-dur">⏱ ${this._fmtDur(this._parseDur(task.sched_duration))}</span>` : '';
        const symHtml   = (label, symbol) => {
            label = this._e(label).replace(/"/g, '&quot;');   // _e leaves quotes alone
            return `<span class="card-ind" role="img" title="${label}" aria-label="${label}">${this._e(symbol)}</span>`;
        };
        // A tag with a symbol has both here: a line shows the symbol, an open card the name (styles.css)
        const tagsHtml  = tags.map(t => {
            const symbol = TW.indicators.tag(t);
            return `<span class="card-tag${symbol ? ' has-ind' : ''}">+${this._e(t)}</span>` + (symbol ? symHtml(`+${t}`, symbol) : '');
        }).join('');

        const anns = task.annotations || [];
        const annHtml = anns.length
            ? `<div class="card-annotations">${anns.map(a => `<div class="card-ann">${this._linkify(a.description)}</div>`).join('')}</div>`
            : '';

        const extrasBase = this._extras(task);
        const extrasStr  = parentId ? `parent:${parentId}${extrasBase ? '  ' + extrasBase : ''}` : extrasBase;
        const extrasHtml = extrasStr ? `<div class="card-extras">${this._e(extrasStr)}` +
            // shown where the station is named, so gittw keeps a history (nav.js sets tw-station)
            (task.uuid ? ` <a class="card-history" href="history.html?filter=${encodeURIComponent(task.uuid)}">history</a>` : '') +
            `</div>` : '';

        const card = document.createElement('div');
        card.className = 'task-card';
        if (dep)    card.classList.add('task-card-dep');
        if (active) card.classList.add('task-started');
        if (task.status === 'completed' || task.status === 'deleted') card.classList.add('task-' + task.status);
        card.dataset.taskId   = task.uuid;
        card.dataset.taskData = JSON.stringify(task);
        if (pri) card.dataset.pri = pri;
        if      (task.scheduled && task.due) card.dataset.type = 'both';
        else if (task.scheduled)             card.dataset.type = 'scheduled';
        else if (task.due)                   card.dataset.type = 'due';

        // A ring round the dot marks a recurring template or instance; without a priority, the ring alone
        const recur       = TW.recur.kind(task);
        const recurClass  = recur ? ` recur-${recur}` : '';
        const dotHtml     = (priClass || recur) ? `<span class="card-pri-dot ${priClass}${recurClass}"></span>` : '';
        // user:, group: … as symbols, on a line only: a card's extras spell them out
        const indHtml     = TW.indicators.of(task).map(({ name, value, symbol }) => symHtml(`${name}:${value}`, symbol)).join('');
        const metaContent = proj + dueHtml + schedHtml + durHtml + tagsHtml + indHtml;
        const metaHtml    = metaContent ? `<div class="card-meta">${metaContent}</div>` : '';
        if (anns.length) card.dataset.annotated = '1';

        const nonPending = task.status === 'completed' || task.status === 'deleted';
        card.innerHTML =
            `<div class="card-main">` +
                `<div class="card-desc">${dotHtml}<span class="card-desc-text">${this._e(task.description)}</span></div>` +
                metaHtml +
                extrasHtml +
                annHtml +
            `</div>` +
            `<div class="card-actions">` +
                (!nonPending ? `<button class="ca-btn ca-stop"   data-task-action="stop"   data-task-uuid="${task.uuid}" ${active ? '' : 'style="display:none"'}>⏸</button>` : '') +
                (!nonPending ? `<button class="ca-btn ca-start"  data-task-action="start"  data-task-uuid="${task.uuid}" ${active ? 'style="display:none"' : ''}>▶</button>` : '') +
                `<button class="ca-btn ca-edit"   data-task-action="edit"   data-task-uuid="${task.uuid}">✏</button>` +
                (!nonPending ? `<button class="ca-btn ca-done"   data-task-action="done"   data-task-uuid="${task.uuid}">✓</button>` : '') +
                (!nonPending ? `<button class="ca-btn ca-delete" data-task-action="delete" data-task-uuid="${task.uuid}">✕</button>` : '') +
            `</div>`;

        return card;
    }

    // Append task card + indented dep cards to container.
    // allLookup: Map<uuid, task> used to resolve dep UUIDs.
    appendWithDeps(container, task, allLookup) {
        container.appendChild(this.createTaskCard(task));
        if (task.depends && task.depends.length) {
            task.depends.forEach(uuid => {
                const dep = allLookup.get(uuid);
                if (dep) container.appendChild(this.createTaskCard(dep, { dep: true, parentId: task.id }));
            });
        }
    }

    _extras(task) {
        // Fields rendered elsewhere, or bookkeeping: never in extras.
        // edate is the agenda hook's copy of due/scheduled (shown above); r* are recurrence-overhaul's
        // own fields (the editor's Recur line shows them as the user wrote them).
        const HIDDEN = new Set([
            'uuid','description','status','priority','project','tags',
            'due','scheduled','sched_duration',
            'entry','modified','start','end',
            'annotations','mask','imask','parent',
            'id','urgency','depends','wait','recur',
            'edate','r','type','rend','rindex','rtemplate',
            'rtype','ranchor','rlast','rwait','rscheduled','runtil',
        ]);
        const date = (s, yr) => {
            const d = this._when(s);
            return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(yr ? { year: 'numeric' } : {}) })
                     : String(s);
        };

        // Always first: id (or, once done, uuid and end)
        const parts = [];
        const nonPending = task.status === 'completed' || task.status === 'deleted';
        if (nonPending) {
            if (task.uuid) parts.push(`uuid:${task.uuid.slice(0, 8)}`);
            if (task.end)  parts.push(`end:${date(task.end, true)}`);
        } else if (task.id) parts.push(`id:${task.id}`);

        if (task.depends) {
            const deps = Array.isArray(task.depends) ? task.depends
                       : String(task.depends).split(',').map(s => s.trim());
            const lookup = new Map((window._twAllTasks || []).map(t => [t.uuid, t]));
            const labels = deps.map(u => {
                const t = lookup.get(u);
                return t && t.id ? String(t.id) : u.slice(0, 8);
            });
            parts.push('dep:' + labels.join(','));
        }
        if (task.wait) parts.push(`wait:${date(task.wait)}`);

        // Recurrence: the rule, chain (period is the default), its end, an instance's number
        if (task.r)                parts.push(`r:${task.r}`);
        else if (task.recur)       parts.push(`recur:${task.recur}`);
        if (task.type === 'chain') parts.push('type:chain');
        if (task.rend)             parts.push(`rend:${this._fmtVal(task.rend)}`);
        if (task.rindex)           parts.push(`rindex:${task.rindex}`);

        // Other UDAs, A–Z. A key starting with _ is a page's own working field (agenda.js adds
        // _at, _type, _sort), never Taskwarrior's
        Object.keys(task).filter(k => !HIDDEN.has(k) && !k.startsWith('_')).sort().forEach(k => {
            const v = task[k];
            if (v === null || v === undefined || v === '') return;
            const fmt = Array.isArray(v) ? v.map(x => this._fmtVal(x)).join(',') : this._fmtVal(v);
            parts.push(`${k}:${fmt}`);
        });

        // Always last
        if (task.urgency != null) parts.push(`urgency:${Math.round(task.urgency * 10) / 10}`);

        return parts.join(', ');
    }

    // A task date (20260425T120000Z, UTC) as a Date, whose local day is the one to show; null if it isn't one
    _when(s) {
        const m = String(s).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
        return m && new Date(Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]));
    }

    _fmtVal(v) {
        const s = String(v);
        // TW date: 20260425T120000Z
        const dm = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
        if (dm) {
            const d = new Date(Date.UTC(+dm[1],+dm[2]-1,+dm[3],+dm[4],+dm[5],+dm[6]));
            const yr = d.getFullYear() !== new Date().getFullYear() ? {year:'numeric'} : {};
            return d.toLocaleDateString(undefined, {month:'short', day:'numeric', ...yr});
        }
        // UUID: truncate to first 8 chars
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s))
            return s.slice(0, 8);
        return s;
    }

    _due(due) {
        if (!due) return '';
        const m = due.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
        if (!m) return '';
        const d    = new Date(Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]));
        const days = (d - Date.now()) / 86400000;
        const cls  = days < 0 ? 'overdue' : days < 3 ? 'due-soon' : '';
        const lbl  = d.toLocaleDateString(undefined, {month:'short', day:'numeric'});
        return `<span class="card-due ${cls}">${lbl}</span>`;
    }

    _sched(scheduled) {
        if (!scheduled) return '';
        const d = this._when(scheduled);
        if (!d) return '';
        const lbl = d.toLocaleDateString(undefined, {month:'short', day:'numeric'});
        return `<span class="card-sched">${lbl}</span>`;
    }

    _parseDur(s) {
        if (!s) return 0;
        if (s.startsWith('PT')) {
            const m = s.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
            return m ? (+m[1]||0)*60 + (+m[2]||0) : 0;
        }
        const m = s.match(/(?:(\d+)h)?(?:(\d+)min)?/);
        return m ? (+m[1]||0)*60 + (+m[2]||0) : 0;
    }

    _fmtDur(mins) {
        if (!mins) return '';
        const h = Math.floor(mins/60), m = mins%60;
        return h && m ? `${h}h${m}m` : h ? `${h}h` : `${m}m`;
    }

    _linkify(raw) { return linkifyAnnotation(raw); }

    _e(t) {
        const d = document.createElement('div');
        d.textContent = String(t ?? '');
        return d.innerHTML;
    }
}

// ── Annotation launchers ──────────────────────────────────────────────────────
// Fetched once from /api/config; keys are lowercase label names e.g. {nb, file, man}
let _annLaunchers = null;
function resetLaunchersCache() { _annLaunchers = null; _getLaunchers(); }
async function _getLaunchers() {
    if (_annLaunchers) return _annLaunchers;
    try {
        const r = await fetch('api/config');
        const d = await r.json();
        _annLaunchers = {};
        for (const [k, v] of Object.entries(d.annotation_launchers || {}))
            _annLaunchers[k.toLowerCase()] = v;
        // Cards drawn before this came show such a note as plain text: make it the link it should be
        document.querySelectorAll('.card-ann').forEach(el => { el.innerHTML = linkifyAnnotation(el.textContent); });
    } catch { _annLaunchers = {}; }
    return _annLaunchers;
}
// Pre-warm so launchers are ready before first annotation render
_getLaunchers();

// What of nb is here (M7 a): warmed now, so a click can choose its path without waiting (a new
// tab only opens inside the click's own gesture), and refreshed after each nb: click.
let _nbHealthNow = null;
const _warmNbHealth = fresh => TW.nbHealth({ fresh }).then(h => { _nbHealthNow = h; }).catch(() => {});
_warmNbHealth(false);

// An nb: link when nb-web doesn't answer (M7 step 3, djp 2026-11-04): the note from this device,
// in Documents (termux-open, Android) or read-only here; each says it's a fallback, and why.
async function _openNoteHere(value, why) {
    const h = _nbHealthNow || {};
    const say = (m, type = 'info') => window.twNav?.showNotification?.(m, type);
    if (h.termuxOpen?.ok && h.notes?.ok) {
        const r = await fetch('api/nb/open', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify({ value }) }).catch(() => null);
        const d = r?.ok ? await r.json().catch(() => ({})) : null;
        if (d) { say(`${why}: opened the note in ${d.app || 'another app'}`); return; }
    }
    const r = await fetch('api/nb/note?value=' + encodeURIComponent(value)).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) {
        say(`${why}, and ${d.error || TW.NB_MISSING.notes}`, 'error');
        return;
    }
    _showNoteReadOnly(d, why);
}

function _showNoteReadOnly(d, why) {
    document.getElementById('tw-note-ro')?.remove();
    const esc = s => { const e = document.createElement('div'); e.textContent = s; return e.innerHTML; };
    const m = document.createElement('div');
    m.id = 'tw-note-ro';
    m.className = 'modal tw-note-ro';
    m.style.display = 'block';
    m.innerHTML = `<div class="modal-content" role="dialog" aria-modal="true" aria-label="${esc(d.name)}">
        <div class="modal-header"><h3>${esc(d.name)}</h3>
          <span class="close" role="button" tabindex="0" aria-label="Close">&times;</span></div>
        <p class="tw-note-ro-why">${esc(why)}: a read-only copy from this device (${esc(d.selector)}).</p>
        <pre class="tw-note-ro-text">${esc(d.text)}</pre></div>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.querySelector('.close').addEventListener('click', close);
    m.addEventListener('click', e => { if (e.target === m) close(); });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    m.tabIndex = -1;
    m.querySelector('.close').focus();
}

// Linkify annotation text: handles https?/ftp/file:// URIs, mailto:,
// and "label: value" annotation conventions dispatched via /api/launch.
function linkifyAnnotation(raw) {
    const esc = s => { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; };
    // URL pattern
    const URL_RE = /(?:https?|ftp|file):\/\/[^\s<>"']+|mailto:[^\s<>"']+/g;
    // Label pattern: word chars, colon, space, non-empty value (not a URL scheme)
    const LABEL_RE = /\b([a-z][a-z0-9_-]*):\s+([^\s<>"'][^\n<>"']*?)(?=\s*$|\s{2,}|$)/gi;

    // Build a unified match list sorted by index
    const matches = [];
    let m;
    const urlRe = new RegExp(URL_RE.source, 'g');
    while ((m = urlRe.exec(raw)) !== null) matches.push({ index: m.index, raw: m[0], type: 'url' });
    const labelRe = new RegExp(LABEL_RE.source, 'gi');
    while ((m = labelRe.exec(raw)) !== null)
        matches.push({ index: m.index, raw: m[0], label: m[1].toLowerCase(), value: m[2].trim(), type: 'label' });
    matches.sort((a, b) => a.index - b.index);

    // Remove overlapping matches; URLs take priority over labels when a URL
    // falls inside a label's span (e.g. "url: https://..." → plain prefix + link).
    const urlSpans = matches.filter(m => m.type === 'url').map(m => [m.index, m.index + m.raw.length]);
    const kept = [];
    let cursor = 0;
    for (const hit of matches) {
        if (hit.index < cursor) continue;
        if (hit.type === 'label') {
            const end = hit.index + hit.raw.length;
            if (urlSpans.some(([s]) => s >= hit.index && s < end)) continue;
        }
        kept.push(hit);
        cursor = hit.index + hit.raw.length;
    }

    let out = '', last = 0;
    for (const hit of kept) {
        out += esc(raw.slice(last, hit.index));
        if (hit.type === 'url') {
            out += `<a href="${hit.raw.replace(/"/g,'%22')}" target="_blank" rel="noopener noreferrer" class="ann-link">${esc(hit.raw)}</a>`;
        } else if (_annLaunchers && _annLaunchers[hit.label]) {
            // Only render as clickable if this label has a configured launcher
            out += `<a href="#" class="ann-link ann-launch" data-label="${esc(hit.label)}" data-value="${esc(hit.value)}">${esc(hit.raw)}</a>`;
        } else {
            out += esc(hit.raw);
        }
        last = hit.index + hit.raw.length;
    }
    return out + esc(raw.slice(last));
}

// Global delegated handler for launcher links and legacy file: links
document.addEventListener('click', async e => {
    const link = e.target.closest('a.ann-link');
    if (!link) return;

    if (link.classList.contains('ann-launch')) {
        e.preventDefault();
        e.stopPropagation();
        const label = link.dataset.label;
        const value = link.dataset.value;
        // Use cache directly (pre-warmed at load) to keep window.open inside the
        // user-gesture — awaiting _getLaunchers() would break the gesture chain
        // and cause browsers to open a new tab on every click.
        const launchers = _annLaunchers || await _getLaunchers();
        if (!launchers[label]) return;
        // nb: goes where the health check found nb-web (this device's address, the launcher's, or
        // nb-web's usual port where this page is: TW.nbHealth); else as the launcher says
        const found = label === 'nb' && _nbHealthNow?.nbWeb?.state === 'up' ? _nbHealthNow.nbWeb.url : '';
        const tmpl = found ? found + '#{value}' : launchers[label];
        const resolved = tmpl.replace('{value}', encodeURIComponent(value));
        const nbDown = label === 'nb' && _nbHealthNow && _nbHealthNow.nbWeb.state === 'down';
        if (label === 'nb') _warmNbHealth(true);
        if (/^https?:\/\//.test(resolved) && nbDown) {
            _openNoteHere(value, TW.NB_MISSING.down);
        } else if (/^https?:\/\//.test(resolved)) {
            // Same origin (the bundle: nb-web at /, tw-web at /tw/): in place, so Back returns.
            // Elsewhere: a plain new tab. Never a named window: in an Epiphany web app,
            // window.open(url, 'nb-web') made an empty popup and handed the URL to Firefox
            // (tw-nb-interop M7 (d), 2026-11-03).
            if (new URL(resolved, location.href).origin === location.origin) location.href = resolved;
            else window.open(resolved, '_blank', 'noopener');
        } else {
            fetch('api/launch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ label, value }),
            });
        }
    }
});
