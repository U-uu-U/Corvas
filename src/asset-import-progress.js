export class AssetImportProgress {
    constructor(host) {
        this.element = document.createElement('section');
        this.element.className = 'asset-import-progress';
        this.element.setAttribute('aria-label', '素材载入');
        this.element.hidden = true;
        this.tasks = new Set();
        host.appendChild(this.element);
        for (const event of ['pointerdown', 'mousedown', 'dblclick', 'wheel', 'contextmenu']) {
            this.element.addEventListener(event, e => e.stopPropagation());
        }
    }

    start(name) {
        const row = document.createElement('div');
        row.className = 'asset-import-row';
        row.dataset.state = 'loading';
        const title = document.createElement('span');
        title.className = 'asset-import-name';
        title.textContent = name;
        title.title = name;
        const status = document.createElement('span');
        status.className = 'asset-import-status';
        status.setAttribute('role', 'status');
        const dismiss = document.createElement('button');
        dismiss.className = 'asset-import-dismiss';
        dismiss.type = 'button';
        dismiss.title = '隐藏此载入提示';
        dismiss.setAttribute('aria-label', dismiss.title);
        dismiss.innerHTML = '<svg class="flow-icon flow-icon-sm" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-close"></use></svg>';
        const track = document.createElement('div');
        track.className = 'asset-import-track';
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-label', name);
        const bar = document.createElement('span');
        track.appendChild(bar);
        row.append(title, status, dismiss, track);
        this.element.appendChild(row);
        this.element.hidden = false;

        let settled = false;
        let timer;
        const slowTimer = setTimeout(() => {
            if (!settled) {
                row.dataset.slow = 'true';
                status.textContent = '载入较慢，仍在处理';
                track.setAttribute('aria-valuetext', status.textContent);
            }
        }, 60000);
        const remove = () => {
            settled = true;
            clearTimeout(timer);
            clearTimeout(slowTimer);
            row.remove();
            this.tasks.delete(task);
            this.element.hidden = this.tasks.size === 0;
        };
        const task = {
            update: label => {
                if (settled) return;
                status.textContent = label;
                track.setAttribute('aria-valuetext', label);
            },
            finish: (error = '', label = '已载入') => {
                if (settled) return;
                settled = true;
                clearTimeout(slowTimer);
                row.dataset.state = error ? 'error' : 'done';
                delete row.dataset.slow;
                status.textContent = error ? '载入失败' : label;
                track.setAttribute('aria-valuetext', status.textContent);
                if (error) {
                    const detail = document.createElement('div');
                    detail.className = 'asset-import-error';
                    detail.textContent = error;
                    row.appendChild(detail);
                } else {
                    track.setAttribute('aria-valuenow', '100');
                    timer = setTimeout(remove, 2200);
                }
            },
            remove
        };
        dismiss.addEventListener('click', remove);
        this.tasks.add(task);
        task.update('等待载入');
        return task;
    }

    clear() {
        for (const task of this.tasks) task.remove();
    }
}
