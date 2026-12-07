import { describeGenerationHealth } from '../shared/model-generation-health.mjs';
import { describeModelPlazaRate } from '../shared/video-model-availability-sort.mjs';

function appendModelPlazaAvailability(parent, plazaRate, fallbackMetric) {
    const summary = describeModelPlazaRate(plazaRate);
    if (!summary.hasAnyRate) return null;
    const footer = document.createElement('div');
    footer.className = 'generation-health is-model-plaza';
    footer.dataset.health = summary.level;
    footer.title = summary.title;
    footer.setAttribute('aria-label', summary.title);

    const pills = document.createElement('span');
    pills.className = 'model-plaza-rate-pills';
    for (const item of summary.windows) {
        const pill = document.createElement('span');
        pill.className = 'model-plaza-rate-pill';
        pill.dataset.level = item.level;
        const label = document.createElement('em');
        label.textContent = item.label;
        const value = document.createElement('b');
        value.textContent = item.text;
        pill.append(label, value);
        pills.appendChild(pill);
    }
    footer.appendChild(pills);

    if (summary.durationText) {
        const duration = document.createElement('span');
        duration.className = 'generation-health-duration';
        duration.textContent = summary.durationText;
        footer.appendChild(duration);
    }

    parent.classList.add('has-generation-health');
    parent.appendChild(footer);
    const expiresIn = Date.parse(plazaRate?.validUntil) - Date.now();
    const timer = expiresIn > 0 && expiresIn <= 180000 ? setTimeout(() => {
        if (!footer.isConnected) return;
        footer.remove();
        appendGenerationHealth(parent, fallbackMetric, plazaRate);
    }, expiresIn + 10) : null;
    return () => { if (timer) clearTimeout(timer); };
}

export function appendGenerationHealth(parent, metric, plazaRate = null) {
    if (plazaRate) {
        const plazaCleanup = appendModelPlazaAvailability(parent, plazaRate, metric);
        if (plazaCleanup) return plazaCleanup;
    }
    const summary = describeGenerationHealth(metric);
    const footer = document.createElement('div');
    footer.className = 'generation-health';
    footer.dataset.health = summary.state;
    footer.title = summary.title;
    footer.setAttribute('aria-label', `${summary.title}\n${summary.duration}`);
    const strip = document.createElement('span');
    strip.className = 'generation-health-strip';
    strip.setAttribute('aria-hidden', 'true');
    for (const state of summary.samples) {
        const segment = document.createElement('i');
        segment.dataset.state = state;
        strip.appendChild(segment);
    }
    const duration = document.createElement('span');
    duration.className = 'generation-health-duration';
    duration.textContent = summary.duration;
    footer.append(strip, duration);
    parent.classList.add('has-generation-health');
    parent.appendChild(footer);
    const expiresIn = Date.parse(metric?.validUntil) - Date.now();
    const timer = expiresIn > 0 && expiresIn <= 180000 ? setTimeout(() => {
        if (!footer.isConnected) return;
        footer.remove();
        appendGenerationHealth(parent, metric, plazaRate);
    }, expiresIn + 10) : null;
    return () => { if (timer) clearTimeout(timer); };
}
