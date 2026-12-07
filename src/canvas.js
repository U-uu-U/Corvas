// ============================================================
// Flow Canvas — Canvas Manager (Konva.js)
// ============================================================

import Konva from 'konva';
import mediaPolicy from '../shared/board-media-policy.cjs';
import { installMediaViewportCulling } from './canvas-media-culling.js';
import { createAudioPlayer } from './canvas-audio-player.js';
import { GraphView } from './graph-view.js';
import { collectUpstreamMediaAttachments, collectUpstreamPromptContext } from './agent-attachments.js';
import { NODE_TYPES } from './node-types.js';
import { formatClientGenerationError, formatClientStatusMessage, generationFailureError } from './generation-progress.js';
import { iconSvg, nodeIconSvg } from './node-icons.js';
import { GraphRunner, STATUS } from './graph-runner.js';
import { generationNodeSignature } from '../shared/generation-node-state.mjs';
import { applyGeneratorStackResult } from '../shared/generation-result-state.mjs';
import {
    MAX_VIEWPORT_SCALE,
    MIN_VIEWPORT_SCALE,
    getCanvasTextFontSize,
    isCanvasTextContentVisible,
    normalizeWheelDelta,
    wheelZoomFactor,
    zoomViewportAtPoint
} from './viewport-zoom.js';
import { getSelectionToolbarPosition } from './selection-toolbar-layout.js';
import {
    fitCropRectToAspect,
    moveCropRect,
    normalizeCropRect,
    parseCropAspectRatio,
    resizeCropRect
} from './image-crop-layout.js';
import {
    getGeneratorComposerPosition,
    getGeneratorPlaceholderSize,
    getGeneratorSplitPositions
} from './generator-placeholder-layout.js';
import { formatGenerationElapsed, isGenerationRecoveryActive, canRecoverGenerationTask, isGenerationFailureConfirmed,
    generationTransferLabel, formatGenerationDownloadProgress } from './generation-progress.js';
import {
    clearGeneratorResults,
    ensureGeneratorResultEntries,
    getGeneratorResultLayout,
    getGeneratorResultEntries,
    keepFirstGeneratorResult,
    promoteGeneratorResult,
    removeGeneratorResultByFilePath,
    replaceGeneratorResultFilePath,
    resolveGeneratorResultMediaType,
    rotateGeneratorResults,
    setGeneratorResultLayout
} from './generator-result-stack.js';
import {
    IMAGE_ASPECT_RATIOS,
    IMAGE_RESOLUTION_TIERS,
    inferImageAspectRatio,
    inferImageResolutionTier,
    resolveGenerationDisplaySize,
    resolveImageDimensions
} from './image-node-settings.js';
import {
    createImageNodePromptDraft,
    mergeImageNodePromptConfig
} from './image-generation-preferences.js';
import {
    getGenerationRecord,
    getGenerationReuseConfig,
    hasGenerationRecord
} from './generation-record.js';
import {
    normalizeReferenceAnnotation,
    referenceMaterialLabel,
    withoutReferenceCitationGuide
} from './reference-citations.js';
import { isGptImage2Model, isMidjourneyImageModel, isNanoBananaModel } from './provider-capabilities.js';
import { assertModelRequest, checkModelRequest } from './model-config-ui.js';
import { formatModelSalePrice } from '../shared/model-presentation.mjs';
import {
    normalizeVideoModelSortMode,
    sortVideoProviderRows,
    sortVideoProviders
} from '../shared/video-model-availability-sort.mjs';
import { appendGenerationHealth } from './generation-health-indicator.js';
import { getThemeColor } from './theme.js';
import { showStatusNotification } from './status-notification.js';
import { AssetImportProgress } from './asset-import-progress.js';
import { ICONAMOON_GLYPHS } from './iconamoon-glyphs.js';
import { readUiScaleLimit, normalizeUiScaleLimit, UI_SCALE_LIMIT_CHANGED } from './canvas-ui-scale.js';
import {
    DEFAULT_IMAGE_PROMPT_PACK_ID,
    composePromptFromTemplate,
    findPromptTemplates,
    getPromptPack
} from './prompt-pack-registry.js';
import {
    VIDEO_CONTROL_BUTTON_WIDTH,
    VIDEO_CONTROL_HEIGHT,
    VIDEO_CONTROL_PROGRESS_RIGHT_PADDING,
    VIDEO_CONTROL_PROGRESS_X,
    getVideoControlLayout
} from './video-control-layout.js';
import {
    DEFAULT_SHORTCUTS,
    SHORTCUTS_CHANGED_EVENT,
    loadShortcutBindings,
    matchesShortcut,
    normalizeShortcutBindings
} from './shortcut-settings.js';

const OP_NODE_WIDTH = 300;
const OP_NODE_HEIGHT = 156;
const OP_NODE_HEIGHTS = {
    text: 210,
    image: 300,
    video: 236,
    batch: 156
};
const OP_NODE_FOOTER_HEIGHT = 48;
const OP_NODE_PROMPT_TOP = 43;
const OP_GENERATOR_REFERENCE_TOP = 42;
const OP_GENERATOR_PROMPT_TOP = 96;
const TEXT_NODE_MIN_WIDTH = 240;
const TEXT_NODE_MIN_HEIGHT = 156;
const TEXT_NODE_MAX_WIDTH = 1400;
const TEXT_NODE_MAX_HEIGHT = 1200;
const GENERATOR_BRANCH_GAP = 16;
const MIDJOURNEY_RESOLUTION_TIERS = ['1K', '2K'];
const MIDJOURNEY_VERSION_OPTIONS = [
    { value: '', label: '接口默认' },
    { value: '8.2', label: 'V8.2' },
    { value: '8.1', label: 'V8.1' },
    { value: '7', label: 'V7' },
    { value: '6.1', label: 'V6.1' },
    { value: 'niji-7', label: 'Niji 7' }
];
const MIDJOURNEY_PARAMETER_PRESETS = [
    {
        id: 'recommended',
        label: '推荐画质',
        description: 'V8.2、HD、Raw，兼顾提示词服从度与最终质量',
        values: {
            resolutionTier: '2K',
            midjourneyVersion: '8.2',
            midjourneyRaw: true,
            midjourneyQuality: 'default',
            midjourneyStylize: 200,
            midjourneyChaos: 10,
            midjourneyWeird: 0,
            midjourneyImageWeight: 1.5,
            midjourneyStyleWeight: 200,
            midjourneyStyleVersion: '6',
            midjourneyOmniWeight: 300,
            midjourneySeed: '',
            midjourneyTile: false,
            midjourneyDraft: false,
            midjourneyRepeat: 1,
            midjourneySpeed: '',
            midjourneyVisibility: ''
        }
    },
    {
        id: 'fast-hd',
        label: '极速高清',
        description: 'V8.1、HD、Raw，优先使用官方最快模型',
        values: {
            resolutionTier: '2K',
            midjourneyVersion: '8.1',
            midjourneyRaw: true,
            midjourneyQuality: 'default',
            midjourneyStylize: 150,
            midjourneyChaos: 5,
            midjourneyWeird: 0,
            midjourneyImageWeight: 1.5,
            midjourneyStyleWeight: 200,
            midjourneyStyleVersion: '6',
            midjourneyOmniWeight: 300,
            midjourneySeed: '',
            midjourneyTile: false,
            midjourneyDraft: false,
            midjourneyRepeat: 1,
            midjourneySpeed: 'fast',
            midjourneyVisibility: ''
        }
    },
    {
        id: 'v7-maximum',
        label: 'V7 极致',
        description: 'V7、Quality 4、Turbo，换取更高渲染投入',
        values: {
            resolutionTier: '1K',
            midjourneyVersion: '7',
            midjourneyRaw: true,
            midjourneyQuality: '4',
            midjourneyStylize: 200,
            midjourneyChaos: 5,
            midjourneyWeird: 0,
            midjourneyImageWeight: 1.5,
            midjourneyStyleWeight: 200,
            midjourneyStyleVersion: '6',
            midjourneyOmniWeight: 300,
            midjourneySeed: '',
            midjourneyTile: false,
            midjourneyDraft: false,
            midjourneyRepeat: 1,
            midjourneySpeed: 'turbo',
            midjourneyVisibility: ''
        }
    },
    {
        id: 'experimental',
        label: '实验拉满',
        description: 'V7 强度与变化参数拉满，并重复提交 4 组四宫格',
        values: {
            resolutionTier: '1K',
            midjourneyVersion: '7',
            midjourneyRaw: true,
            midjourneyQuality: '4',
            midjourneyStylize: 1000,
            midjourneyChaos: 100,
            midjourneyWeird: 3000,
            midjourneyImageWeight: 3,
            midjourneyStyleWeight: 1000,
            midjourneyStyleVersion: '6',
            midjourneyOmniWeight: 1000,
            midjourneySeed: 4294967295,
            midjourneyTile: false,
            midjourneyDraft: false,
            midjourneyRepeat: 4,
            midjourneySpeed: 'turbo',
            midjourneyVisibility: ''
        }
    }
];
const GENERATION_COMPOSER_CARET_ANCHOR = '\u200B';
const OP_STATUS_COLORS = {
    error: '#ef4444'
};
const OP_STATUS_LABELS = {
    idle: '待生成',
    queued: '排队中',
    running: '生成中',
    done: '已完成',
    error: '生成失败',
    canceled: '已中断'
};
const NODE_GLYPH_PATHS = {
    image: 'M3 4H17V16H3Z M5 13L8 10L10.5 12.5L13 9.5L17 14 M6.5 7.5H6.6',
    video: ICONAMOON_GLYPHS.video,
    audio: 'M4 8H7L11 5V15L7 12H4Z M14 7C16 9 16 11 14 13',
    document: 'M5 3H12L16 7V17H5Z M12 3V7H16 M8 10H13 M8 13H13',
    text: 'M4 5H16 M4 9H14 M4 13H12 M4 17H9',
    batch: 'M3 6L10 3L17 6L10 9Z M3 10L10 13L17 10 M3 14L10 17L17 14'
};

const IMAGE_DEFAULT_WIDTH = 300;
const DOC_DEFAULT_SIZE = 150;
const AUDIO_NODE_WIDTH = 300;
const AUDIO_NODE_HEIGHT = 96;
const CANVAS_BOUNDARY_MIN_WIDTH = 1400;
const CANVAS_BOUNDARY_MIN_HEIGHT = 1000;
const CANVAS_BOUNDARY_PADDING = 260;
const VIDEO_PLACEHOLDER_LONG_EDGE = 320;
const VIDEO_PLACEHOLDER_DEFAULT_RATIO = 16 / 9;
const PLAN_NODE_WIDTH = 1440;
const PLAN_NODE_HEIGHT = 620;
const PLAN_ROW_HEIGHT = 58;
const PLAN_CELL_LINE_HEIGHT = 16;
const PLAN_CELL_VERTICAL_PADDING = 18;
const PLAN_CELL_HEIGHT_ALLOWANCE = 10;
const PLAN_LAST_CELL_TOOLBAR_SPACE = 126;
const PLAN_HANDLE_X = -16;
const PLAN_OUTPUT_HANDLE_X_OFFSET = 16;
const PLAN_HANDLE_RADIUS = 7;
const PLAN_CONNECTION_BADGE_HEIGHT = 16;
const PLAN_SOURCE_CONNECTION_COLOR = '#b9bcc2';
const PLAN_OUTPUT_CONNECTION_COLOR = '#eceef1';
const PLAN_CONNECTION_PREVIEW_COLOR = '#34d399';
const PLAN_CONNECTION_LABEL_MAX_WIDTH = 180;
const PLAN_CONNECTION_SELECTED_LABEL_MAX_WIDTH = 260;
const PLAN_CONNECTION_LABEL_HEIGHT = 24;
const PLAN_CONNECTION_TOOLBAR_HEIGHT = 22;
const PLAN_CONNECTION_FOCUS_CARD_WIDTH = 310;
const PLAN_CONNECTION_FOCUS_CARD_HEIGHT = 92;
const PLAN_CONNECTION_HINT_HEIGHT = 24;
const PLAN_CONNECTION_PREVIEW_LABEL_MAX_WIDTH = 210;
const PLAN_CONNECTION_PREVIEW_LABEL_HEIGHT = 26;
const PLAN_CONNECTION_FANOUT_GAP = 10;
const PLAN_CONNECTION_FANOUT_MAX = 24;
const PLAN_CONNECTION_STYLES = {
    source: {
        color: PLAN_SOURCE_CONNECTION_COLOR,
        activeColor: '#d5d7db',
        halo: 'rgba(255, 255, 255, 0.12)',
        mutedOpacity: 0.34,
        activeOpacity: 0.82,
        mutedWidth: 1.5,
        activeWidth: 2.6,
        dash: [7, 9]
    },
    output: {
        color: PLAN_OUTPUT_CONNECTION_COLOR,
        activeColor: '#ffffff',
        halo: 'rgba(255, 255, 255, 0.16)',
        mutedOpacity: 0.72,
        activeOpacity: 0.96,
        mutedWidth: 2.2,
        activeWidth: 3.2,
        dash: []
    }
};
const PLAN_HEADER_ROW_HEIGHT = 28;
const INTERNAL_PROCESS_FILE_PREFIXES = ['flow_source_builtin_', 'flow_builtin_'];
const DEFAULT_STATUS_OPTIONS = ['未开始', '进行中', '待确认', '已完成'];

function normalizeDroppedText(value) {
    return String(value || '')
        .replace(/&amp;/gi, '&')
        .replace(/\\u002f/gi, '/')
        .replace(/\\\//g, '/');
}

function collectDroppedUrls(value) {
    const text = normalizeDroppedText(value);
    const urls = text.match(/https?:\/\/[^\s<>"']+/gi) || [];
    const encodedUrls = text.match(/https?%3a%2f%2f[^\s<>"']+/gi) || [];
    encodedUrls.forEach(url => {
        try {
            urls.push(decodeURIComponent(url));
        } catch (_) {
            // Ignore malformed encoded URLs.
        }
    });
    const relativePin = /(?:^|["'\s])(\/pin\/\d+\/?)(?=$|["'\s?#])/i.exec(text)?.[1];
    if (relativePin) urls.push(`https://www.pinterest.com${relativePin}`);
    const trimmed = text.trim();
    if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(trimmed)) urls.push(trimmed);
    return urls;
}

function scoreDroppedImageUrl(url, source = '', descriptor = '') {
    let score = 0;
    if (/^data:image\//i.test(url)) score += 700;
    if (/\.pinimg\.com\//i.test(url)) score += 500;
    if (/\.pinimg\.com\/originals\//i.test(url)) score += 400;
    const pinWidth = /\.pinimg\.com\/(\d+)x\//i.exec(url)?.[1];
    if (pinWidth) score += Math.min(300, Number.parseInt(pinWidth, 10) / 3);
    if (/\.(?:jpe?g|png|webp|gif|bmp|tiff?)(?:[?#]|$)/i.test(url)) score += 180;
    if (source === 'srcset') score += 80;
    if (source === 'img') score += 50;
    const width = Number.parseInt(descriptor, 10);
    if (Number.isFinite(width)) score += Math.min(100, width / 20);
    if (/pinterest\.[^/]+\/pin\//i.test(url)) score -= 200;
    return score;
}

function collectDroppedImageUrls(dataTransfer, extraPayloads = []) {
    const candidates = [];
    const add = (value, source = '', descriptor = '') => {
        collectDroppedUrls(value).forEach(url => {
            candidates.push({ url, score: scoreDroppedImageUrl(url, source, descriptor) });
            const resizedPin = /^(https?:\/\/i\.pinimg\.com\/)(?:\d+x)(\/.*)$/i.exec(url);
            if (resizedPin && !/\/736x\//i.test(url)) {
                const largerUrl = `${resizedPin[1]}736x${resizedPin[2]}`;
                candidates.push({
                    url: largerUrl,
                    score: scoreDroppedImageUrl(largerUrl, 'srcset', '736w')
                });
            }
        });
    };

    const html = dataTransfer?.getData?.('text/html') || '';
    if (html) {
        try {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            doc.querySelectorAll('img, source, video, image, [style]').forEach(element => {
                ['src', 'data-src', 'data-original', 'data-lazy-src', 'poster', 'href', 'xlink:href'].forEach(attribute => {
                    add(element.getAttribute(attribute), 'img');
                });
                ['srcset', 'data-srcset'].forEach(attribute => {
                    String(element.getAttribute(attribute) || '').split(',').forEach(entry => {
                        const [candidateUrl, descriptor] = entry.trim().split(/\s+/, 2);
                        add(candidateUrl, 'srcset', descriptor);
                    });
                });
                add(element.getAttribute('style'), 'style');
            });
            doc.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"], a[href]').forEach(element => {
                add(element.getAttribute('content') || element.getAttribute('href'), 'html');
            });
        } catch (error) {
            console.warn('[Canvas] HTML drop parsing failed:', error);
        }
        add(html, 'html-raw');
    }

    const handledTypes = new Set(['text/html']);
    Array.from(dataTransfer?.types || []).forEach(type => {
        const normalizedType = String(type || '').toLowerCase();
        if (!type || normalizedType === 'files' || handledTypes.has(normalizedType)) return;
        try {
            add(dataTransfer.getData(type), normalizedType);
            handledTypes.add(normalizedType);
        } catch (_) {
            // Some browser-specific drag formats cannot be read outside their source app.
        }
    });
    ['text/uri-list', 'text/plain', 'text/x-moz-url', 'text/x-moz-url-data', 'url', 'downloadurl'].forEach(type => {
        if (handledTypes.has(type)) return;
        try {
            add(dataTransfer?.getData?.(type), type);
        } catch (_) {
            // Try the remaining known formats.
        }
    });
    extraPayloads.forEach(payload => add(payload?.value, payload?.type || 'drag-item'));

    const bestByUrl = new Map();
    candidates.forEach(candidate => {
        const normalizedUrl = candidate.url.replace(/[),.;]+$/, '');
        const previous = bestByUrl.get(normalizedUrl);
        if (!previous || candidate.score > previous.score) {
            bestByUrl.set(normalizedUrl, { ...candidate, url: normalizedUrl });
        }
    });
    return [...bestByUrl.values()]
        .sort((left, right) => right.score - left.score)
        .map(candidate => candidate.url);
}

export class CanvasManager {
    constructor(containerId, storeData, contextMenu, planService = null, options = {}) {
        this.options = options;
        this.storeData = storeData;
        this.contextMenu = contextMenu;
        this.planService = planService;
        this.listeners = {};
        this.items = new Map();
        this.plans = new Map();
        this.selectedItems = new Set();
        this.currentFilter = 'all';
        this.isAltPressed = false;
        this.shortcutBindings = loadShortcutBindings();
        document.addEventListener(SHORTCUTS_CHANGED_EVENT, event => {
            this.shortcutBindings = normalizeShortcutBindings(event.detail);
        });

        const container = document.getElementById(containerId);
        this.container = container;
        this.stage = new Konva.Stage({
            container: containerId,
            width: container.offsetWidth,
            height: container.offsetHeight,
            draggable: true
        });

        // ── 修复加载光标：阻止浏览器原生 HTML5 拖拽行为 ──
        container.addEventListener('dragstart', (e) => {
            if (e.target === this.nativeDragProxy) return;
            e.preventDefault();
        });
        if (!container.style.position) container.style.position = 'relative';
        container.style.cursor = 'default';
        this._createSelectionToolbar();

        this.boundaryLayer = new Konva.Layer({ listening: false });
        this.canvasBoundary = new Konva.Rect({
            listening: false,
            visible: false,
            fill: 'transparent',
            stroke: 'transparent',
            strokeWidth: 1,
            dash: [10, 8],
            strokeScaleEnabled: false,
            perfectDrawEnabled: false
        });
        this.boundaryLayer.add(this.canvasBoundary);
        this.stage.add(this.boundaryLayer);
        this._canvasBounds = null;
        this._minimapDrawPending = false;
        this._minimapTransform = null;
        this._minimapUserVisible = false;
        this._gridVisible = true;
        this._connectionsVisible = true;
        this._autoSnapEnabled = this.storeData.autoSnapEnabled !== false;

        this.layer = new Konva.Layer();
        this.stage.add(this.layer);

        this.transientLayer = new Konva.Layer();
        this.stage.add(this.transientLayer);

        this.graphView = new GraphView(this, Konva);
        this._onThemeChange = () => {
            this.items.forEach(item => {
                if (item?.data?.kind === 'op') this.refreshOpNode(item.data.id);
                else if (item?.data && item.group) {
                    const displayNode = item.group.findOne?.('.displayNode') || item.group.findOne?.('.fallbackBg');
                    if (displayNode) this._styleMediaSurface(item.data, displayNode);
                }
            });
            this.graphView?.refreshPortTheme();
            this.graphView?.renderAllPorts();
            this.graphView?.sync();
            this.syncBackground();
            this._scheduleMinimapDraw();
            this.layer.batchDraw();
        };
        document.documentElement.addEventListener('flow-canvas-theme-change', this._onThemeChange);
        this.uiScaleLimit = readUiScaleLimit();
        this._onUiScaleLimitChange = event => {
            this.uiScaleLimit = normalizeUiScaleLimit(event.detail?.limit);
            this._syncVideoControlLayout();
            this.layer.batchDraw();
        };
        document.documentElement.addEventListener(UI_SCALE_LIMIT_CHANGED, this._onUiScaleLimitChange);
        this._onReferenceAnnotationMetadata = event => {
            const filePath = String(event.detail?.filePath || '');
            const annotation = normalizeReferenceAnnotation(event.detail?.metadata?.referenceAnnotation);
            const normalized = normalizePathForCompare(resolveCanvasFilePath(filePath));
            if (!normalized) return;
            this.items.forEach(item => {
                if (normalizePathForCompare(resolveCanvasFilePath(item.data?.filePath)) === normalized) {
                    item.data.referenceAnnotation = annotation;
                }
            });
            if (this._generationComposer?.nodeId) {
                this._renderGenerationComposerReferences(this._generationComposer.nodeId);
            }
        };
        document.addEventListener('asset-reference-annotation-updated', this._onReferenceAnnotationMetadata);
        this.generationPlaceholders = new Map();
        this.pendingGenerationPlacements = new Map();
        this.generationTaskStates = new Map();

        this.selectionRect = new Konva.Rect({
            fill: 'rgba(255, 255, 255, 0.1)',
            stroke: '#b9bcc2',
            strokeWidth: 1,
            visible: false,
        });
        this.layer.add(this.selectionRect);

        this.imageTransformer = new Konva.Transformer({
            enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
            rotateEnabled: false,
            keepRatio: true,
            flipEnabled: false,
            ignoreStroke: true,
            borderStroke: '#b9bcc2',
            borderStrokeWidth: 1.5,
            anchorFill: '#f8fbff',
            anchorStroke: '#b9bcc2',
            anchorStrokeWidth: 2,
            anchorSize: 11,
            anchorCornerRadius: 6,
            padding: 2,
            boundBoxFunc: (oldBox, newBox) => {
                if (Math.abs(newBox.width) < 48 || Math.abs(newBox.height) < 48) return oldBox;
                return newBox;
            }
        });
        this.imageTransformer.on('transformstart', () => this._beginImageResize());
        this.imageTransformer.on('transform', () => this._updateImageResize());
        this.imageTransformer.on('transformend', () => this._finishImageResize());
        this.layer.add(this.imageTransformer);

        // GIF 叠加层
        this.gifOverlay = document.createElement('div');
        this.gifOverlay.style.position = 'absolute';
        this.gifOverlay.style.top = '0';
        this.gifOverlay.style.left = '0';
        this.gifOverlay.style.width = '100%';
        this.gifOverlay.style.height = '100%';
        this.gifOverlay.style.pointerEvents = 'none'; // 让鼠标事件穿透到画布
        this.gifOverlay.style.overflow = 'hidden';
        container.appendChild(this.gifOverlay);

        this.nativeDragProxy = document.createElement('div');
        this.nativeDragProxy.draggable = true;
        Object.assign(this.nativeDragProxy.style, {
            position: 'absolute',
            inset: '0',
            opacity: '0',
            pointerEvents: 'none',
            zIndex: '30',
            cursor: 'copy'
        });
        container.appendChild(this.nativeDragProxy);
        this._nativeDragProxyActive = false;

        this.planInlineLayer = document.createElement('div');
        this.planInlineLayer.className = 'plan-inline-layer';
        container.appendChild(this.planInlineLayer);
        this.opInlineLayer = document.createElement('div');
        this.opInlineLayer.className = 'op-inline-layer';
        container.appendChild(this.opInlineLayer);
        this._activeOpPromptEditor = null;
        this._textNodeEditors = new Map();
        this._textNodeChangeTimers = new Map();
        this._activeMediaTitleEditor = null;
        this._visualExtractingNodeIds = new Set();
        this._generationComposer = null;
        this._generationTypeMenu = null;
        this._activeImageCrop = null;
        this._imageCropPointerCleanup = null;
        this._activeNodeReferenceTargetId = null;
        this.planInlineEditors = new Map();
        this._inlinePlanChangeTimers = new Map();
        this._hoveredPlanId = null;
        this._hoveredPlanRowKey = null;
        this._hoveredReferenceItem = null;
        this._hoveredMediaItemId = null;
        this._hoveredConnectionTargetId = null;
        this._selectedPlanConnection = null;
        this._activePlanReferencePick = null;
        this._planReferencePickTargetId = null;
        this._activeMediaReferencePick = null;
        this._mediaReferenceSelections = { image: [], video: [], audio: [] };
        this._mediaReferenceHighlightIds = new Set();
        this._lastMediaReferencePointerPick = null;
        this._referenceHighlightIds = new Set();
        this._isDraggingPlanReference = false;
        this._isGeneratingPlanRow = false;
        this._dragConnectionRefreshTimer = null;
        this._lastDragConnectionRefreshAt = 0;
        this._setupCanvasMinimap();
        this._setupCanvasViewDock();
        this._setupCanvasToolRail();

        if (storeData.viewport) {
            const initialScale = Math.max(
                MIN_VIEWPORT_SCALE,
                Math.min(MAX_VIEWPORT_SCALE, Number(storeData.viewport.scale) || 1)
            );
            this.stage.position({ x: storeData.viewport.x, y: storeData.viewport.y });
            this.stage.scale({ x: initialScale, y: initialScale });
        }

        // ── 性能优化：rAF 合并高频事件 ──
        this._rafPending = false;
        this._wheelZoomFrame = 0;
        this._wheelZoomDelta = 0;
        this._wheelZoomPointer = null;
        this._bgCachedScale = -1;   // 缓存上次 SVG 对应的 scale
        this._bgCachedSvg = '';     // 缓存的 SVG data URI
        this._bgCachedSize = 0;     // 缓存的 screenSize

        // ── 内容加载调度：卡片分批创建完成后，素材全量常驻加载 ──
        this._cullPending = false;
        this._cullTimer = null;     // 节流定时器
        this._CULL_THROTTLE_MS = 150; // culling 检查最小间隔
        this._CULL_IDLE_MS = 240;   // 平移/缩放停止后再加载，避免拖动时解码图片
        this._renderGeneration = 0;
        this._contentLoadQueue = [];
        this._activeContentLoads = 0;
        this._MAX_CONTENT_LOADS = 4;
        this.resourceSaverMode = !!this.storeData.resourceSaver;
        this._RESOURCE_HOVER_DELAY_MS = 450;

        let viewportScaleX = this.stage.scaleX();
        let viewportScaleY = this.stage.scaleY();
        this.stage.on('xChange yChange scaleXChange scaleYChange', () => {
            if (!this._rafPending) {
                this._rafPending = true;
                requestAnimationFrame(() => {
                    this._rafPending = false;
                    const scaleChanged = viewportScaleX !== this.stage.scaleX() || viewportScaleY !== this.stage.scaleY();
                    viewportScaleX = this.stage.scaleX();
                    viewportScaleY = this.stage.scaleY();
                    if (!this._activeCanvasPanStop) this._syncHoveredMediaItemAtPointer();
                    this._scheduleSelectionToolbarSync();
                    this._positionImageCropOverlay();
                    this.syncGifs();
                    this.syncBackground();
                    if (scaleChanged) this._syncViewportFixedControls();
                    this.syncPlanInlineEditors({ syncGraph: false });
                    this.graphView?._syncPending();
                    this._textNodeEditors.forEach((_, nodeId) => this._positionPersistentTextEditor(nodeId));
                    this._positionOpPromptEditor();
                    this._positionMediaTitleEditor();
                    this._positionGenerationComposer();
                    this._scheduleMinimapDraw();
                    this.graphView?.scheduleVisiblePortsRefresh();
                    this._scheduleCullCheck(this._CULL_IDLE_MS);
                });
            }
        });

        this.bindEvents();
        this.renderInitialItems();
        this.syncBackground();

        // 用 ResizeObserver 监听容器尺寸变化（侧边栏开关、窗口缩放等都能捕获）
        const ro = new ResizeObserver(() => {
            this.stage.width(container.offsetWidth);
            this.stage.height(container.offsetHeight);
            this.syncPlanInlineEditors();
            this._syncPersistentTextEditors();
            this._positionOpPromptEditor();
            this._positionMediaTitleEditor();
            this._positionGenerationComposer();
            this._scheduleSelectionToolbarSync();
            this._positionImageCropOverlay();
            this._refreshCanvasBoundary();
            this.graphView?.scheduleVisiblePortsRefresh(0);
        });
        ro.observe(container);

        document.addEventListener('context-remove', (e) => {
            let changed = false;
            if (e.detail.planIds) {
                e.detail.planIds.forEach(id => this.removePlanById(id));
                changed = true;
                this.emit('plansChanged');
            }
            if (e.detail.itemIds) {
                e.detail.itemIds.forEach(id => this.removeItemById(id));
                changed = true;
            } else if (e.detail.filePaths) {
                e.detail.filePaths.forEach(p => this.removeFile(p));
                changed = true;
            } else if (e.detail.filePath) {
                this.removeFile(e.detail.filePath);
                changed = true;
            }
            if (changed) this.emit('change');
        });

        document.addEventListener('context-edit-node', event => {
            const nodeId = event.detail?.nodeId;
            if (nodeId) this.openOpNodeEditor(nodeId);
        });

        document.addEventListener('context-run-node', event => {
            const nodeId = event.detail?.nodeId;
            if (nodeId) void this.runFromNode(nodeId);
        });

        document.addEventListener('context-relay-task', event => {
            const nodeId = event.detail?.nodeId;
            const data = this.items.get(nodeId)?.data;
            const task = this.generationTaskStates.get(nodeId);
            if (!window.flowCanvas?.relay) { this._showCanvasStatus('请重启 Corvas 后打开中转站'); return; }
            void window.flowCanvas.relay.open({ nodeId, clientTaskId: task?.id,
                taskId: task?.taskId || data?.generation?.taskId, site: task?.site || data?.generation?.relaySite })
                .catch(error => this._showCanvasStatus(error.message, 0, 'error'));
        });

        document.addEventListener('context-duplicate-node', event => {
            this.duplicateItems(event.detail?.itemIds || []);
        });
    }

    syncGifs() {
        const scale = this.stage.scaleX();
        const stagePos = this.stage.position();
        this.items.forEach(item => {
            if (item.gifDomElement) {
                if (item.group.isVisible()) {
                    const gx = item.group.x();
                    const gy = item.group.y();
                    // 计算屏幕绝对坐标
                    const screenX = gx * scale + stagePos.x;
                    const screenY = gy * scale + stagePos.y;
                    item.gifDomElement.style.transform = `translate(${screenX}px, ${screenY}px) scale(${scale})`;
                } else {
                    item.gifDomElement.style.display = 'none';
                }
            }
        });
    }

    syncBackground() {
        const gridEl = document.getElementById('canvasGrid');
        if (!gridEl) return;
        if (!this._gridVisible) {
            gridEl.style.opacity = '0';
            return;
        }

        const scale = this.stage.scaleX();
        const pos = this.stage.position();

        const GRID_SIZE = 32;
        const screenSize = GRID_SIZE * scale;

        // 自适应透明度
        let opacity = 1;
        if (scale < 0.2) opacity = 0;
        else if (scale < 0.5) opacity = (scale - 0.2) / 0.3;
        if (scale > 5) opacity *= Math.max(0, 1 - (scale - 5) / 5);

        if (opacity <= 0) {
            gridEl.style.opacity = '0';
            return;
        }

        gridEl.style.opacity = '1';

        // ── 关键优化：只在 scale 变化时重建 SVG，平移只更新 position ──
        if (scale !== this._bgCachedScale) {
            this._bgCachedScale = scale;
            this._bgCachedSize = screenSize;

            const dotR = Math.max(0.55, Math.min(1.05, scale * 0.72));
            const dotColor = getThemeColor('canvas-grid-dot', `rgba(255,255,255,${(opacity * 0.11).toFixed(3)})`);
            const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${screenSize}' height='${screenSize}'><circle cx='${screenSize / 2}' cy='${screenSize / 2}' r='${dotR}' fill='${dotColor}'/></svg>`;
            this._bgCachedSvg = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

            gridEl.style.backgroundImage = this._bgCachedSvg;
            gridEl.style.backgroundSize = `${screenSize}px ${screenSize}px`;
        }

        // 平移时只更新偏移（非常轻量）
        const offsetX = pos.x % this._bgCachedSize;
        const offsetY = pos.y % this._bgCachedSize;
        gridEl.style.backgroundPosition = `${offsetX}px ${offsetY}px`;
    }

    _setupCanvasMinimap() {
        this.minimapPanel = document.getElementById('canvasMinimap');
        this.minimapCanvas = document.getElementById('canvasMinimapMap');
        this.minimapZoom = document.getElementById('canvasMinimapZoom');
        this.minimapFitButton = document.getElementById('canvasMinimapFit');
        if (!this.minimapCanvas) return;

        this.minimapFitButton?.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.fitAll();
        });

        const finishDrag = (event) => {
            if (!this._minimapDragging) return;
            this._minimapDragging = false;
            this._minimapDragOffset = null;
            this.minimapCanvas.classList.remove('is-dragging');
            try { this.minimapCanvas.releasePointerCapture(event.pointerId); } catch (_) { }
            this.emit('change');
        };

        const navigate = (event, preserveOffset = true) => {
            const transform = this._minimapTransform;
            if (!transform) return;
            const rect = this.minimapCanvas.getBoundingClientRect();
            const mapX = event.clientX - rect.left;
            const mapY = event.clientY - rect.top;
            let worldX = (mapX - transform.offsetX) / transform.scale + transform.bounds.x;
            let worldY = (mapY - transform.offsetY) / transform.scale + transform.bounds.y;
            if (preserveOffset && this._minimapDragOffset) {
                worldX -= this._minimapDragOffset.x;
                worldY -= this._minimapDragOffset.y;
            }
            this._centerViewportAt(worldX, worldY);
        };

        this.minimapCanvas.addEventListener('pointerdown', (event) => {
            if (event.button !== 0 || !this._minimapTransform) return;
            event.preventDefault();
            event.stopPropagation();
            const rect = this.minimapCanvas.getBoundingClientRect();
            const mapX = event.clientX - rect.left;
            const mapY = event.clientY - rect.top;
            const viewport = this._minimapViewportRect;
            if (viewport && mapX >= viewport.x && mapX <= viewport.x + viewport.width
                && mapY >= viewport.y && mapY <= viewport.y + viewport.height) {
                const transform = this._minimapTransform;
                const worldX = (mapX - transform.offsetX) / transform.scale + transform.bounds.x;
                const worldY = (mapY - transform.offsetY) / transform.scale + transform.bounds.y;
                const center = this._getViewportCenter();
                this._minimapDragOffset = { x: worldX - center.x, y: worldY - center.y };
            } else {
                this._minimapDragOffset = null;
                navigate(event, false);
            }
            this._minimapDragging = true;
            this.minimapCanvas.classList.add('is-dragging');
            this.minimapCanvas.setPointerCapture(event.pointerId);
        });

        this.minimapCanvas.addEventListener('pointermove', (event) => {
            if (!this._minimapDragging) return;
            event.preventDefault();
            navigate(event, true);
        });
        this.minimapCanvas.addEventListener('pointerup', finishDrag);
        this.minimapCanvas.addEventListener('pointercancel', finishDrag);

        this.minimapCanvas.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                this.fitAll();
                return;
            }
            const directions = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1]
            };
            const direction = directions[event.key];
            if (!direction) return;
            event.preventDefault();
            const center = this._getViewportCenter();
            const stepX = this.stage.width() / this.stage.scaleX() * 0.12;
            const stepY = this.stage.height() / this.stage.scaleY() * 0.12;
            this._centerViewportAt(center.x + direction[0] * stepX, center.y + direction[1] * stepY);
            this.emit('change');
        });
    }

    _setupCanvasViewDock() {
        this.canvasMinimapToggle = document.getElementById('canvasMinimapToggle');
        this.canvasConnectionsToggle = document.getElementById('canvasConnectionsToggle');
        this.canvasGridToggle = document.getElementById('canvasGridToggle');
        this.canvasSnapToggle = document.getElementById('canvasSnapToggle');
        this.canvasFitToggle = document.getElementById('canvasFitToggle');

        const stop = (event) => {
            event.preventDefault();
            event.stopPropagation();
        };

        this.canvasMinimapToggle?.addEventListener('click', (event) => {
            stop(event);
            this._minimapUserVisible = !this._minimapUserVisible;
            const hasEntries = this._collectCanvasOverviewEntries().length > 0;
            if (this.minimapPanel) this.minimapPanel.hidden = !this._minimapUserVisible || !hasEntries;
            this._scheduleMinimapDraw();
            this._syncCanvasViewDock();
        });

        this.canvasConnectionsToggle?.addEventListener('click', (event) => {
            stop(event);
            this._connectionsVisible = !this._connectionsVisible;
            this.graphView?.setConnectionsVisible(this._connectionsVisible);
            this._syncCanvasViewDock();
        });

        this.canvasGridToggle?.addEventListener('click', (event) => {
            stop(event);
            this._gridVisible = !this._gridVisible;
            this._bgCachedScale = -1;
            this.syncBackground();
            this._syncCanvasViewDock();
        });

        this.canvasSnapToggle?.addEventListener('click', (event) => {
            stop(event);
            this._autoSnapEnabled = !this._autoSnapEnabled;
            this.storeData.autoSnapEnabled = this._autoSnapEnabled;
            this._syncCanvasViewDock();
            this._showCanvasStatus(this._autoSnapEnabled ? '已开启自动吸附' : '已关闭自动吸附');
            this.emit('change');
        });

        this.canvasFitToggle?.addEventListener('click', (event) => {
            stop(event);
            this.fitAll();
        });

        this._syncCanvasViewDock();
    }

    _setupCanvasToolRail() {
        const projectChip = document.getElementById('canvasProjectChip');
        const searchButton = document.getElementById('canvasToolSearch');
        const planButton = document.getElementById('canvasToolPlan');
        this.canvasNodeSearch = document.getElementById('canvasNodeSearch');
        this.canvasNodeSearchInput = document.getElementById('canvasNodeSearchInput');
        this.canvasNodeSearchResults = document.getElementById('canvasNodeSearchResults');

        projectChip?.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            this._toggleCanvasNodeSearch(false);
            document.dispatchEvent(new CustomEvent('toggle-folder-groups'));
        });
        planButton?.addEventListener('click', () => document.getElementById('newPlanBtn')?.click());

        searchButton?.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            document.dispatchEvent(new CustomEvent('close-asset-library'));
            this._toggleCanvasNodeSearch();
        });
        this.canvasNodeSearchInput?.addEventListener('input', () => this._renderCanvasNodeSearchResults());
        this.canvasNodeSearchInput?.addEventListener('keydown', event => {
            if (event.key === 'Escape') this._toggleCanvasNodeSearch(false);
            if (event.key === 'Enter') this.canvasNodeSearchResults?.querySelector('button')?.click();
        });

        document.addEventListener('mousedown', event => {
            if (this.canvasNodeSearch?.hidden) return;
            if (this.canvasNodeSearch.contains(event.target) || searchButton?.contains(event.target)) return;
            this._toggleCanvasNodeSearch(false);
        });

        const groupList = document.getElementById('folderGroupList');
        if (groupList) {
            this._canvasProjectObserver = new MutationObserver(() => this._syncCanvasProjectName());
            this._canvasProjectObserver.observe(groupList, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeFilter: ['class']
            });
            this._canvasProjectObserver.observe(document.body, {
                attributes: true,
                attributeFilter: ['class']
            });
        }
        this._syncCanvasProjectName();
    }

    _syncCanvasProjectName() {
        const button = document.getElementById('canvasProjectChip');
        if (!button) return;
        const activeName = document.querySelector('.folder-group-item.active .group-name')?.textContent?.trim();
        const expanded = !document.body.classList.contains('sidebar-closed');
        const label = `${expanded ? '收起' : '打开'}文件夹组${activeName ? `：${activeName}` : ''}`;
        button.title = label;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-expanded', String(expanded));
        button.classList.toggle('active', expanded);
    }

    _toggleCanvasNodeSearch(force) {
        if (!this.canvasNodeSearch) return;
        const shouldOpen = typeof force === 'boolean' ? force : this.canvasNodeSearch.hidden;
        this.canvasNodeSearch.hidden = !shouldOpen;
        document.getElementById('canvasToolSearch')?.classList.toggle('active', shouldOpen);
        if (!shouldOpen) return;
        this.canvasNodeSearchInput.value = '';
        this._renderCanvasNodeSearchResults();
        requestAnimationFrame(() => this.canvasNodeSearchInput?.focus());
    }

    _renderCanvasNodeSearchResults() {
        const host = this.canvasNodeSearchResults;
        if (!host) return;
        const query = String(this.canvasNodeSearchInput?.value || '').trim().toLowerCase();
        const results = [];
        this.items.forEach((entry, id) => {
            if (!entry?.group?.isVisible?.()) return;
            const data = entry.data || {};
            const mediaType = data.kind === 'op' ? data.nodeType : this._getItemMediaType(data);
            const title = this._canEditMediaTitle(data, mediaType)
                ? this._mediaDisplayName(data, mediaType)
                : data.kind === 'op'
                ? (data.title || NODE_TYPES[data.nodeType]?.title || '节点')
                : (mediaType === 'image'
                    ? this._mediaDisplayName(data, mediaType)
                    : (this._fileNameFromPath(data.filePath) || `空${this._nodeTypeLabel(mediaType, data)}节点`));
            const haystack = `${title} ${mediaType} ${data.filePath || ''}`.toLowerCase();
            if (query && !haystack.includes(query)) return;
            results.push({ id, title, mediaType, entry });
        });

        results.sort((left, right) => left.title.localeCompare(right.title, 'zh-CN'));
        host.replaceChildren();
        if (!results.length) {
            const empty = document.createElement('div');
            empty.className = 'canvas-node-search-empty';
            empty.textContent = '没有匹配的节点或素材';
            host.appendChild(empty);
            return;
        }

        results.slice(0, 80).forEach(result => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'canvas-node-search-result';
            const iconId = result.mediaType === 'video'
                ? 'icon-video'
                : result.mediaType === 'audio'
                    ? 'icon-audio'
                    : result.mediaType === 'image'
                        ? 'icon-image'
                        : 'icon-canvas';
            button.innerHTML = `<svg class="flow-icon flow-icon-sm" aria-hidden="true"><use href="./icons/flow-icons.svg#${iconId}"></use></svg><span></span>`;
            button.querySelector('span').textContent = result.title;
            button.addEventListener('click', () => {
                this._focusCanvasNode(result.id);
                this._toggleCanvasNodeSearch(false);
            });
            host.appendChild(button);
        });
    }

    _focusCanvasNode(nodeId) {
        const entry = this._getNodeEntry(nodeId);
        if (!entry?.group) return;
        const node = entry.group.findOne('.displayNode')
            || entry.group.findOne('.fallbackBg')
            || entry.group.findOne('.planHitArea');
        const width = Number(entry.data?.width) || Number(node?.width?.()) || 1;
        const height = Number(entry.data?.height) || Number(node?.height?.()) || 1;
        const scale = Math.max(0.35, Math.min(1.5, this.stage.scaleX()));
        this.stage.scale({ x: scale, y: scale });
        this.stage.position({
            x: this.stage.width() / 2 - (entry.group.x() + width / 2) * scale,
            y: this.stage.height() / 2 - (entry.group.y() + height / 2) * scale
        });
        this.selectItem(nodeId, false);
        this.stage.batchDraw();
        this.syncBackground();
        this.syncGifs();
        this.syncPlanInlineEditors();
        this.graphView?.sync();
        this._syncCanvasViewDock();
        this.emit('change');
    }

    _setCanvasScale(nextScale) {
        const oldScale = this.stage.scaleX();
        const scale = Math.max(
            MIN_VIEWPORT_SCALE,
            Math.min(MAX_VIEWPORT_SCALE, Number(nextScale) || 1)
        );
        if (Math.abs(scale - oldScale) < 0.0001) return;
        const center = { x: this.stage.width() / 2, y: this.stage.height() / 2 };
        const worldCenter = {
            x: (center.x - this.stage.x()) / oldScale,
            y: (center.y - this.stage.y()) / oldScale
        };
        this.stage.scale({ x: scale, y: scale });
        this.stage.position({
            x: center.x - worldCenter.x * scale,
            y: center.y - worldCenter.y * scale
        });
        this.stage.batchDraw();
        this.emit('change');
    }

    _syncCanvasViewDock() {
        const syncToggle = (button, active, labels) => {
            if (!button) return;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
            button.title = active ? labels.on : labels.off;
            button.setAttribute('aria-label', button.title);
        };
        syncToggle(this.canvasMinimapToggle, this._minimapUserVisible, { on: '隐藏小地图', off: '显示小地图' });
        syncToggle(this.canvasConnectionsToggle, this._connectionsVisible, { on: '隐藏节点连线', off: '显示节点连线' });
        syncToggle(this.canvasGridToggle, this._gridVisible, { on: '隐藏画布点阵', off: '显示画布点阵' });
        syncToggle(this.canvasSnapToggle, this._autoSnapEnabled, { on: '关闭自动吸附', off: '开启自动吸附' });
    }

    _getEntryCanvasRect(entry) {
        const group = entry?.group;
        if (!group || group.isDestroyed?.()) return null;
        const node = group.findOne?.('.displayNode')
            || group.findOne?.('.fallbackIcon')
            || group.findOne?.('.fallbackBg')
            || group.findOne?.('.planHitArea');
        let relative = null;
        try {
            relative = node?.getClientRect?.({ relativeTo: group, skipShadow: true, skipStroke: true });
        } catch (_) { }
        let width = Math.max(1, Number(relative?.width)
            || Number(entry.data?.node?.width)
            || Number(entry.data?.width)
            || DOC_DEFAULT_SIZE);
        const height = Math.max(1, Number(relative?.height)
            || Number(entry.data?.node?.height)
            || Number(entry.data?.height)
            || DOC_DEFAULT_SIZE);
        const resultCount = entry.data?.kind === 'op' && entry.data?.nodeType === 'image'
            ? getGeneratorResultEntries(entry.data).length
            : 0;
        if (resultCount > 1 && getGeneratorResultLayout(entry.data) === 'branched') {
            width = width * resultCount + GENERATOR_BRANCH_GAP * (resultCount - 1);
        }
        const x = Number(group.x()) + (Number(relative?.x) || 0);
        const y = Number(group.y()) + (Number(relative?.y) || 0);
        if (![x, y, width, height].every(Number.isFinite)) return null;
        return { x, y, width, height };
    }

    _collectCanvasOverviewEntries() {
        const entries = [];
        this.items.forEach(entry => {
            const rect = this._getEntryCanvasRect(entry);
            if (rect) {entries.push({
                ...rect,
                kind: entry.data?.kind === 'op' ? entry.data.nodeType : this._getItemMediaType(entry.data),
                selected: this.selectedItems.has(entry.data.id)
            });}
        });
        this.plans.forEach(entry => {
            const rect = this._getEntryCanvasRect(entry);
            if (rect) entries.push({ ...rect, kind: 'plan', selected: this.selectedItems.has(entry.data.id) });
        });
        this.generationPlaceholders.forEach(entry => {
            const rect = entry?.placement;
            if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
            entries.push({ ...rect, kind: 'pending' });
        });
        return entries;
    }

    _refreshCanvasBoundary(options = {}) {
        const entries = this._collectCanvasOverviewEntries();
        let contentBounds = null;
        entries.forEach(entry => {
            if (!contentBounds) {
                contentBounds = {
                    minX: entry.x,
                    minY: entry.y,
                    maxX: entry.x + entry.width,
                    maxY: entry.y + entry.height
                };
                return;
            }
            contentBounds.minX = Math.min(contentBounds.minX, entry.x);
            contentBounds.minY = Math.min(contentBounds.minY, entry.y);
            contentBounds.maxX = Math.max(contentBounds.maxX, entry.x + entry.width);
            contentBounds.maxY = Math.max(contentBounds.maxY, entry.y + entry.height);
        });

        if (options.reset || !this._canvasBounds) {
            const center = contentBounds
                ? { x: (contentBounds.minX + contentBounds.maxX) / 2, y: (contentBounds.minY + contentBounds.maxY) / 2 }
                : this._getViewportCenter();
            const contentWidth = contentBounds ? contentBounds.maxX - contentBounds.minX + CANVAS_BOUNDARY_PADDING * 2 : 0;
            const contentHeight = contentBounds ? contentBounds.maxY - contentBounds.minY + CANVAS_BOUNDARY_PADDING * 2 : 0;
            const width = Math.max(CANVAS_BOUNDARY_MIN_WIDTH, contentWidth);
            const height = Math.max(CANVAS_BOUNDARY_MIN_HEIGHT, contentHeight);
            this._canvasBounds = { x: center.x - width / 2, y: center.y - height / 2, width, height };
        } else if (contentBounds) {
            const current = this._canvasBounds;
            const minX = Math.min(current.x, contentBounds.minX - CANVAS_BOUNDARY_PADDING);
            const minY = Math.min(current.y, contentBounds.minY - CANVAS_BOUNDARY_PADDING);
            const maxX = Math.max(current.x + current.width, contentBounds.maxX + CANVAS_BOUNDARY_PADDING);
            const maxY = Math.max(current.y + current.height, contentBounds.maxY + CANVAS_BOUNDARY_PADDING);
            this._canvasBounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        }

        this.canvasBoundary?.setAttrs(this._canvasBounds);
        this.boundaryLayer?.batchDraw();
        if (this.minimapPanel) {
            this.minimapPanel.hidden = entries.length === 0 || !this._minimapUserVisible;
        }
        this._scheduleMinimapDraw();
    }

    _scheduleMinimapDraw() {
        if (!this.minimapCanvas || this._minimapDrawPending) return;
        this._minimapDrawPending = true;
        requestAnimationFrame(() => {
            this._minimapDrawPending = false;
            this._drawCanvasMinimap();
        });
    }

    _drawCanvasMinimap() {
        const canvas = this.minimapCanvas;
        const bounds = this._canvasBounds;
        if (!canvas || !bounds || canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        const context = canvas.getContext('2d');
        if (!context) return;
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.clearRect(0, 0, width, height);

        const inset = 8;
        const mapScale = Math.max(0.0001, Math.min(
            (width - inset * 2) / bounds.width,
            (height - inset * 2) / bounds.height
        ));
        const mapWidth = bounds.width * mapScale;
        const mapHeight = bounds.height * mapScale;
        const offsetX = (width - mapWidth) / 2;
        const offsetY = (height - mapHeight) / 2;
        this._minimapTransform = { bounds: { ...bounds }, scale: mapScale, offsetX, offsetY };

        context.fillStyle = getThemeColor('canvas-node-bg-subtle', 'rgba(7, 8, 11, 0.72)');
        context.fillRect(offsetX, offsetY, mapWidth, mapHeight);
        context.strokeStyle = getThemeColor('canvas-node-border', 'rgba(145, 151, 162, 0.34)');
        context.lineWidth = 1;
        context.setLineDash([4, 3]);
        context.strokeRect(offsetX + 0.5, offsetY + 0.5, Math.max(0, mapWidth - 1), Math.max(0, mapHeight - 1));
        context.setLineDash([]);

        const colors = {
            image: getThemeColor('canvas-node-muted', '#7d838e'),
            video: getThemeColor('canvas-node-text', '#969a9f'),
            audio: getThemeColor('canvas-node-muted', '#6c727b'),
            document: getThemeColor('canvas-node-muted', '#8d929c'),
            other: getThemeColor('canvas-node-muted', '#707783'),
            plan: getThemeColor('accent', '#c0c4cb'),
            pending: getThemeColor('canvas-node-muted', '#69707b')
        };
        context.save();
        context.beginPath();
        context.rect(offsetX, offsetY, mapWidth, mapHeight);
        context.clip();
        this._collectCanvasOverviewEntries().forEach(entry => {
            const x = offsetX + (entry.x - bounds.x) * mapScale;
            const y = offsetY + (entry.y - bounds.y) * mapScale;
            const itemWidth = Math.max(2, entry.width * mapScale);
            const itemHeight = Math.max(2, entry.height * mapScale);
            const selected = entry.selected === true;
            context.globalAlpha = selected ? 1 : entry.kind === 'pending' ? 0.5 : 0.86;
            context.fillStyle = selected ? getThemeColor('accent', '#aeb3ba') : (colors[entry.kind] || colors.other);
            context.fillRect(x, y, itemWidth, itemHeight);
            if (selected) {
                context.strokeStyle = getThemeColor('accent', 'rgba(232, 233, 236, 0.72)');
                context.lineWidth = 1;
                context.strokeRect(x + 0.5, y + 0.5, Math.max(0, itemWidth - 1), Math.max(0, itemHeight - 1));
            }
        });
        context.restore();
        context.globalAlpha = 1;

        const stageScale = Math.max(0.0001, this.stage.scaleX());
        const viewportWorld = {
            x: -this.stage.x() / stageScale,
            y: -this.stage.y() / stageScale,
            width: this.stage.width() / stageScale,
            height: this.stage.height() / stageScale
        };
        const viewport = {
            x: offsetX + (viewportWorld.x - bounds.x) * mapScale,
            y: offsetY + (viewportWorld.y - bounds.y) * mapScale,
            width: Math.max(4, viewportWorld.width * mapScale),
            height: Math.max(4, viewportWorld.height * mapScale)
        };
        this._minimapViewportRect = viewport;
        context.fillStyle = 'rgba(119, 124, 133, 0.16)';
        context.strokeStyle = '#8f949d';
        context.lineWidth = 1.5;
        context.fillRect(viewport.x, viewport.y, viewport.width, viewport.height);
        context.strokeRect(viewport.x + 0.75, viewport.y + 0.75, Math.max(0, viewport.width - 1.5), Math.max(0, viewport.height - 1.5));

        if (this.minimapZoom) this.minimapZoom.textContent = `${Math.round(stageScale * 100)}%`;
    }

    _centerViewportAt(worldX, worldY) {
        if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
        const scale = this.stage.scaleX();
        this.stage.position({
            x: this.stage.width() / 2 - worldX * scale,
            y: this.stage.height() / 2 - worldY * scale
        });
        this.stage.batchDraw();
    }

    on(event, cb) {
        if (!this.listeners[event]) this.listeners[event] = [];
        this.listeners[event].push(cb);
    }

    emit(event, data) {
        if (event === 'change') this._refreshCanvasBoundary();
        if (this.listeners[event]) this.listeners[event].forEach(cb => cb(data));
    }

    _createSelectionToolbar() {
        const toolbar = document.createElement('div');
        toolbar.className = 'canvas-selection-toolbar';
        toolbar.hidden = true;
        toolbar.setAttribute('role', 'toolbar');
        toolbar.setAttribute('aria-label', '素材操作');
        toolbar.innerHTML = `
            <button type="button" data-action="crop" title="裁切图片" aria-label="裁切图片"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-crop"></use></svg></button>
            <button type="button" data-action="duplicate" title="创建副本" aria-label="创建副本"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-copy"></use></svg></button>
            <button type="button" data-action="replace" title="替换素材" aria-label="替换素材"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-replace"></use></svg></button>
            <button type="button" data-action="reference" class="canvas-selection-generate has-menu" title="使用当前素材生成" aria-label="使用当前素材生成" aria-haspopup="menu"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-sparkles"></use></svg><span>生成</span></button>
            <button type="button" data-action="more" title="更多操作" aria-label="更多操作"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-more"></use></svg></button>
            <span class="canvas-selection-toolbar-divider" aria-hidden="true"></span>
            <button type="button" data-action="library" class="canvas-selection-library" title="归档到默认素材库" aria-label="归档到默认素材库"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-library"></use></svg><span>入库</span></button>
            <span class="canvas-selection-toolbar-divider" aria-hidden="true"></span>
            <button type="button" data-action="folder" title="复制到文件夹" aria-label="复制到文件夹"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-folder-add"></use></svg></button>
            <button type="button" data-action="export" title="另存为" aria-label="另存为"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-download"></use></svg></button>
            <button type="button" data-action="preview" title="全屏预览" aria-label="全屏预览"><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-expand"></use></svg></button>
        `;
        toolbar.addEventListener('pointerdown', event => {
            event.stopPropagation();
        });
        toolbar.addEventListener('click', event => {
            const button = event.target.closest('button[data-action]');
            if (!button || button.disabled) return;
            event.preventDefault();
            event.stopPropagation();
            void this._handleSelectionToolbarAction(button.dataset.action, button);
        });
        this.container.appendChild(toolbar);
        this.selectionToolbar = toolbar;
        document.addEventListener('canvas-reference-feedback', event => {
            if (event.detail?.message) this._showCanvasStatus(event.detail.message, 2600);
        });
    }

    _getSelectionToolbarItem() {
        if (this.selectedItems.size !== 1) return null;
        const item = this.items.get([...this.selectedItems][0]);
        if (!item || !this._isInteractiveMediaProduct(item.data) || !item.group?.isVisible()) return null;
        return item;
    }

    _scheduleSelectionToolbarSync() {
        if (this._selectionToolbarRaf) return;
        this._selectionToolbarRaf = requestAnimationFrame(() => {
            this._selectionToolbarRaf = null;
            this._syncSelectionToolbar();
        });
    }

    _syncSelectionToolbar() {
        const toolbar = this.selectionToolbar;
        if (this._activeImageCrop) {
            if (toolbar) toolbar.hidden = true;
            return;
        }
        const item = this._getSelectionToolbarItem();
        const itemRect = item ? this._getEntryContentRect(item) : null;
        if (!toolbar || !item || !itemRect) {
            if (toolbar) toolbar.hidden = true;
            return;
        }

        toolbar.hidden = false;
        toolbar.style.visibility = 'hidden';
        const toolbarRect = toolbar.getBoundingClientRect();
        const position = getSelectionToolbarPosition({
            stage: {
                x: this.stage.x(),
                y: this.stage.y(),
                scale: this.stage.scaleX()
            },
            itemRect,
            viewport: {
                width: this.stage.width(),
                height: this.stage.height()
            },
            toolbar: {
                width: toolbarRect.width,
                height: toolbarRect.height
            }
        });

        if (!position.visible) {
            toolbar.hidden = true;
            toolbar.style.visibility = '';
            return;
        }
        toolbar.style.left = `${position.left}px`;
        toolbar.style.top = `${position.top}px`;
        toolbar.style.visibility = '';
        toolbar.dataset.placement = position.placement;

        const mediaType = this._getItemMediaType(item.data);
        const product = this._getMediaProduct(item.data);
        const cropButton = toolbar.querySelector('[data-action="crop"]');
        if (cropButton) {
            cropButton.disabled = mediaType !== 'image'
                || !product?.filePath
                || !item.group.findOne('.displayNode');
        }
        const referenceButton = toolbar.querySelector('[data-action="reference"]');
        if (referenceButton) {
            referenceButton.disabled = !['image', 'video', 'audio'].includes(mediaType);
            referenceButton.title = mediaType === 'image'
                ? '生成图片或视频，并将当前图片作为参考图'
                : '使用当前素材生成';
            referenceButton.setAttribute('aria-label', referenceButton.title);
        }
        const libraryButton = toolbar.querySelector('[data-action="library"]');
        if (libraryButton) {
            const isArchived = libraryButton.dataset.archivedSourcePath === product?.filePath;
            if (!libraryButton.classList.contains('is-busy')) {
                libraryButton.classList.toggle('is-archived', isArchived);
                libraryButton.querySelector('span').textContent = isArchived ? '已入库' : '入库';
            }
            libraryButton.disabled = !product?.filePath;
            libraryButton.title = !product?.filePath
                ? '当前素材没有可归档文件'
                : (isArchived ? '素材已归档到默认素材库' : '归档到默认素材库');
            libraryButton.setAttribute('aria-label', libraryButton.title);
        }
    }

    _getSelectionActionPayload(primaryId = null) {
        const entries = [...this.selectedItems]
            .map(id => this.items.get(id))
            .filter(Boolean)
            .sort((left, right) => (left.group.x() - right.group.x()) || (left.group.y() - right.group.y()));
        const primary = this.items.get(primaryId) || entries[0] || null;
        const entryTargets = entries.map(entry => {
            const filePath = this._copyableFilePath(entry.data);
            return filePath ? {
                itemId: entry.data.id,
                filePath,
                generatorResult: entry.data.kind === 'op'
                    && ['image', 'video'].includes(entry.data.nodeType)
            } : null;
        }).filter(Boolean);
        return {
            itemId: primary?.data?.id || null,
            itemIds: entries.map(entry => entry.data.id),
            filePath: primary ? this._copyableFilePath(primary.data) : '',
            filePaths: entryTargets.map(entry => entry.filePath),
            fileTargets: entryTargets,
            loadError: Boolean(primary?.loadError),
            mediaType: primary ? this._getItemMediaType(primary.data) : null
        };
    }

    _copyableFilePath(data) {
        if (data?.filePath) return data.filePath;
        if (data?.kind !== 'op' || !['image', 'video'].includes(data.nodeType)) return '';
        return getGeneratorResultEntries(data)[0]?.filePath || '';
    }

    async _handleSelectionToolbarAction(action, button) {
        const item = this._getSelectionToolbarItem();
        if (!item) return;
        const payload = this._getSelectionActionPayload(item.data.id);
        try {
            if (action === 'crop') {
                this._startImageCrop(item);
            } else if (action === 'duplicate') {
                this.duplicateItems(payload.itemIds);
            } else if (action === 'replace') {
                this._requestMediaReplacement(item.data);
            } else if (action === 'reference') {
                this._showGenerationTypeMenuForMedia(item.data.id, button);
            } else if (action === 'more') {
                const rect = button.getBoundingClientRect();
                this.contextMenu.show({
                    evt: {
                        preventDefault() {},
                        clientX: rect.left,
                        clientY: rect.bottom + 8
                    }
                }, payload);
            } else if (action === 'library') {
                await this._archiveSelectionToAssetLibrary(item, button);
            } else if (action === 'folder') {
                document.dispatchEvent(new CustomEvent('context-copy-to-folder', { detail: payload }));
            } else if (action === 'export') {
                const result = await window.flowCanvas?.file?.saveCopy?.(payload.filePath);
                if (result?.success) this._showCanvasStatus('素材已另存为');
                else if (!result?.canceled) this._showCanvasStatus(`另存失败：${result?.error || '未知错误'}`, 0, 'error');
            } else if (action === 'preview') {
                this._openMediaPreview(item);
            }
        } catch (error) {
            console.error('[Canvas] selection toolbar action failed:', action, error);
            this._showCanvasStatus(`操作失败：${error?.message || error}`, 0, 'error');
        }
    }

    async _archiveSelectionToAssetLibrary(item, button) {
        const filePath = this._copyableFilePath(item?.data);
        if (!filePath) {
            this._showCanvasStatus('当前素材没有可归档文件', 2800);
            return false;
        }
        if (!window.flowCanvas?.asset?.archiveFile) {
            this._showCanvasStatus('入库功能需要在 Corvas 桌面版中使用', 3200);
            return false;
        }

        button.disabled = true;
        button.classList.add('is-busy');
        button.setAttribute('aria-busy', 'true');
        this._showCanvasStatus('正在归档到素材库...');
        try {
            const result = await window.flowCanvas.asset.archiveFile(filePath);
            if (!result?.success || !result.filePath) {
                throw new Error(result?.error || '素材库没有返回归档文件');
            }

            button.classList.remove('is-busy');
            button.classList.add('is-archived');
            button.dataset.archivedSourcePath = filePath;
            button.querySelector('span').textContent = '已入库';
            button.title = result.archived === false ? '素材已在默认素材库中' : '已归档到默认素材库';
            button.setAttribute('aria-label', button.title);
            this._showCanvasStatus(
                result.archived === false
                    ? `素材已在 ${result.targetName || '素材库'}`
                    : `已入库 · ${result.targetName || '默认目录'}`,
                3000
            );
            document.dispatchEvent(new CustomEvent('asset-library-archived', {
                detail: {
                    filePath: result.filePath,
                    sourcePath: filePath,
                    targetDir: result.targetDir,
                    archived: result.archived !== false,
                    metadata: result.metadata || null
                }
            }));
            return true;
        } catch (error) {
            button.classList.remove('is-busy', 'is-archived');
            delete button.dataset.archivedSourcePath;
            button.querySelector('span').textContent = '入库';
            this._showCanvasStatus(`入库失败：${error?.message || error}`, 0, 'error');
            console.error('[Canvas] asset library archive failed:', error);
            return false;
        } finally {
            button.removeAttribute('aria-busy');
            button.disabled = false;
        }
    }

    _startImageCrop(item) {
        const product = this._getMediaProduct(item?.data);
        if (!product?.filePath || product.mediaType !== 'image') return false;
        if (!window.flowCanvas?.image?.crop) {
            this._showCanvasStatus('裁切功能需要在 Corvas 桌面版中使用', 3200);
            return false;
        }
        const displayNode = item.group?.findOne('.displayNode');
        if (!displayNode || item.loadError) {
            this._showCanvasStatus('图片尚未加载完成，暂时不能裁切', 3200);
            return false;
        }

        this._closeImageCrop({ silent: true });
        this._closeGenerationTypeMenu();
        this.contextMenu?.hide?.();

        const root = document.createElement('div');
        root.className = 'image-crop-overlay';
        root.innerHTML = `
            <div class="image-crop-frame" aria-label="图片裁切区域">
                <div class="image-crop-mask" data-crop-mask="top"></div>
                <div class="image-crop-mask" data-crop-mask="right"></div>
                <div class="image-crop-mask" data-crop-mask="bottom"></div>
                <div class="image-crop-mask" data-crop-mask="left"></div>
                <div class="image-crop-selection" data-crop-drag>
                    <i class="image-crop-grid-line vertical first" aria-hidden="true"></i>
                    <i class="image-crop-grid-line vertical second" aria-hidden="true"></i>
                    <i class="image-crop-grid-line horizontal first" aria-hidden="true"></i>
                    <i class="image-crop-grid-line horizontal second" aria-hidden="true"></i>
                    <button type="button" data-crop-handle="nw" aria-label="调整左上角"></button>
                    <button type="button" data-crop-handle="n" aria-label="调整上边"></button>
                    <button type="button" data-crop-handle="ne" aria-label="调整右上角"></button>
                    <button type="button" data-crop-handle="e" aria-label="调整右边"></button>
                    <button type="button" data-crop-handle="se" aria-label="调整右下角"></button>
                    <button type="button" data-crop-handle="s" aria-label="调整下边"></button>
                    <button type="button" data-crop-handle="sw" aria-label="调整左下角"></button>
                    <button type="button" data-crop-handle="w" aria-label="调整左边"></button>
                </div>
            </div>
            <div class="image-crop-actions">
                <span class="image-crop-size" aria-live="polite"></span>
                <button type="button" class="image-crop-ratio-trigger" title="设置裁切画幅比" aria-haspopup="dialog" aria-expanded="false">
                    <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-fit"></use></svg>
                    <span data-crop-ratio-label>自由</span>
                </button>
                <div class="image-crop-ratio-popover" role="dialog" aria-label="设置裁切画幅比" hidden>
                    <strong>画幅比</strong>
                    <div class="image-crop-ratio-presets" role="group" aria-label="常用画幅比">
                        <button type="button" class="selected" data-crop-ratio="">自由</button>
                        <button type="button" data-crop-ratio="1:1">1:1</button>
                        <button type="button" data-crop-ratio="4:3">4:3</button>
                        <button type="button" data-crop-ratio="3:4">3:4</button>
                        <button type="button" data-crop-ratio="16:9">16:9</button>
                        <button type="button" data-crop-ratio="9:16">9:16</button>
                        <button type="button" data-crop-ratio="3:2">3:2</button>
                        <button type="button" data-crop-ratio="2:3">2:3</button>
                    </div>
                    <div class="image-crop-ratio-custom">
                        <input type="text" inputmode="decimal" autocomplete="off" aria-label="自定义画幅比" placeholder="例如 2.39:1">
                        <button type="button" data-crop-ratio-apply title="应用自定义画幅比" aria-label="应用自定义画幅比">
                            <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-check"></use></svg>
                        </button>
                    </div>
                    <small class="image-crop-ratio-message" aria-live="polite"></small>
                </div>
                <button type="button" class="image-crop-cancel" title="取消裁切">取消</button>
                <button type="button" class="image-crop-confirm">完成裁切</button>
            </div>
        `;
        root.addEventListener('pointerdown', event => {
            event.stopPropagation();
            if (event.target.closest?.('button, input')) return;
            event.preventDefault();
            this._beginImageCropPointer(event);
        });
        root.addEventListener('contextmenu', event => event.preventDefault());
        root.addEventListener('wheel', event => event.preventDefault(), { passive: false });
        root.querySelector('.image-crop-cancel')?.addEventListener('click', event => {
            event.stopPropagation();
            this._closeImageCrop();
        });
        root.querySelector('.image-crop-confirm')?.addEventListener('click', event => {
            event.stopPropagation();
            void this._confirmImageCrop();
        });

        this.container.appendChild(root);
        const imageSource = displayNode.image?.();
        const sourceWidth = Math.max(1, Number(imageSource?.naturalWidth || imageSource?.width || displayNode.width()) || 1);
        const sourceHeight = Math.max(1, Number(imageSource?.naturalHeight || imageSource?.height || displayNode.height()) || 1);
        this._activeImageCrop = {
            itemId: item.data.id,
            sourcePath: product.filePath,
            crop: { x: 0, y: 0, width: 1, height: 1 },
            root,
            frame: root.querySelector('.image-crop-frame'),
            selection: root.querySelector('.image-crop-selection'),
            actions: root.querySelector('.image-crop-actions'),
            sizeLabel: root.querySelector('.image-crop-size'),
            ratioTrigger: root.querySelector('.image-crop-ratio-trigger'),
            ratioLabel: root.querySelector('[data-crop-ratio-label]'),
            ratioPopover: root.querySelector('.image-crop-ratio-popover'),
            ratioInput: root.querySelector('.image-crop-ratio-custom input'),
            ratioMessage: root.querySelector('.image-crop-ratio-message'),
            aspectRatio: null,
            aspectRatioLabel: '自由',
            sourceWidth,
            sourceHeight,
            sourceAspect: sourceWidth / sourceHeight,
            wasStageDraggable: this.stage.draggable(),
            wasItemDraggable: item.group.draggable(),
            gifDisplay: item.gifDomElement?.style?.display || '',
            busy: false
        };
        const activeCrop = this._activeImageCrop;
        const closeRatioPopover = () => {
            activeCrop.ratioPopover.hidden = true;
            activeCrop.ratioTrigger.setAttribute('aria-expanded', 'false');
        };
        const applyRatio = (value, label = '') => {
            const ratio = value === '' ? null : parseCropAspectRatio(value);
            if (value !== '' && !ratio) {
                activeCrop.ratioMessage.textContent = '请输入 16:9、3/2 或 1.78';
                activeCrop.ratioInput.setAttribute('aria-invalid', 'true');
                return false;
            }
            activeCrop.aspectRatio = ratio;
            activeCrop.aspectRatioLabel = ratio ? (label || String(value).trim()) : '自由';
            if (ratio) {
                activeCrop.crop = fitCropRectToAspect(activeCrop.crop, ratio, activeCrop.sourceAspect);
            }
            activeCrop.ratioLabel.textContent = activeCrop.aspectRatioLabel;
            activeCrop.ratioMessage.textContent = '';
            activeCrop.ratioInput.removeAttribute('aria-invalid');
            activeCrop.root.classList.toggle('is-ratio-locked', Boolean(ratio));
            activeCrop.ratioPopover.querySelectorAll('[data-crop-ratio]').forEach(button => {
                button.classList.toggle('selected', button.dataset.cropRatio === (ratio ? activeCrop.aspectRatioLabel : ''));
            });
            this._renderImageCropOverlay();
            closeRatioPopover();
            return true;
        };
        activeCrop.ratioTrigger.addEventListener('click', event => {
            event.stopPropagation();
            const opening = activeCrop.ratioPopover.hidden;
            activeCrop.ratioPopover.hidden = !opening;
            activeCrop.ratioTrigger.setAttribute('aria-expanded', String(opening));
            if (opening) {
                activeCrop.ratioMessage.textContent = '';
                activeCrop.ratioInput.removeAttribute('aria-invalid');
                requestAnimationFrame(() => activeCrop.ratioInput.focus({ preventScroll: true }));
            }
        });
        activeCrop.ratioPopover.querySelectorAll('[data-crop-ratio]').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                applyRatio(button.dataset.cropRatio, button.dataset.cropRatio);
            });
        });
        const applyCustomRatio = () => applyRatio(activeCrop.ratioInput.value, activeCrop.ratioInput.value.trim());
        activeCrop.ratioPopover.querySelector('[data-crop-ratio-apply]')?.addEventListener('click', event => {
            event.stopPropagation();
            applyCustomRatio();
        });
        activeCrop.ratioInput.addEventListener('input', () => {
            activeCrop.ratioMessage.textContent = '';
            activeCrop.ratioInput.removeAttribute('aria-invalid');
        });
        activeCrop.ratioInput.addEventListener('keydown', event => {
            event.stopPropagation();
            if (event.key === 'Enter') {
                event.preventDefault();
                applyCustomRatio();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                closeRatioPopover();
                activeCrop.ratioTrigger.focus({ preventScroll: true });
            }
        });
        this.stage.draggable(false);
        item.group.draggable(false);
        if (item.gifDomElement) item.gifDomElement.style.display = 'none';
        this.imageTransformer?.nodes([]);
        if (this.selectionToolbar) this.selectionToolbar.hidden = true;
        document.body.classList.add('image-crop-active');
        this._positionImageCropOverlay();
        this.layer.batchDraw();
        this._showCanvasStatus('拖动边角裁切；Enter 完成，Esc 取消', 3200);
        return true;
    }

    _beginImageCropPointer(event) {
        const active = this._activeImageCrop;
        if (!active || active.busy || event.button !== 0) return;
        if (active.ratioPopover && !active.ratioPopover.hidden) {
            active.ratioPopover.hidden = true;
            active.ratioTrigger?.setAttribute('aria-expanded', 'false');
        }
        const handle = event.target.closest?.('[data-crop-handle]')?.dataset?.cropHandle || '';
        const isMove = Boolean(event.target.closest?.('[data-crop-drag]')) && !handle;
        if (!handle && !isMove) return;

        this._imageCropPointerCleanup?.();
        const frameRect = active.frame.getBoundingClientRect();
        if (frameRect.width < 2 || frameRect.height < 2) return;
        const startCrop = { ...active.crop };
        const startX = event.clientX;
        const startY = event.clientY;
        const minWidth = Math.min(1, Math.max(0.01, 24 / frameRect.width));
        const minHeight = Math.min(1, Math.max(0.01, 24 / frameRect.height));
        active.root.classList.add('is-adjusting');

        const move = moveEvent => {
            const dx = (moveEvent.clientX - startX) / frameRect.width;
            const dy = (moveEvent.clientY - startY) / frameRect.height;
            active.crop = handle
                ? resizeCropRect(startCrop, handle, dx, dy, {
                    minWidth,
                    minHeight,
                    aspectRatio: active.aspectRatio,
                    sourceAspect: active.sourceAspect
                })
                : moveCropRect(startCrop, dx, dy);
            this._renderImageCropOverlay();
        };
        const stop = () => {
            active.root.classList.remove('is-adjusting');
            document.removeEventListener('pointermove', move, true);
            document.removeEventListener('pointerup', stop, true);
            document.removeEventListener('pointercancel', stop, true);
            window.removeEventListener('blur', stop);
            this._imageCropPointerCleanup = null;
        };
        this._imageCropPointerCleanup = stop;
        document.addEventListener('pointermove', move, true);
        document.addEventListener('pointerup', stop, true);
        document.addEventListener('pointercancel', stop, true);
        window.addEventListener('blur', stop);
    }

    _positionImageCropOverlay() {
        const active = this._activeImageCrop;
        if (!active) return;
        const item = this.items.get(active.itemId);
        const itemRect = item ? this._getEntryContentRect(item) : null;
        if (!item || !itemRect) {
            this._closeImageCrop({ silent: true });
            return;
        }
        const scale = this.stage.scaleX();
        active.screenRect = {
            left: this.stage.x() + itemRect.x * scale,
            top: this.stage.y() + itemRect.y * scale,
            width: Math.max(1, itemRect.width * scale),
            height: Math.max(1, itemRect.height * scale)
        };
        Object.assign(active.frame.style, {
            left: `${active.screenRect.left}px`,
            top: `${active.screenRect.top}px`,
            width: `${active.screenRect.width}px`,
            height: `${active.screenRect.height}px`
        });
        this._renderImageCropOverlay();
    }

    _renderImageCropOverlay() {
        const active = this._activeImageCrop;
        if (!active?.screenRect) return;
        active.crop = normalizeCropRect(active.crop);
        const crop = active.crop;
        const percent = value => `${value * 100}%`;
        const setBox = (name, box) => {
            const node = active.frame.querySelector(`[data-crop-mask="${name}"]`);
            if (!node) return;
            Object.assign(node.style, {
                left: percent(box.x),
                top: percent(box.y),
                width: percent(box.width),
                height: percent(box.height)
            });
        };
        setBox('top', { x: 0, y: 0, width: 1, height: crop.y });
        setBox('right', { x: crop.x + crop.width, y: crop.y, width: 1 - crop.x - crop.width, height: crop.height });
        setBox('bottom', { x: 0, y: crop.y + crop.height, width: 1, height: 1 - crop.y - crop.height });
        setBox('left', { x: 0, y: crop.y, width: crop.x, height: crop.height });
        Object.assign(active.selection.style, {
            left: percent(crop.x),
            top: percent(crop.y),
            width: percent(crop.width),
            height: percent(crop.height)
        });

        if (active.sizeLabel) {
            const pixelWidth = Math.max(1, Math.round(active.sourceWidth * crop.width));
            const pixelHeight = Math.max(1, Math.round(active.sourceHeight * crop.height));
            active.sizeLabel.textContent = `${pixelWidth} × ${pixelHeight}`;
        }
        const actionsRect = active.actions.getBoundingClientRect();
        const cropRight = active.screenRect.left + (crop.x + crop.width) * active.screenRect.width;
        const cropTop = active.screenRect.top + crop.y * active.screenRect.height;
        const cropBottom = active.screenRect.top + (crop.y + crop.height) * active.screenRect.height;
        const actionsWidth = actionsRect.width || 240;
        const actionsHeight = actionsRect.height || 44;
        const maxLeft = Math.max(8, this.container.clientWidth - actionsWidth - 8);
        let top = cropBottom + 12;
        if (top + actionsHeight > this.container.clientHeight - 8) top = cropTop - actionsHeight - 12;
        Object.assign(active.actions.style, {
            left: `${Math.max(8, Math.min(maxLeft, cropRight - actionsWidth))}px`,
            top: `${Math.max(8, Math.min(this.container.clientHeight - actionsHeight - 8, top))}px`
        });
    }

    _closeImageCrop(options = {}) {
        const active = this._activeImageCrop;
        if (!active) return;
        this._imageCropPointerCleanup?.();
        this._imageCropPointerCleanup = null;
        active.root?.remove();
        const item = this.items.get(active.itemId);
        if (item?.group) {
            item.group.draggable(active.wasItemDraggable);
            if (item.gifDomElement) item.gifDomElement.style.display = active.gifDisplay;
        }
        this.stage.draggable(active.wasStageDraggable);
        this._activeImageCrop = null;
        document.body.classList.remove('image-crop-active');
        this._syncImageTransformer();
        this._scheduleSelectionToolbarSync();
        this.layer.batchDraw();
        if (!options.silent) this._showCanvasStatus('已取消裁切');
    }

    async _confirmImageCrop() {
        const active = this._activeImageCrop;
        if (!active || active.busy) return;
        const sourceEntry = this.items.get(active.itemId);
        const displayNode = sourceEntry?.group?.findOne('.displayNode');
        if (!sourceEntry || !displayNode) {
            this._closeImageCrop({ silent: true });
            return;
        }

        active.busy = true;
        active.root.classList.add('is-busy');
        active.root.querySelectorAll('button').forEach(button => { button.disabled = true; });
        try {
            const crop = normalizeCropRect(active.crop);
            const result = await window.flowCanvas.image.crop({
                filePath: active.sourcePath,
                crop
            });
            if (!result?.success || !result.filePath) {
                throw new Error(result?.error || '图片裁切失败');
            }

            const sourceData = sourceEntry.data;
            const at = this._findResultSlot(sourceData);
            const childData = {
                id: `crop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                kind: 'media',
                mediaType: 'image',
                filePath: result.filePath,
                x: at.x,
                y: at.y,
                width: Math.max(1, displayNode.width() * crop.width),
                height: Math.max(1, displayNode.height() * crop.height),
                addedAt: Date.now(),
                fromNodeId: sourceData.id,
                sourceOperation: 'crop'
            };
            await this._createCard(childData);
            this._scheduleCullCheck();
            this.emit('capturedFile', childData);
            this._connectResultHistory(sourceData, { image: result.filePath }, childData.id);
            this._closeImageCrop({ silent: true });
            this.clearSelection();
            this.selectItem(childData.id, true);
            this.graphView?.sync();
            this._showCanvasStatus(`裁切完成并已连接原图 · ${result.width} × ${result.height}`, 3600);
        } catch (error) {
            console.error('[Canvas] image crop failed:', error);
            if (this._activeImageCrop === active) {
                active.busy = false;
                active.root.classList.remove('is-busy');
                active.root.querySelectorAll('button').forEach(button => { button.disabled = false; });
            }
            this._showCanvasStatus(`裁切失败：${error?.message || error}`, 0, 'error');
        }
    }

    _showGenerationTypeMenuForMedia(itemId, anchor) {
        const source = this.items.get(itemId)?.data;
        if (!this._isInteractiveMediaProduct(source)) return;
        const mediaType = this._getItemMediaType(source);
        const choices = mediaType === 'image'
            ? [
                { nodeType: 'image', label: '生成图片', description: '把当前图片作为参考图' },
                { nodeType: 'video', label: '生成视频', description: '把当前图片作为首帧参考' }
            ]
            : mediaType === 'video'
                ? [{ nodeType: 'video', label: '生成视频', description: '把当前视频作为动态参考' }]
                : mediaType === 'audio'
                    ? [{ nodeType: 'video', label: '生成视频', description: '把当前音频作为声音参考' }]
                    : [];
        if (!choices.length) return;

        this._closeGenerationTypeMenu();
        const menu = document.createElement('section');
        menu.className = 'generation-type-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', '选择生成类型');
        const heading = document.createElement('div');
        heading.className = 'generation-type-menu-heading';
        heading.textContent = mediaType === 'image' ? '当前图片将作为参考图' : '当前素材将作为生成参考';
        menu.appendChild(heading);
        choices.forEach(choice => {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('role', 'menuitem');
            const iconId = choice.nodeType === 'video' ? 'icon-video' : 'icon-image';
            button.innerHTML = `
                <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#${iconId}"></use></svg>
                <span><strong></strong><small></small></span>
            `;
            button.querySelector('strong').textContent = choice.label;
            button.querySelector('small').textContent = choice.description;
            button.addEventListener('click', () => {
                this._closeGenerationTypeMenu();
                if (choice.nodeType === 'image') this.openMediaGenerationComposer(itemId);
                else this._createGeneratorFromMedia(itemId, choice.nodeType);
            });
            menu.appendChild(button);
        });
        document.body.appendChild(menu);

        const anchorRect = anchor?.getBoundingClientRect?.() || { left: 12, right: 12, top: 12, bottom: 12 };
        const rect = menu.getBoundingClientRect();
        let left = anchorRect.left + (anchorRect.width - rect.width) / 2;
        let top = anchorRect.bottom + 8;
        left = Math.max(10, Math.min(window.innerWidth - rect.width - 10, left));
        if (top + rect.height > window.innerHeight - 10) top = anchorRect.top - rect.height - 8;
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.max(10, Math.round(top))}px`;

        const closeOutside = event => {
            if (!menu.contains(event.target)) this._closeGenerationTypeMenu();
        };
        const closeOnKey = event => {
            if (event.key === 'Escape') this._closeGenerationTypeMenu();
        };
        this._generationTypeMenu = { menu, closeOutside, closeOnKey };
        setTimeout(() => document.addEventListener('pointerdown', closeOutside, true), 0);
        document.addEventListener('keydown', closeOnKey, true);
        requestAnimationFrame(() => menu.querySelector('button')?.focus({ preventScroll: true }));
    }

    _getMediaGenerationReferenceConnections(itemId) {
        const target = this.items.get(itemId)?.data;
        if (!target) return [];
        const seen = new Set([itemId]);
        return (this.graphView?.connections || [])
            .filter(connection => connection?.to?.nodeId === itemId
                && connection.to.port === 'source')
            .filter(connection => {
                const sourceId = connection.from?.nodeId;
                if (!sourceId || seen.has(sourceId)) return false;
                if (this._connectionOutputDataType(connection) !== 'image') return false;
                seen.add(sourceId);
                return true;
            })
            .map(connection => ({
                nodeId: connection.from.nodeId,
                port: connection.from.port || 'out'
            }));
    }

    _getHistoricalGenerationReferenceConnections(itemId, nodeType, record) {
        const acceptedTypes = nodeType === 'image'
            ? new Set(['image'])
            : new Set(['image', 'video', 'file']);
        const seen = new Set([itemId]);
        const resolved = [];
        const addItem = item => {
            if (!item?.data?.id || seen.has(item.data.id)) return false;
            const mediaType = this._getItemMediaType(item.data);
            const dataType = mediaType === 'audio' ? 'file' : mediaType;
            if (!acceptedTypes.has(dataType)) return false;
            seen.add(item.data.id);
            resolved.push({
                nodeId: item.data.id,
                port: this._mediaOutputPortName(item.data)
            });
            return true;
        };

        const references = Array.isArray(record?.references) ? record.references : [];
        const bindings = Array.isArray(record?.referenceBindings) ? record.referenceBindings : [];
        // Older video records saved only image upload paths, but their bindings
        // already contain the original image, video and audio source identities.
        const positions = [...new Set([...references.map((_, index) => index + 1),
            ...bindings.map(binding => binding.position).filter(position => Number.isInteger(position) && position > 0)])]
            .sort((a, b) => a - b);
        const historyReferences = positions.flatMap(position => {
            const reference = references[position - 1];
            const binding = bindings.find(entry => entry.position === position);
            if (!binding) return [reference];
            const sourceIds = binding.sourceNodeIds?.length ? binding.sourceNodeIds : [binding.sourceNodeId || reference?.itemId];
            return sourceIds.map(itemId => ({ itemId, filePath: binding.filePath, stable: Boolean(itemId) }));
        });

        historyReferences.forEach(reference => {
            let item = reference?.itemId ? this.items.get(reference.itemId) : null;
            if (!item && reference?.filePath && !reference.stable) {
                item = [...this.items.values()].find(candidate =>
                    this._copyableFilePath(candidate?.data) === reference.filePath
                );
            }
            addItem(item);
        });
        if (resolved.length || record?.referenceBindings?.length) return resolved;

        (this.graphView?.connections || [])
            .filter(connection => connection?.to?.nodeId === itemId
                && connection.to.port === 'source'
                && acceptedTypes.has(this._connectionOutputDataType(connection)))
            .forEach(connection => addItem(this.items.get(connection.from?.nodeId)));
        return resolved;
    }

    _closeGenerationTypeMenu() {
        const active = this._generationTypeMenu;
        if (!active) return;
        document.removeEventListener('pointerdown', active.closeOutside, true);
        document.removeEventListener('keydown', active.closeOnKey, true);
        active.menu?.remove();
        this._generationTypeMenu = null;
    }

    _createGeneratorFromMedia(itemId, nodeType) {
        const sourceEntry = this.items.get(itemId);
        const source = sourceEntry?.data;
        if (!sourceEntry || !source) return null;
        const size = getGeneratorPlaceholderSize(nodeType, {}, source);
        const sourceX = Number.isFinite(Number(source.x)) ? Number(source.x) : sourceEntry.group.x();
        const sourceY = Number.isFinite(Number(source.y)) ? Number(source.y) : sourceEntry.group.y();
        const left = sourceX + Number(source.width || IMAGE_DEFAULT_WIDTH) + 64;
        const top = sourceY + Math.max(0, (Number(source.height || size.height) - size.height) / 2);
        const created = this.addOpNode(nodeType, {
            x: left + size.width / 2,
            y: top + size.height / 2
        });
        if (!created) return null;

        const connection = this.graphView?.connect(
            { nodeId: itemId, port: this._mediaOutputPortName(source) },
            { nodeId: created.id, port: 'source' }
        );
        if (!connection) return created;
        this._syncGenerationReferenceBadge(itemId);
        this._showCanvasStatus(nodeType === 'image'
            ? '已将当前图片设为参考图'
            : '已将当前图片设为视频参考图');
        requestAnimationFrame(() => this.openGenerationComposer(created.id));
        return created;
    }

    openMediaGenerationComposer(itemId) {
        const sourceEntry = this.items.get(itemId);
        const source = sourceEntry?.data;
        const product = this._getMediaProduct(source);
        const record = getGenerationRecord(source);
        const nodeType = record?.nodeType || (product?.mediaType === 'image' ? 'image' : null);
        if (!sourceEntry || (!product?.filePath && !product?.url) || !['image', 'video'].includes(nodeType)) return null;
        if (this._generationComposer?.mediaSourceId === itemId) {
            this._positionGenerationComposer();
            return this._generationComposer.nodeId;
        }

        const defaults = this._createDefaultOpConfig(nodeType);
        const historicalConfig = getGenerationReuseConfig(source, defaults);
        const config = mergeImageNodePromptConfig(historicalConfig, source);
        const excludedReferenceIds = new Set(source.generationPromptDraft?.excludedReferenceSourceIds || []);
        const useSourceAsReference = !record && !excludedReferenceIds.has(itemId);
        const referenceConnections = (record
            ? this._getHistoricalGenerationReferenceConnections(itemId, nodeType, record)
            : this._getMediaGenerationReferenceConnections(itemId))
            .filter(connection => !excludedReferenceIds.has(connection.nodeId));
        const size = getGeneratorPlaceholderSize(nodeType, config, source);
        const draftId = `media-composer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const draft = {
            id: draftId,
            kind: 'op',
            nodeType,
            title: nodeType === 'video' ? '视频生成' : '图片生成',
            config,
            model: config.model || '',
            x: sourceEntry.group.x(),
            y: sourceEntry.group.y(),
            width: size.width,
            height: size.height,
            runStatus: STATUS.IDLE,
            runError: '',
            generatorUiVersion: 1,
            resultEntries: [],
            resultFilePaths: [],
            resultUrls: [],
            resultItems: [],
            resultStackPosition: 0,
            composerDraft: true,
            composerSourceItemId: itemId,
            composerUseSourceAsReference: useSourceAsReference,
            composerExcludedSourceIds: [...excludedReferenceIds],
            composerReferenceConnections: referenceConnections,
            composerReferenceItemIds: referenceConnections.map(connection => connection.nodeId)
        };
        const draftGroup = new Konva.Group({
            x: draft.x,
            y: draft.y,
            visible: false,
            listening: false
        });
        this.items.set(draftId, { group: draftGroup, data: draft, loaded: true, loading: false });
        this.openGenerationComposer(draftId, {
            anchorNodeId: itemId,
            mediaSourceId: itemId,
            focusPrompt: false
        });
        this._syncGenerationReferenceBadge(itemId);
        return draftId;
    }

    _cacheMediaGenerationPromptDraft(data) {
        if (!data?.composerDraft || !data.composerSourceItemId) return false;
        const source = this.items.get(data.composerSourceItemId)?.data;
        if (!source || source.kind === 'op') return false;
        source.generationPromptDraft = {
            ...createImageNodePromptDraft(data.config),
            excludedReferenceSourceIds: [...(data.composerExcludedSourceIds || [])]
        };
        return true;
    }

    _materializeMediaComposerDraft(nodeId) {
        const entry = this.items.get(nodeId);
        const data = entry?.data;
        if (!entry || !data?.composerDraft) return data || null;
        const citationOccurrences = this._generationComposerCitationState(data).occurrences.map(entry => ({ ...entry }));
        const sourceId = data.composerSourceItemId;
        const useSourceAsReference = data.composerUseSourceAsReference !== false;
        const excludedSourceIds = data.composerExcludedSourceIds || [];
        const referenceConnections = Array.isArray(data.composerReferenceConnections)
            ? data.composerReferenceConnections
                .filter(connection => connection?.nodeId && connection.nodeId !== sourceId)
                .map(connection => ({
                    nodeId: connection.nodeId,
                    port: connection.port || 'out'
                }))
            : (Array.isArray(data.composerReferenceItemIds)
                ? data.composerReferenceItemIds
                    .filter(id => id && id !== sourceId)
                    .map(nodeId => ({ nodeId, port: 'out' }))
                : []);
        const sourceEntry = this.items.get(sourceId);
        const source = sourceEntry?.data;
        if (!sourceEntry || !source) return null;

        const size = getGeneratorPlaceholderSize(data.nodeType, data.config, source);
        const sourceX = sourceEntry.group.x();
        const sourceY = sourceEntry.group.y();
        data.x = sourceX + Number(source.width || IMAGE_DEFAULT_WIDTH) + 64;
        data.y = sourceY + Math.max(0, (Number(source.height || size.height) - size.height) / 2);
        data.width = size.width;
        data.height = size.height;
        delete data.composerDraft;
        delete data.composerSourceItemId;
        delete data.composerUseSourceAsReference;
        delete data.composerExcludedSourceIds;
        delete data.composerReferenceConnections;
        delete data.composerReferenceItemIds;

        entry.group.destroy();
        this.items.delete(nodeId);
        this.storeData.items.push(data);
        this._createOpNode(data);
        const connections = [];
        const connection = this.graphView?.connect(
            { nodeId: sourceId, port: this._mediaOutputPortName(source) },
            { nodeId, port: 'source' },
            useSourceAsReference ? undefined : { kind: 'history', silent: true }
        );
        if (connection) connections.push(connection);
        const materializedReferenceConnections = referenceConnections.map(reference => this.graphView?.connect(
            { nodeId: reference.nodeId, port: reference.port },
            { nodeId, port: 'source' }
        ));
        if (!connection || materializedReferenceConnections.some(referenceConnection => !referenceConnection)) {
            connections.concat(materializedReferenceConnections.filter(Boolean)).forEach(next => this.graphView?.disconnect(next.id));
            const materializedEntry = this.items.get(nodeId);
            this.graphView?.clearPorts(nodeId);
            materializedEntry?.group?.destroy();
            this.items.delete(nodeId);
            const storedIndex = this.storeData.items.findIndex(item => item?.id === nodeId);
            if (storedIndex >= 0) this.storeData.items.splice(storedIndex, 1);
            data.composerDraft = true;
            data.composerSourceItemId = sourceId;
            data.composerUseSourceAsReference = useSourceAsReference;
            data.composerExcludedSourceIds = excludedSourceIds;
            const draftGroup = new Konva.Group({
                x: sourceX,
                y: sourceY,
                visible: false,
                listening: false
            });
            this.items.set(nodeId, { group: draftGroup, data, loaded: true, loading: false });
            data.composerReferenceConnections = referenceConnections;
            data.composerReferenceItemIds = referenceConnections.map(reference => reference.nodeId);
            data.config.referenceCitationOccurrences = citationOccurrences;
            this._showCanvasStatus('参考图连接失败，请重新选择图片', 0, 'error');
            return null;
        }
        if (this._generationComposer?.nodeId === nodeId) {
            this._generationComposer.materialized = true;
        }
        data.config.referenceCitationOccurrences = citationOccurrences;
        this._renderGenerationComposerReferences(nodeId);
        this._positionGenerationComposer();
        this.emit('change');
        return data;
    }

    _openMediaPreview(item) {
        const product = this._getMediaProduct(item?.data);
        const filePath = product?.filePath;
        if (!filePath && !product?.url) return;
        const mediaType = product.mediaType;
        if (!['image', 'video', 'audio'].includes(mediaType)) {
            if (filePath) void window.flowCanvas?.shell?.openFile?.(filePath);
            return;
        }

        this._closeMediaPreview?.();
        const preview = document.createElement('div');
        preview.className = 'canvas-media-preview';
        preview.setAttribute('role', 'dialog');
        preview.setAttribute('aria-modal', 'true');
        preview.setAttribute('aria-label', '素材预览');
        const source = filePath
            ? `local-res://${encodeURIComponent(filePath)}`
            : product.url;
        const media = mediaType === 'image'
            ? document.createElement('img')
            : mediaType === 'video'
                ? document.createElement('video')
                : document.createElement('audio');
        media.src = source;
        media.draggable = false;
        if (mediaType !== 'image') media.controls = true;
        if (mediaType === 'video') media.autoplay = true;

        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'canvas-media-preview-close';
        closeButton.title = '关闭预览';
        closeButton.setAttribute('aria-label', '关闭预览');
        closeButton.innerHTML = '<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-close"></use></svg>';
        preview.append(media, closeButton);
        document.body.appendChild(preview);
        void window.flowCanvas?.win?.setMediaPreviewFullscreen?.(true);

        const close = () => {
            if (!preview.isConnected) return;
            if (media instanceof HTMLMediaElement) media.pause();
            preview.remove();
            document.removeEventListener('keydown', onKeyDown, true);
            if (this._closeMediaPreview === close) this._closeMediaPreview = null;
            void window.flowCanvas?.win?.setMediaPreviewFullscreen?.(false);
        };
        const onKeyDown = event => {
            if (event.key === 'Escape') close();
        };
        closeButton.addEventListener('click', close);
        preview.addEventListener('pointerdown', event => {
            if (event.target === preview) close();
        });
        this._closeMediaPreview = close;
        document.addEventListener('keydown', onKeyDown, true);
        requestAnimationFrame(() => preview.classList.add('show'));
    }

    beginMediaReferencePick(type, entries = [], maxItems = 1, allSelections = {}, options = {}) {
        const normalizedType = type === 'mixed'
            ? 'mixed'
            : (['image', 'video', 'audio'].includes(type) ? type : 'image');
        if (this._activePlanReferencePick) this._cancelPlanReferencePick('', { refresh: false });
        this.endMediaReferencePick({ silent: true });
        ['image', 'video', 'audio'].forEach(mediaType => {
            this._mediaReferenceSelections[mediaType] = (Array.isArray(allSelections?.[mediaType]) ? allSelections[mediaType] : [])
                .map(entry => this._normalizeMediaReferenceEntry(entry))
                .filter(entry => entry && entry.mediaType === mediaType);
        });
        if (normalizedType === 'mixed') {
            const limits = Object.fromEntries(['image', 'video', 'audio'].map(mediaType => [
                mediaType,
                Math.max(0, Number(maxItems?.[mediaType]) || 0)
            ]));
            this._activeMediaReferencePick = { type: 'mixed', limits, owner: options.owner || null,
                excludedIds: options.excludedIds || [] };
            this._renderMediaReferencePickHighlights();
            this._showCanvasStatus('依次点击画布中的图片、视频或音频素材；再次点击可取消选择', 4200);
            this.emit('mediaReferencePickStateChanged', { active: true, type: 'mixed', owner: options.owner || null });
            return true;
        }
        const normalizedEntries = (Array.isArray(entries) ? entries : [])
            .map(entry => this._normalizeMediaReferenceEntry(entry))
            .filter(entry => entry && entry.mediaType === normalizedType)
            .slice(0, Math.max(1, Number(maxItems) || 1));
        this._mediaReferenceSelections[normalizedType] = normalizedEntries;
        this._activeMediaReferencePick = {
            type: normalizedType,
            entries: normalizedEntries,
            maxItems: Math.max(1, Number(maxItems) || 1)
        };
        this._renderMediaReferencePickHighlights();
        const typeLabel = { image: '图片', video: '视频', audio: '音频' }[normalizedType];
        this._showCanvasStatus(`按顺序点击画布${typeLabel}，选择立即生效；点击右侧继续操作`, 4200);
        this.emit('mediaReferencePickStateChanged', { active: true, type: normalizedType });
        return true;
    }

    beginNodeReferencePick(nodeId) {
        const target = this.items.get(nodeId)?.data;
        if (!target || target.kind !== 'op' || !['image', 'video'].includes(target.nodeType)) return false;

        const profile = target.nodeType === 'video'
            ? this._normalizeVideoConfigForProfile(target.config || {})
            : null;

        const selections = { image: [], video: [], audio: [] };
        (this.graphView?.connections || []).forEach(connection => {
            if (!this._isGeneratorInputConnection(target, connection)) return;
            const source = this.items.get(connection.from.nodeId)?.data;
            const entry = this._normalizeMediaReferenceEntry({
                id: source?.id,
                filePath: this._copyableFilePath(source)
            });
            if (entry && selections[entry.mediaType]) selections[entry.mediaType].push(entry);
        });

        const limits = target.nodeType === 'image'
            ? { image: 9, video: 0, audio: 0 }
            : this._getVideoReferenceLimitsForConfig(target.config || {}, profile);
        this.beginMediaReferencePick('mixed', [], limits, selections);
        this._activeNodeReferenceTargetId = nodeId;
        this._showCanvasStatus('点击画布素材连接到当前节点；再次点击可断开，Esc 完成', 4600);
        return true;
    }

    beginAgentMaterialPick(attachments = [], sourceNodeId = '') {
        this._closeGenerationComposer({ commit: true });
        const selections = { image: [], video: [], audio: [] };
        for (const attachment of attachments) {
            const id = attachment.sourceNodeId || attachment.itemId || attachment.id;
            const entry = this._normalizeMediaReferenceEntry({ id });
            if (entry && selections[entry.mediaType] && !selections[entry.mediaType].some(item => item.id === entry.id)) {
                selections[entry.mediaType].push(entry);
            }
        }
        return this.beginMediaReferencePick('mixed', [], { image: 32, video: 32, audio: 32 }, selections,
            { owner: 'agent', excludedIds: sourceNodeId ? [sourceNodeId] : [] });
    }

    connectAgentReferences(nodeId, attachments = []) {
        const target = this.items.get(nodeId)?.data;
        if (!target || target.kind !== 'op' || !['image', 'video'].includes(target.nodeType)) return false;
        for (const attachment of attachments) {
            const sourceId = attachment.sourceNodeId || attachment.itemId;
            const source = this.items.get(sourceId)?.data;
            if (!source || sourceId === nodeId) throw new Error('添加的素材节点已删除或不能引用自身，请重新选择素材。');
            const type = this._getItemMediaType(source);
            if (target.nodeType === 'image' && type !== 'image') continue;
            if (!['image', 'video', 'audio'].includes(type)) continue;
            const existing = this.graphView?.connections.some(connection => connection.kind !== 'history'
                && connection.from.nodeId === sourceId && this._isGeneratorInputConnection(target, connection));
            if (!existing && !this.graphView?.connect({ nodeId: sourceId, port: this._mediaOutputPortName(source) },
                { nodeId, port: 'source' })) throw new Error('参考素材连接失败，请检查是否形成循环连接。');
        }
        return true;
    }

    endMediaReferencePick(options = {}) {
        const pick = this._activeMediaReferencePick;
        if (!pick && !options.clearHighlights) return false;
        const clearNodeReferenceHighlights = Boolean(this._activeNodeReferenceTargetId);
        const type = pick?.type || null;
        if (pick && pick.type !== 'mixed') {
            this._mediaReferenceSelections[pick.type] = pick.entries.map(entry => ({ ...entry }));
        }
        this._activeMediaReferencePick = null;
        this._activeNodeReferenceTargetId = null;
        if (options.clearHighlights || clearNodeReferenceHighlights) {
            this._mediaReferenceSelections = { image: [], video: [], audio: [] };
        }
        this._renderMediaReferencePickHighlights();
        document.body.style.cursor = 'default';
        if (pick) this.emit('mediaReferencePickStateChanged', { active: false, type, owner: pick.owner || null });
        if (pick && !options.silent) this._showCanvasStatus('参考素材选择已完成');
        return true;
    }

    _normalizeMediaReferenceEntry(entry) {
        const id = String(entry?.id || entry?.itemId || '').trim();
        const item = id ? this.items.get(id) : null;
        const filePath = String(entry?.filePath || this._copyableFilePath(item?.data) || '').trim();
        if (!id || !item || !filePath) return null;
        return {
            id,
            itemId: id,
            filePath,
            mediaType: this._getFileType(filePath),
            annotation: normalizeReferenceAnnotation(item.data.referenceAnnotation),
            width: Number(item.data.width) || null,
            height: Number(item.data.height) || null
        };
    }

    _findMediaReferenceItemFromNode(node) {
        let current = node;
        while (current && current !== this.stage) {
            const id = String(current.attrs?.id || '').trim();
            if (id && this.items.has(id)) return this.items.get(id);
            current = current.getParent?.();
        }
        return null;
    }

    _pickMediaReferenceFromControl(item, event) {
        if (event?.evt?.button != null && event.evt.button !== 0) return false;
        if (!this._activeMediaReferencePick || !item?.data) return false;
        event.cancelBubble = true;
        event.evt?.preventDefault?.();
        event.evt?.stopPropagation?.();
        item.group?.stopDrag?.();
        this._lastMediaReferencePointerPick = { id: item.data.id, at: Date.now() };
        this._toggleMediaReferencePick(item);
        return true;
    }

    _toggleMediaReferencePick(item) {
        const pick = this._activeMediaReferencePick;
        if (!pick || !item?.data) return;
        if (pick.excludedIds?.includes(item.data.id)) {
            this._showCanvasStatus('不能将当前生成节点作为自己的参考素材');
            return;
        }
        const entry = this._normalizeMediaReferenceEntry({
            id: item.data.id,
            filePath: this._copyableFilePath(item.data)
        });
        const targetType = pick.type === 'mixed' ? entry?.mediaType : pick.type;
        const typeLabel = { image: '图片', video: '视频', audio: '音频' }[targetType] || '媒体';
        if (!entry || !['image', 'video', 'audio'].includes(targetType) || (pick.type !== 'mixed' && entry.mediaType !== pick.type)) {
            this._showCanvasStatus(pick.type === 'mixed' ? '这里只能选择图片、视频或音频素材' : `这里只能选择${typeLabel}素材`);
            return;
        }
        const entries = pick.type === 'mixed'
            ? this._mediaReferenceSelections[targetType]
            : pick.entries;
        const maxItems = pick.type === 'mixed' ? pick.limits[targetType] : pick.maxItems;
        if (maxItems <= 0) {
            this._showCanvasStatus(`当前模型不支持${typeLabel}参考素材`);
            return;
        }
        const existingIndex = entries.findIndex(candidate => candidate.id === entry.id);
        if (existingIndex >= 0) {
            entries.splice(existingIndex, 1);
        } else if (entries.length >= maxItems) {
            this._showCanvasStatus(`${typeLabel}最多选择 ${maxItems} 个`);
            return;
        } else {
            entries.push(entry);
        }
        if (this._activeNodeReferenceTargetId) {
            this._syncNodeReferenceConnection(
                this._activeNodeReferenceTargetId,
                entry,
                existingIndex < 0
            );
        }
        this._mediaReferenceSelections[targetType] = entries.map(candidate => ({ ...candidate }));
        this._renderMediaReferencePickHighlights();
        this.emit('mediaReferenceSelectionChanged', {
            type: targetType,
            entries: entries.map(candidate => ({ ...candidate })),
            owner: pick.owner || null,
            changedEntry: { ...entry },
            selected: existingIndex < 0
        });
        if (pick.type !== 'mixed' && existingIndex < 0 && entries.length >= maxItems) {
            this.endMediaReferencePick({ silent: true });
        }
    }

    _syncNodeReferenceConnection(nodeId, entry, selected) {
        const target = this.items.get(nodeId)?.data;
        if (!target || !entry?.id) return;
        if (target.nodeType === 'image' && entry.mediaType !== 'image') return;
        const source = this.items.get(entry.id)?.data;
        const outputPort = this._mediaOutputPortName(source);

        const existing = (this.graphView?.connections || []).find(connection =>
            connection.from.nodeId === entry.id
            && connection.from.port === outputPort
            && connection.to.nodeId === nodeId
            && this._isGeneratorInputConnection(target, connection)
        );
        if (selected && !existing) {
            this.graphView?.connect(
                { nodeId: entry.id, port: outputPort },
                { nodeId, port: 'source' }
            );
        } else if (!selected && existing) {
            this.graphView?.disconnect(existing.id);
        }
    }

    _renderMediaReferencePickHighlights() {
        Array.from(this._mediaReferenceHighlightIds).forEach(id => this._setItemReferenceHighlight(id, false));
        this._mediaReferenceHighlightIds.clear();
        Object.entries(this._mediaReferenceSelections).forEach(([type, entries]) => {
            entries.forEach((entry, index) => {
                this._mediaReferenceHighlightIds.add(entry.id);
                this._setItemReferenceHighlight(entry.id, true, {
                    mode: 'media',
                    referenceIndex: index,
                    labelText: `${{ image: '图片', video: '视频', audio: '音频' }[type]} ${index + 1}`
                });
            });
        });
    }

    getViewport() {
        return { x: this.stage.x(), y: this.stage.y(), scale: this.stage.scaleX() };
    }

    _getGenerationReferenceSize(references = []) {
        const firstReference = Array.isArray(references) ? references[0] : null;
        if (!firstReference) return null;
        const referenceId = String(firstReference?.itemId || firstReference?.id || '').trim();
        const referencePath = String(
            typeof firstReference === 'string' ? firstReference : firstReference?.filePath || ''
        ).trim();
        let item = referenceId ? this.items.get(referenceId) : null;
        if (!item && referencePath) {
            const pathKey = referencePath.replaceAll('/', '\\').toLowerCase();
            this.items.forEach(candidate => {
                if (item) return;
                const candidatePath = String(candidate?.data?.filePath || '').replaceAll('/', '\\').toLowerCase();
                if (candidatePath === pathKey) item = candidate;
            });
        }
        if (!item) return null;

        const displayNode = item.group?.findOne?.('.displayNode');
        const width = Number(item.data?.width) || Number(displayNode?.width?.()) || 0;
        const height = Number(item.data?.height) || Number(displayNode?.height?.()) || 0;
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
        return { width, height };
    }

    _addGenerationCancelControl(group, { x = 0, y = 0, onCancel } = {}) {
        const control = new Konva.Group({
            x,
            y,
            name: 'generationCancelControl',
            listening: true
        });
        const background = new Konva.Rect({
            width: 50,
            height: 22,
            fill: getThemeColor('canvas-control-bg', 'rgba(20, 21, 23, 0.82)'),
            stroke: getThemeColor('canvas-control-border', 'rgba(255, 255, 255, 0.18)'),
            strokeWidth: 1,
            cornerRadius: 5,
            shadowColor: getThemeColor('canvas-control-shadow', 'rgba(0, 0, 0, 0.36)'),
            shadowBlur: 8,
            shadowOffsetY: 2,
            shadowOpacity: 0.45
        });
        control.add(background, new Konva.Rect({
            x: 8,
            y: 8,
            width: 6,
            height: 6,
            fill: '#d9a0a0',
            cornerRadius: 1,
            listening: false
        }), new Konva.Text({
            x: 19,
            y: 5,
            width: 25,
            text: '中断',
            fontSize: 10,
            fontStyle: 'bold',
            fill: getThemeColor('canvas-control-text', '#d5d6d8'),
            listening: false
        }));
        control.on('mouseenter', () => {
            background.fill('rgba(71, 33, 36, 0.94)');
            background.stroke('rgba(226, 130, 136, 0.55)');
            document.body.style.cursor = 'pointer';
            group.getLayer()?.batchDraw();
        });
        control.on('mouseleave', () => {
            background.fill(getThemeColor('canvas-control-bg', 'rgba(20, 21, 23, 0.82)'));
            background.stroke(getThemeColor('canvas-control-border', 'rgba(255, 255, 255, 0.18)'));
            document.body.style.cursor = 'default';
            group.getLayer()?.batchDraw();
        });
        control.on('mousedown touchstart click tap', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            if (!['click', 'tap'].includes(event.type) || control.getAttr('cancelRequested')) return;
            control.setAttr('cancelRequested', true);
            onCancel?.();
        });
        group.add(control);
        control.moveToTop();
        return control;
    }

    _addGenerationElapsedLabel(group, width, height, startedAt, getTask = () => null) {
        const value = () => generationTransferLabel(getTask()) || formatGenerationElapsed(startedAt);
        const label = new Konva.Text({
            name: 'generationElapsed', width, height,
            text: value(),
            align: 'center', verticalAlign: 'middle',
            fontFamily: 'Segoe UI, sans-serif', fontSize: Math.min(24, Math.max(10, height * 0.16)),
            fontStyle: 'bold', fill: getThemeColor('canvas-node-text', '#c6c8ce'), listening: false,
            shadowColor: getThemeColor('canvas-control-shadow', '#18191b'), shadowBlur: 4, shadowOpacity: 0.65
        });
        const detail = new Konva.Text({
            name: 'generationDownloadProgress', x: 8, y: height / 2 + 22, width: Math.max(1, width - 16), height: 18,
            text: '', align: 'center', fontSize: 11, listening: false,
            fill: getThemeColor('canvas-node-muted', '#aeb1b7'), ellipsis: true, wrap: 'none'
        });
        group.add(label, detail);
        const update = () => {
            const text = value();
            if (label.text() !== text) label.text(text);
            const progress = formatGenerationDownloadProgress(getTask());
            if (detail.text() !== progress) detail.text(progress);
        };
        update();
        return update;
    }

    addGenerationPlaceholder(options = {}) {
        const referenceSize = this._getGenerationReferenceSize(options.sourceReferences);
        const { width, height } = resolveGenerationDisplaySize({
            kind: options.kind,
            referenceSize,
            ratio: options.ratio,
            size: options.size,
            longEdge: VIDEO_PLACEHOLDER_LONG_EDGE
        });
        const stagePos = this.stage.position();
        const scale = this.stage.scaleX();
        const container = this.stage.container();
        const centerX = (container.offsetWidth / 2 - stagePos.x) / scale;
        const centerY = (container.offsetHeight / 2 - stagePos.y) / scale;
        const x = centerX - width / 2;
        const y = centerY - height / 2;
        const kind = options.kind === 'image' ? 'image' : 'video';
        const id = `${kind}-placeholder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const group = new Konva.Group({
            x,
            y,
            listening: true,
            draggable: true,
            name: `${kind}GenerationPlaceholder`
        });
        const placement = { id, x, y, width, height };

        group.on('mouseenter', () => {
            document.body.style.cursor = 'grab';
        });
        group.on('mouseleave', () => {
            if (!group.isDragging()) document.body.style.cursor = 'default';
        });
        group.on('dragstart', (event) => {
            event.cancelBubble = true;
            if (event.evt && event.evt.button !== 0) {
                group.stopDrag();
                return;
            }
            this.stage.draggable(false);
            document.body.style.cursor = 'grabbing';
        });
        group.on('dragmove', (event) => {
            event.cancelBubble = true;
            placement.x = group.x();
            placement.y = group.y();
            this.graphView?.scheduleSync(placement.id);
        });
        group.on('dragend', (event) => {
            event.cancelBubble = true;
            placement.x = group.x();
            placement.y = group.y();
            this.graphView?.sync();
            this.stage.draggable(true);
            document.body.style.cursor = 'grab';
        });

        group.add(new Konva.Rect({
            width,
            height,
            fill: '#25272c',
            stroke: 'rgba(255, 255, 255, 0.12)',
            strokeWidth: 1,
            cornerRadius: 7
        }));

        const sweepWidth = Math.max(72, Math.round(width * 0.34));
        const sweep = new Konva.Rect({
            x: -sweepWidth,
            y: 1,
            width: sweepWidth,
            height: Math.max(1, height - 2),
            cornerRadius: 6,
            fillLinearGradientStartPoint: { x: 0, y: 0 },
            fillLinearGradientEndPoint: { x: sweepWidth, y: 0 },
            fillLinearGradientColorStops: [
                0, 'rgba(255, 255, 255, 0)',
                0.5, 'rgba(255, 255, 255, 0.14)',
                1, 'rgba(255, 255, 255, 0)'
            ]
        });
        const sweepClip = new Konva.Group({
            clipX: 1,
            clipY: 1,
            clipWidth: Math.max(1, width - 2),
            clipHeight: Math.max(1, height - 2)
        });
        sweepClip.add(sweep);
        group.add(sweepClip);
        const updateElapsed = kind === 'video'
            ? this._addGenerationElapsedLabel(group, width, height, options.startedAt || Date.now(),
                () => this.generationTasksById?.get(options.clientTaskId))
            : null;
        this._addGenerationCancelControl(group, {
            x: Math.max(8, width - 58),
            y: 8,
            onCancel: () => {
                this.removeGenerationPlaceholder(id);
                options.onCancel?.(placement);
            }
        });
        this.transientLayer.add(group);

        const animation = new Konva.Animation((frame) => {
            const progress = ((frame?.time || 0) % 1500) / 1500;
            sweep.x(-sweepWidth + ((width + sweepWidth) * progress));
            updateElapsed?.();
        }, this.transientLayer);
        this.generationPlaceholders.set(id, { group, animation, placement });
        animation.start();
        this.transientLayer.batchDraw();
        this._refreshCanvasBoundary();
        return placement;
    }

    addVideoGenerationPlaceholder(options = {}) {
        return this.addGenerationPlaceholder({ ...options, kind: 'video' });
    }

    addImageGenerationPlaceholder(options = {}) {
        return this.addGenerationPlaceholder({ ...options, kind: 'image' });
    }

    _applyGenerationPlacement(itemId, position) {
        if (!itemId || !position) return false;
        const item = this.items.get(itemId);
        if (!item) {
            this.pendingGenerationPlacements.set(itemId, {
                x: position.x,
                y: position.y,
                width: position.width,
                height: position.height
            });
            return false;
        }

        item.group.position({ x: position.x, y: position.y });
        item.data.x = position.x;
        item.data.y = position.y;
        this._applyGeneratedDisplaySize(item, position.width, position.height);
        this.pendingGenerationPlacements.delete(itemId);
        this.layer.batchDraw();
        setTimeout(() => this.emit('change'), 0);
        return true;
    }

    _applyGeneratedDisplaySize(item, width, height) {
        const targetWidth = Number(width) || 0;
        const targetHeight = Number(height) || 0;
        if (!item?.data || targetWidth <= 0 || targetHeight <= 0) return false;

        item.data.width = targetWidth;
        item.data.height = targetHeight;
        const displayNode = item.group?.findOne?.('.displayNode');
        if (displayNode) displayNode.size({ width: targetWidth, height: targetHeight });

        const fallback = item.group?.findOne?.('.fallbackIcon');
        if (fallback && !displayNode) {
            fallback.destroy();
            item.group.add(this._createFallbackGroup(
                this._getItemMediaType(item.data),
                targetWidth,
                targetHeight,
                item.data.filePath
            ));
        }
        if (item.gifDomElement) {
            item.gifDomElement.style.width = `${targetWidth}px`;
            item.gifDomElement.style.height = `${targetHeight}px`;
        }
        const controls = item.group?.findOne?.('.videoControls');
        const coverControls = item.group?.findOne?.('.videoCoverControls');
        if (controls) this._layoutVideoControlGroup(controls, targetWidth, targetHeight);
        if (coverControls) this._layoutVideoControlGroup(coverControls, targetWidth, targetHeight);
        item.audioPlayer?.layout(targetWidth, targetHeight);
        this._syncExternalNodeTitle(item.group, item.data, this._getItemMediaType(item.data));
        this.graphView?.scheduleSync(item.data.id);
        if (this.imageTransformer?.nodes?.()[0] === displayNode) this.imageTransformer.forceUpdate();
        return true;
    }

    removeGenerationPlaceholder(id, itemId = null) {
        const placeholder = this.generationPlaceholders.get(id);
        if (!placeholder) return false;
        const position = {
            x: placeholder.group?.x() ?? placeholder.placement?.x,
            y: placeholder.group?.y() ?? placeholder.placement?.y,
            width: placeholder.placement?.width,
            height: placeholder.placement?.height
        };
        if (itemId && Number.isFinite(position.x) && Number.isFinite(position.y)) {
            this._applyGenerationPlacement(itemId, position);
        }
        placeholder.animation?.stop();
        placeholder.group?.destroy();
        this.generationPlaceholders.delete(id);
        document.body.style.cursor = 'default';
        this.stage.draggable(true);
        this.transientLayer.batchDraw();
        this._refreshCanvasBoundary();
        return true;
    }

    removeVideoGenerationPlaceholder(id, itemId = null) {
        return this.removeGenerationPlaceholder(id, itemId);
    }

    removeImageGenerationPlaceholder(id, itemId = null) {
        return this.removeGenerationPlaceholder(id, itemId);
    }

    clearGenerationPlaceholders() {
        this.generationPlaceholders.forEach(({ group, animation }) => {
            animation?.stop();
            group?.destroy();
        });
        this.generationPlaceholders.clear();
        this.pendingGenerationPlacements.clear();
        this.stage.draggable(true);
        document.body.style.cursor = 'default';
        this.transientLayer.batchDraw();
    }

    clearVideoGenerationPlaceholders() {
        this.clearGenerationPlaceholders();
    }

    _getRelativePointerPos() {
        const pos = this.stage.getPointerPosition();
        return {
            x: (pos.x - this.stage.x()) / this.stage.scaleX(),
            y: (pos.y - this.stage.y()) / this.stage.scaleY(),
        };
    }

    bindEvents() {
        this.nativeDragProxy?.addEventListener('dragstart', (event) => {
            event.preventDefault();
        });
        this.nativeDragProxy?.addEventListener('dragend', () => {
            this._setNativeDragProxyActive(this.isAltPressed);
            document.body.style.cursor = 'default';
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight') {
                const wasAltPressed = this.isAltPressed;
                this.isAltPressed = true;
                this._setNativeDragProxyActive(true);
                if (!wasAltPressed && this._hoveredPlanId) {
                    this._refreshConnectionInteractionState();
                    this._showCanvasStatus('临时总览：松开 Alt 恢复行级连接');
                }
                e.preventDefault();
            }
        }, true);

        document.addEventListener('keyup', (e) => {
            if (e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight') {
                const wasAltPressed = this.isAltPressed;
                this.isAltPressed = false;
                this._setNativeDragProxyActive(false);
                if (wasAltPressed && this._hoveredPlanId) {
                    this._refreshConnectionInteractionState();
                }
                e.preventDefault();
            }
        }, true);

        window.addEventListener('blur', () => {
            const wasAltPressed = this.isAltPressed;
            this.isAltPressed = false;
            this._setNativeDragProxyActive(false);
            this._setHoveredMediaItem(null);
            if (wasAltPressed && this._hoveredPlanId) {
                this._refreshConnectionInteractionState();
            }
        });

        this.stage.container().addEventListener('pointerleave', () => {
            this._setHoveredMediaItem(null);
        });

        document.addEventListener('pointerdown', (event) => {
            if (event.button !== 1) return;
            const planEditor = event.target?.closest?.('.plan-inline-editor');
            if (!planEditor) return;
            if (document.activeElement?.blur) document.activeElement.blur();
            this._inlineMiddlePointerHandled = true;
            setTimeout(() => {
                this._inlineMiddlePointerHandled = false;
            }, 0);
            this._startCanvasPanFromClientPoint(event, {
                passthroughElement: planEditor,
                pointerCaptureElement: planEditor,
                pointerId: event.pointerId
            });
        }, true);

        // Zoom
        this.stage.on('wheel', (e) => {
            this._zoomCanvasAtClientPoint(e.evt);
            // syncGifs 已由 stage change 事件的 rAF 批处理统一调用，不再手动重复调用
        });

        // Marquee Selection & Panning Logic
        let x1, y1, x2, y2;
        let selectionDirection = 'left-to-right';
        let isSelecting = false;

        const setCanvasDragEnabled = (enabled) => {
            this.stage.draggable(enabled);
            this._forEachNode(item => {
                item.group.draggable(enabled);
                item.group.find?.('.planRowHandle').forEach(handle => handle.draggable(enabled));
            });
        };

        const detachSelectionEndListeners = () => {
            document.removeEventListener('mouseup', finishSelection, true);
            document.removeEventListener('pointerup', finishSelection, true);
            document.removeEventListener('pointercancel', finishSelection, true);
            window.removeEventListener('blur', finishSelection);
        };

        const finishSelection = (event = null) => {
            if (!isSelecting) return;

            isSelecting = false;
            this.stage.draggable(true);
            detachSelectionEndListeners();
            this.selectionRect.visible(false);

            const box = this.selectionRect.getClientRect();
            const ctrlKey = Boolean(event?.ctrlKey || event?.metaKey);
            const shiftKey = Boolean(event?.shiftKey);
            if (box.width === 0 && box.height === 0) {
                if (!ctrlKey && !shiftKey) {
                    this.clearSelection();
                }
                return;
            }

            if (!ctrlKey && !shiftKey) {
                this.clearSelection();
            }

            const selBox = this.selectionRect.getClientRect();
            const shapes = this.stage.find('.nodeGroup');
            shapes.forEach(shape => {
                const shapeBox = shape.getClientRect();
                const fullyContained = shapeBox.x >= selBox.x
                    && shapeBox.y >= selBox.y
                    && shapeBox.x + shapeBox.width <= selBox.x + selBox.width
                    && shapeBox.y + shapeBox.height <= selBox.y + selBox.height;
                const intersects = shapeBox.x <= selBox.x + selBox.width
                    && shapeBox.x + shapeBox.width >= selBox.x
                    && shapeBox.y <= selBox.y + selBox.height
                    && shapeBox.y + shapeBox.height >= selBox.y;
                const isSelected = selectionDirection === 'right-to-left'
                    ? intersects
                    : fullyContained;
                if (isSelected) {
                    this.selectItem(shape.attrs.id, true);
                }
            });
        };

        const attachSelectionEndListeners = () => {
            detachSelectionEndListeners();
            document.addEventListener('mouseup', finishSelection, true);
            document.addEventListener('pointerup', finishSelection, true);
            document.addEventListener('pointercancel', finishSelection, true);
            window.addEventListener('blur', finishSelection);
        };

        this.stage.on('mousedown', (e) => {
            if (e.evt.button === 2) {
                let current = e.target;
                while (current && current !== this.stage && current.name?.() !== 'nodeGroup') {
                    current = current.getParent?.();
                }
                if (current?.name?.() === 'nodeGroup') {
                    e.evt.preventDefault();
                    return;
                }
            }
            if (e.evt.button === 1 || e.evt.button === 2) {
                this._startCanvasPanFromClientPoint(e.evt);
                return;
            }
            const transformerTarget = e.target === this.imageTransformer
                || e.target?.findAncestor?.(node => node === this.imageTransformer);
            if (transformerTarget) {
                e.cancelBubble = true;
                return;
            }
            if (this._activePlanReferencePick && e.evt.button === 0 && (e.target === this.stage || e.target === this.selectionRect)) {
                e.evt.preventDefault();
                e.cancelBubble = true;
                this._cancelPlanReferencePick('已取消连接参考图');
                return;
            }
            if (this._activeMediaReferencePick && e.evt.button === 0) {
                const item = this._findMediaReferenceItemFromNode(e.target);
                if (item) {
                    e.evt.preventDefault();
                    e.cancelBubble = true;
                    item.group?.stopDrag?.();
                    this._lastMediaReferencePointerPick = { id: item.data.id, at: Date.now() };
                    this._toggleMediaReferencePick(item);
                    return;
                }
                if (e.target === this.stage || e.target === this.selectionRect) {
                    e.evt.preventDefault();
                    e.cancelBubble = true;
                    return;
                }
            }
            if (e.target !== this.stage && e.target !== this.selectionRect) {
                const group = e.target.findAncestor('Group');
                if (this._activePlanReferencePick && e.evt.button === 0 && (!group || !this.items.has(group.attrs.id))) {
                    e.evt.preventDefault();
                    e.cancelBubble = true;
                    this._cancelPlanReferencePick('已取消连接参考图');
                    return;
                }
                if (this._activePlanReferencePick && e.evt.button === 0 && group && this.items.has(group.attrs.id)) {
                    e.evt.preventDefault();
                    return;
                }
                if (group) {
                    if (this._isAltDragModifier(e.evt) && e.evt.button === 0) {
                        e.evt.preventDefault();
                        e.cancelBubble = true;

                        if (!this.selectedItems.has(group.attrs.id)) {
                            this.clearSelection();
                            this.selectItem(group.attrs.id, true);
                        }

                        const filePaths = this._getSelectedFilePathsForExternalDrag(group);
                        if (filePaths.length > 0) {
                            setCanvasDragEnabled(false);
                            group.stopDrag();
                            document.body.style.cursor = 'copy';

                            if (window.flowCanvas?.platform === 'darwin' && window.flowCanvas?.drag?.startExportCopy) {
                                this._showCanvasStatus(filePaths.length > 1
                                    ? `拖到 Finder：复制 ${filePaths.length} 个素材副本`
                                    : '拖到 Finder：复制素材副本', 3200);
                                window.flowCanvas.drag.startExportCopy(filePaths);
                                setCanvasDragEnabled(true);
                                document.body.style.cursor = 'default';
                                return;
                            }
                            this._showCanvasStatus(filePaths.length > 1
                                ? `拖到系统文件夹松手：复制 ${filePaths.length} 个素材副本`
                                : '拖到系统文件夹松手：复制素材副本', 4200);

                            this._copyFilesToExplorerAfterPointerRelease(filePaths);

                            let restored = false;
                            const restoreDrag = () => {
                                if (restored) return;
                                restored = true;
                                setCanvasDragEnabled(true);
                                document.body.style.cursor = 'default';
                                document.removeEventListener('mouseup', restoreDrag, true);
                                document.removeEventListener('pointerup', restoreDrag, true);
                                document.removeEventListener('pointercancel', restoreDrag, true);
                                window.removeEventListener('blur', restoreDrag);
                            };
                            document.addEventListener('mouseup', restoreDrag, true);
                            document.addEventListener('pointerup', restoreDrag, true);
                            document.addEventListener('pointercancel', restoreDrag, true);
                            window.addEventListener('blur', restoreDrag);
                            setTimeout(restoreDrag, 8200);
                        }
                        return;
                    }

                    if (!(e.evt.ctrlKey || e.evt.metaKey) && !e.evt.shiftKey && !this.selectedItems.has(group.attrs.id)) {
                        this.clearSelection();
                        this.selectItem(group.attrs.id, true);
                    }
                }
                return;
            }
            e.evt.preventDefault();

            // disable dragging for stage to allow marquee select
            this.stage.draggable(false);

            isSelecting = true;
            attachSelectionEndListeners();
            const pos = this._getRelativePointerPos();
            x1 = pos.x;
            y1 = pos.y;
            x2 = pos.x;
            y2 = pos.y;
            selectionDirection = 'left-to-right';

            this.selectionRect.visible(true);
            this.selectionRect.position({ x: x1, y: y1 });
            this.selectionRect.width(0);
            this.selectionRect.height(0);
            this.selectionRect.moveToTop();
        });

        // 空白处右键：插入节点。卡片/规划表自己的 contextmenu 已 cancelBubble，
        // 冒泡到 stage 的只剩空白区域。
        this.stage.on('contextmenu', (e) => {
            e.evt.preventDefault();
            const suppressed = this._suppressStageMenu;
            this._suppressStageMenu = false;
            if (suppressed) return;
            if (this.graphView?.pending) return;
            this._showInsertNodeMenu(e.evt);
        });

        this.stage.on('mousemove', (e) => {
            if (this._activeCanvasPanStop) return;
            const hoveredItem = this._findMediaReferenceItemFromNode(e.target);
            this._setHoveredMediaItem(
                this._isInteractiveMediaProduct(hoveredItem?.data) ? hoveredItem.data.id : null
            );
            if (this.graphView?.pending) {
                this.graphView._syncPending();
                return;
            }
            if (this._activePlanReferencePick && !this._planReferencePickTargetId) {
                this._updatePlanReferencePickPreview(null, e.evt);
            }

            if (!isSelecting) return;
            e.evt.preventDefault();
            const pos = this._getRelativePointerPos();
            x2 = pos.x;
            y2 = pos.y;
            selectionDirection = x2 < x1 ? 'right-to-left' : 'left-to-right';

            this.selectionRect.setAttrs({
                x: Math.min(x1, x2),
                y: Math.min(y1, y2),
                width: Math.abs(x2 - x1),
                height: Math.abs(y2 - y1)
            });
        });

        this.stage.on('mouseup', (e) => {
            // 连线结束由 graphView 的 document 级 mouseup 统一处理（单一驱动路径）。
            // 这里只需在拖拽连线时拦住平移/框选的收尾逻辑。
            if (this.graphView?.pending) {
                return;
            }
            if (this._activeCanvasPanStop) {
                this._activeCanvasPanStop(e.evt);
                return;
            }

            finishSelection(e.evt);
        });

        this.stage.on('dragend', (e) => {
            if (e.target.name() === 'nodeGroup') {
                const group = e.target;
                const entry = this._getNodeEntry(group.attrs.id);
                if (!entry) return;
                const data = entry.data;
                data.x = group.x();
                data.y = group.y();

                const displayNode = group.findOne('.displayNode');
                if (displayNode) {
                    data.width = displayNode.width();
                    data.height = displayNode.height();
                }

                if (entry.kind === 'plan') {
                    this.planService?.updatePlanNode(data.id, {
                        x: group.x(),
                        y: group.y(),
                        width: data.node?.width || data.width,
                        height: data.node?.height || data.height
                    });
                    this.emit('plansChanged');
                }
            }
            this._flushDragConnectionRefresh();
            this._refreshVisiblePlanConnections();
            this.graphView?.sync();
            this.emit('change');
        });

        this.stage.on('dragmove', (e) => {
            this._scheduleMinimapDraw();
            if (e.target.name() === 'nodeGroup') {
                const group = e.target;
                if (!this.selectedItems.has(group.attrs.id)) return;

                const movingEntry = this._getNodeEntry(group.attrs.id);
                if (this._autoSnapEnabled && movingEntry?.kind !== 'plan' && this.selectedItems.size === 1 && (!e.evt || !e.evt.shiftKey)) {
                    this._applyMagneticSnapping(group);
                }

                const deltaX = group.x() - group.getAttr('lastX');
                const deltaY = group.y() - group.getAttr('lastY');
                group.setAttr('lastX', group.x());
                group.setAttr('lastY', group.y());
                if (movingEntry) {
                    this._setEntryNodePosition(movingEntry, group.x(), group.y());
                }

                this.selectedItems.forEach(id => {
                    if (id === group.attrs.id) return;
                    const item = this._getNodeEntry(id);
                    if (item) {
                        item.group.x(item.group.x() + deltaX);
                        item.group.y(item.group.y() + deltaY);
                        this._setEntryNodePosition(item, item.group.x(), item.group.y());
                    }
                });

                if (movingEntry?.kind === 'plan') {
                    this._positionPlanInlineEditor(group.attrs.id);
                }
                this._scheduleDragConnectionRefresh(movingEntry);
                if (this.graphView) {
                    const scope = this.selectedItems.size ? this.selectedItems : [group.attrs.id];
                    this.graphView.scheduleSync(scope);
                }
                const composerAnchorId = this._generationComposer?.anchorNodeId || this._generationComposer?.nodeId;
                if (composerAnchorId && this.selectedItems.has(composerAnchorId)) {
                    this._positionGenerationComposer();
                }
                this._scheduleSelectionToolbarSync();
            }
        });

        this.stage.on('dragstart', (e) => {
            if (e.target.name() === 'nodeGroup') {
                // ── 只允许左键拖动图片，中键/右键用于画布平移 ──
                if (e.evt && e.evt.button !== 0) {
                    e.target.stopDrag();
                    return;
                }
                const group = e.target;
                if (!this.selectedItems.has(group.attrs.id)) {
                    this.clearSelection();
                    this.selectItem(group.attrs.id, true);
                }

                if (this._isAltDragModifier(e.evt)) {
                    e.target.stopDrag();
                    return;
                }

                // Hand the gesture to the OS before Konva moves any canvas nodes.
                // Export copies give web upload fields real Files while retaining originals.
                if (e.evt && (e.evt.ctrlKey || e.evt.metaKey)) {
                    group.stopDrag();
                    const item = this.items.get(group.attrs.id);
                    const filePaths = this._copyableFilePath(item?.data)
                        ? this._getSelectedFilePathsForExternalDrag(group) : [];
                    if (!filePaths.length) {
                        this._showCanvasStatus('当前节点没有可拖出的本地素材', 2800);
                        return;
                    }
                    if (!window.flowCanvas?.drag?.startExportCopy) {
                        this._showCanvasStatus('请在 Corvas 桌面应用中拖出素材', 3200);
                        return;
                    }
                    this._showCanvasStatus(filePaths.length > 1
                        ? `拖到上传框：上传 ${filePaths.length} 个素材`
                        : '拖到 3D Studio 等网页的图片上传框后松手', 4200);
                    window.flowCanvas.drag.startExportCopy(filePaths);
                    return;
                }

                this.selectedItems.forEach(id => {
                    const item = this._getNodeEntry(id);
                    if (item) {
                        item.group.setAttr('lastX', item.group.x());
                        item.group.setAttr('lastY', item.group.y());
                    }
                });
            }
        });

        // Keyboard Shortcuts
        document.addEventListener('keydown', (e) => {
            if (this._activeImageCrop) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    this._closeImageCrop();
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    void this._confirmImageCrop();
                }
                return;
            }
            if (this._activePlanReferencePick && e.key === 'Escape') {
                e.preventDefault();
                this._cancelPlanReferencePick('已取消连接参考图');
                return;
            }
            if (this._activeMediaReferencePick && e.key === 'Escape') {
                e.preventDefault();
                this.endMediaReferencePick();
                return;
            }
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;

            const key = e.key.toLowerCase();
            const commandKey = e.ctrlKey || e.metaKey;
            const textSelection = window.getSelection?.();
            if (commandKey && key === 'c' && textSelection && !textSelection.isCollapsed && textSelection.toString()) {
                return;
            }
            const shortcuts = this.shortcutBindings;
            const usesDefaultShiftRedo = shortcuts.undo === DEFAULT_SHORTCUTS.undo
                && commandKey && e.shiftKey && !e.altKey && key === 'z';
            const usesDefaultBackspace = shortcuts.delete === DEFAULT_SHORTCUTS.delete
                && e.key === 'Backspace';

            if (matchesShortcut(e, shortcuts.redo) || usesDefaultShiftRedo) {
                e.preventDefault();
                document.dispatchEvent(new CustomEvent('history-redo'));
            } else if (matchesShortcut(e, shortcuts.undo)) {
                e.preventDefault();
                document.dispatchEvent(new CustomEvent('history-undo'));
            } else if (matchesShortcut(e, shortcuts.duplicate)) {
                if (this.selectedItems.size > 0) {
                    e.preventDefault();
                    this.duplicateItems([...this.selectedItems]);
                }
            } else if (matchesShortcut(e, shortcuts.run)) {
                const opNodes = [...this.selectedItems]
                    .map(id => this.items.get(id)?.data)
                    .filter(item => item?.kind === 'op');
                if (opNodes.length === 1) {
                    e.preventDefault();
                    void this.runFromNode(opNodes[0].id);
                }
            } else if (commandKey && !e.shiftKey && !e.altKey && key === 'c') {
                if (this.selectedItems.size > 0) {
                    e.preventDefault();
                    this.copySelectionToClipboard();
                }
            } else if (matchesShortcut(e, shortcuts.delete) || usesDefaultBackspace) {
                if (this._selectedPlanConnection) {
                    e.preventDefault();
                    this._removeSelectedPlanConnection();
                } else if (this.selectedItems.size > 0) {
                    const idsToRemove = [...this.selectedItems];
                    const filePaths = idsToRemove.map(id => this.items.get(id)?.data.filePath).filter(Boolean);
                    const itemIds = idsToRemove.filter(id => this.items.has(id));
                    const planIds = idsToRemove.filter(id => this.plans.has(id));

                    if (idsToRemove.length > 0) {
                        const ev = new CustomEvent('context-remove', { detail: { itemIds, filePaths, planIds } });
                        document.dispatchEvent(ev);
                        this.clearSelection();
                    }
                }
            } else if (e.key === 'Escape') {
                this.clearSelection();
                this.contextMenu.hide();
            } else if (key === 'a' && commandKey) {
                e.preventDefault();
                this.selectAll();
            } else if (matchesShortcut(e, shortcuts.fit)) {
                e.preventDefault();
                this.fitAll();
            } else if (key === 'v' && commandKey) {
                // Ctrl+V 粘贴网页图片
                e.preventDefault();
                this._handlePaste();
            }
        });

        // ── 从浏览器拖拽图片到白板 ──────────────────────────
        // 全局接受拖放
        window.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        });

        window.addEventListener('drop', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const dropTypes = Array.from(e.dataTransfer.types || []);
            const libraryFilePath = e.dataTransfer.getData('application/x-flow-asset');
            if (libraryFilePath) {
                const rect = this.container.getBoundingClientRect();
                const insideCanvas = e.clientX >= rect.left && e.clientX <= rect.right &&
                    e.clientY >= rect.top && e.clientY <= rect.bottom;
                if (insideCanvas) {
                    const scale = this.stage.scaleX();
                    const stagePosition = this.stage.position();
                    document.dispatchEvent(new CustomEvent('library-asset-drop', {
                        detail: {
                            filePath: libraryFilePath,
                            position: {
                                x: (e.clientX - rect.left - stagePosition.x) / scale,
                                y: (e.clientY - rect.top - stagePosition.y) / scale
                            }
                        }
                    }));
                }
                return;
            }
            console.log('[Canvas] 触发全局 drop 事件, types:', dropTypes);
            const stringItemPromises = Array.from(e.dataTransfer.items || [])
                .filter(item => item.kind === 'string')
                .map(item => new Promise(resolve => {
                    let settled = false;
                    const finish = (value = '') => {
                        if (settled) return;
                        settled = true;
                        resolve({ type: item.type, value });
                    };
                    try {
                        item.getAsString(finish);
                    } catch (_) {
                        finish();
                    }
                    setTimeout(() => finish(), 350);
                }));
            const imageUrls = collectDroppedImageUrls(e.dataTransfer);
            const files = Array.from(e.dataTransfer.files || []);
            const rect = this.container.getBoundingClientRect();
            const dropPosition = { offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top };
            await this._importDroppedAssets({ files, imageUrls, stringItemPromises, dropPosition });
        });
    }

    _startFileImport(name) {
        this._assetImportProgress ||= new AssetImportProgress(this.container.parentElement);
        return this._assetImportProgress.start(name);
    }

    _trackFileImport(data, task) {
        const item = data && this.items.get(data.id);
        if (!item) {
            task.finish('素材未能加入画布');
            return;
        }
        if (item.loaded || item.data.kind === 'op') {
            task.finish();
            return;
        }
        if (item.loadError) {
            task.finish(item.loadErrorMessage || '素材预览加载失败');
            return;
        }
        item.importTasks ||= new Set();
        item.importTasks.add(task);
        task.update(item.loading ? '正在加载预览' : '等待加载预览');
        this._queueContentLoad(item, this.resourceSaverMode, true);
        this._drainContentLoadQueue();
    }

    _finishFileImports(item, error = '', label = '已载入') {
        for (const task of item.importTasks || []) task.finish(error, label);
        delete item.importTasks;
    }

    async _importDroppedAssets({ files = [], imageUrls = [], stringItemPromises = [], dropPosition }) {
        const generation = this._renderGeneration;
        const projectId = this.storeData.activeGroupId;
        const targetDir = this._getDefaultSaveFolder();
        const tasks = files.length
            ? files.map(file => this._startFileImport(file.name || String(file.path || '').split(/[\\/]/).pop() || '未命名素材'))
            : [];
        const isCurrent = () => generation === this._renderGeneration && projectId === this.storeData.activeGroupId;
        const abandon = () => tasks.forEach(task => task.remove());
        const land = (filePath, task) => {
            if (!isCurrent()) { abandon(); return false; }
            const data = this._addCapturedFile(filePath, dropPosition);
            this._trackFileImport(data, task);
            return Boolean(data);
        };
        let importedFileCount = 0;
        let failedFileCount = 0;
        let remoteError = '';
        if (stringItemPromises.length) {
            const payloads = await Promise.all(stringItemPromises);
            imageUrls = [...new Set([...imageUrls, ...collectDroppedImageUrls(null, payloads)])];
        }
        if (!isCurrent()) { abandon(); return; }
        if (!files.length) {
            if (!imageUrls.length) {
                this._showCanvasStatus('拖拽数据中没有可用图片');
                return;
            }
            tasks.push(this._startFileImport('网页图片'));
        }

        // Web URLs are alternative sources for one image, not separate assets.
        if (imageUrls.length && files.length <= 1 && !files[0]?.path) {
            tasks[0].update('正在下载素材');
            for (const imageUrl of imageUrls.slice(0, 12)) {
                try {
                    const result = await window.flowCanvas.image.downloadFromUrl(imageUrl, targetDir);
                    if (!isCurrent()) { abandon(); return; }
                    if (result?.success && result.filePath) {
                        land(result.filePath, tasks[0]);
                        return;
                    }
                    remoteError = result?.error || '下载失败';
                } catch (error) {
                    remoteError = error?.message || '下载失败';
                }
                if (!isCurrent()) { abandon(); return; }
            }
        }

        for (let index = 0; index < files.length; index++) {
            if (!isCurrent()) { abandon(); return; }
            const file = files[index];
            const task = tasks[index];
            try {
                let filePath;
                if (file.path) {
                    if (!mediaPolicy.isBoardMediaFile(file.path)) throw new Error('画布仅支持图片、视频和音频素材');
                    task.update('正在读取素材');
                    let result;
                    try { result = await this._archiveLocalDroppedFile(file.path, targetDir); }
                    catch (error) { result = { error: error?.message }; }
                    filePath = result?.success ? result.filePath : file.path;
                } else if (file.size > 0 && /^image\//i.test(file.type) && window.flowCanvas?.image?.saveDroppedFile) {
                    task.update('正在读取素材');
                    const data = await file.arrayBuffer();
                    if (!isCurrent()) { abandon(); return; }
                    task.update('正在保存素材');
                    const result = await window.flowCanvas.image.saveDroppedFile({ name: file.name, type: file.type, data }, targetDir);
                    if (!result?.success) throw new Error(result?.error || '素材保存失败');
                    filePath = result.filePath;
                } else {
                    throw new Error(remoteError || '没有可用图片或本地素材路径');
                }
                if (!isCurrent()) { abandon(); return; }
                if (land(filePath, task)) importedFileCount += 1;
                else failedFileCount += 1;
            } catch (error) {
                if (!isCurrent()) { abandon(); return; }
                task.finish(error?.message || '素材导入失败');
                failedFileCount += 1;
            }
        }
        if (!files.length) tasks[0].finish(remoteError || '拖拽数据中没有可用图片');
        if (importedFileCount) {
            this._showCanvasStatus(failedFileCount
                ? `${importedFileCount} 个素材已加入画板，${failedFileCount} 个导入失败`
                : `${importedFileCount} 个素材已加入画板`);
        }
    }

    _forEachNode(callback) {
        this.items.forEach(callback);
        this.plans.forEach(callback);
    }

    _getNodeEntry(id) {
        return this.items.get(id) || this.plans.get(id) || null;
    }

    _setEntryNodePosition(entry, x, y) {
        if (!entry) return;
        if (entry.kind === 'plan') {
            entry.data.node = { ...(entry.data.node || {}), x, y };
            entry.data.x = x;
            entry.data.y = y;
            this.planService?.updatePlanNode(entry.data.id, { x, y });
            this._positionPlanInlineEditor(entry.data.id);
        } else {
            entry.data.x = x;
            entry.data.y = y;
        }
    }

    _getDefaultSaveFolder() {
        return this.storeData.activeGroupDefaultSaveFolder
            || this.storeData.defaultSaveFolder
            || (this.storeData.watchFolders && this.storeData.watchFolders[0]);
    }

    _applyMagneticSnapping(movedGroup) {
        if (!this._autoSnapEnabled) return;
        // Keep the snap range stable on screen even when the canvas is zoomed far out.
        const SNAP_DIST = 14 / Math.max(0.08, this.stage.scaleX());
        const movedNode = movedGroup.findOne('.displayNode') || movedGroup.findOne('.fallbackBg');
        if (!movedNode) return;

        const mx = movedGroup.x();
        const my = movedGroup.y();
        const mw = movedNode.width();
        const mh = movedNode.height();

        let snappedX = mx;
        let snappedY = my;
        let snappedW = mw;
        let snappedH = mh;
        let snapped = false;
        let bestDist = SNAP_DIST;

        for (const item of [...this.items.values(), ...this.plans.values()]) {
            if (item.group === movedGroup) continue;

            const targetNode = item.group.findOne('.displayNode') || item.group.findOne('.fallbackBg') || item.group.findOne('.planHitArea');
            if (!targetNode) continue;

            const tx = item.group.x();
            const ty = item.group.y();
            const tw = targetNode.width();
            const th = targetNode.height();

            const verticalAlignment = Math.min(
                Math.abs(my - ty),
                Math.abs(my + mh - (ty + th)),
                Math.abs(my + mh / 2 - (ty + th / 2))
            );
            const horizontalAlignment = Math.min(
                Math.abs(mx - tx),
                Math.abs(mx + mw - (tx + tw)),
                Math.abs(mx + mw / 2 - (tx + tw / 2))
            );
            const vProximity = Math.max(SNAP_DIST * 1.5, Math.min(mh, th) * 0.35);
            const hProximity = Math.max(SNAP_DIST * 1.5, Math.min(mw, tw) * 0.35);

            // Check Left/Right edges (Horizontal Alignment)
            if (Math.abs(mx + mw - tx) < bestDist && verticalAlignment < vProximity) {
                bestDist = Math.abs(mx + mw - tx);
                const scale = th / mh;
                snappedH = th;
                snappedW = mw * scale;
                snappedX = tx - snappedW;
                snappedY = ty;
                snapped = true;
            } else if (Math.abs(mx - (tx + tw)) < bestDist && verticalAlignment < vProximity) {
                bestDist = Math.abs(mx - (tx + tw));
                const scale = th / mh;
                snappedH = th;
                snappedW = mw * scale;
                snappedX = tx + tw;
                snappedY = ty;
                snapped = true;
            }

            // Check Top/Bottom edges (Vertical Alignment)
            if (Math.abs(my + mh - ty) < bestDist && horizontalAlignment < hProximity) {
                bestDist = Math.abs(my + mh - ty);
                const scale = tw / mw;
                snappedW = tw;
                snappedH = mh * scale;
                snappedY = ty - snappedH;
                snappedX = tx;
                snapped = true;
            } else if (Math.abs(my - (ty + th)) < bestDist && horizontalAlignment < hProximity) {
                bestDist = Math.abs(my - (ty + th));
                const scale = tw / mw;
                snappedW = tw;
                snappedH = mh * scale;
                snappedY = ty + th;
                snappedX = tx;
                snapped = true;
            }
        }

        if (snapped) {
            movedGroup.x(snappedX);
            movedGroup.y(snappedY);

            if (Math.abs(snappedW - mw) > 0.1 || Math.abs(snappedH - mh) > 0.1) {
                movedNode.width(snappedW);
                movedNode.height(snappedH);

                const item = this._getNodeEntry(movedGroup.attrs.id);
                if (item) {
                    if (item.kind === 'plan') {
                        item.data.node = { ...(item.data.node || {}), width: snappedW, height: snappedH };
                        item.data.width = snappedW;
                        item.data.height = snappedH;
                        this.planService?.updatePlanNode(item.data.id, {
                            x: movedGroup.x(),
                            y: movedGroup.y(),
                            width: snappedW,
                            height: snappedH
                        });
                    } else {
                        item.data.width = snappedW;
                        item.data.height = snappedH;
                    }
                    if (item.gifDomElement) {
                        item.gifDomElement.style.width = `${snappedW}px`;
                        item.gifDomElement.style.height = `${snappedH}px`;
                    }
                }

                // Keep video controls screen-sized after snap resizing.
                const controlsGroup = movedGroup.findOne('.videoControls');
                const coverControls = movedGroup.findOne('.videoCoverControls');
                // movedGroup.attrs.filePath 只存在于媒体节点；生成节点没有该属性
                // （见 _createOpNode 的 name:'nodeGroup'），而它的结果预览同样会挂
                // 'videoControls'（_addGeneratorVideoControls）。旧写法直接 .match()
                // 会在拖动带结果的视频生成节点并触发吸附改尺寸时抛 TypeError。
                const movedFilePath = String(movedGroup.attrs.filePath || '');
                if (controlsGroup && /\.(mp4|mov|avi|mkv|wmv|flv|webm)$/i.test(movedFilePath)) {
                    this._layoutVideoControlGroup(controlsGroup, snappedW, snappedH);
                }
                if (coverControls) this._layoutVideoControlGroup(coverControls, snappedW, snappedH);
                if (this.imageTransformer?.nodes?.()[0] === movedNode) {
                    this.imageTransformer.forceUpdate();
                }
            }
        }
    }

    /**
     * Alt+拖拽：等待鼠标松开后，把画板素材复制到鼠标下方的资源管理器文件夹。
     * 这比 Electron 原生拖放更稳定，也不会移动原始素材。
     */
    async _copyFilesToExplorerAfterPointerRelease(filePathOrPaths) {
        const filePaths = (Array.isArray(filePathOrPaths) ? filePathOrPaths : [filePathOrPaths]).filter(Boolean);
        if (filePaths.length === 0) return;
        if (!window.flowCanvas?.folder?.copyFilesToExplorer) {
            this._showCanvasStatus('请重启 Corvas 后再使用 Alt 拖到系统文件夹', 3200);
            return;
        }

        this._showCanvasStatus(filePaths.length > 1
            ? `松开鼠标后复制 ${filePaths.length} 个素材到系统文件夹`
            : '松开鼠标后复制素材到系统文件夹', 4200);

        try {
            const result = await window.flowCanvas.folder.copyFilesToExplorer(filePaths, {
                waitForMouseUp: true,
                requireExplorerUnderMouse: true,
                timeoutMs: 8000
            });

            if (result?.success) {
                if (result.pasted) {
                    this._showCanvasStatus(filePaths.length > 1
                        ? `已投递 ${filePaths.length} 个素材到系统文件夹`
                        : '已投递素材到系统文件夹', 3200);
                    return;
                }

                const copiedCount = (result.copied || []).filter(entry => entry.copied !== false).length || result.copied?.length || filePaths.length;
                const folderName = this._fileNameFromPath(result.targetDir) || result.targetDir || '系统文件夹';
                this._showCanvasStatus(copiedCount > 1
                    ? `已复制 ${copiedCount} 个素材到 ${folderName}`
                    : `已复制素材到 ${folderName}`, 3200);
                return;
            }

            if (result?.clipboardReady) {
                this._showCanvasStatus(window.flowCanvas?.platform === 'darwin'
                    ? '已放入系统剪贴板，请在目标文件夹按 Command+V'
                    : '已放入系统剪贴板，请在目标文件夹按 Ctrl+V', 5200);
                return;
            }

            this._showCanvasStatus(`复制失败：${result?.error || '未找到系统文件夹'}`, 0, 'error');
        } catch (err) {
            this._showCanvasStatus(`复制失败：${err?.message || err}`, 0, 'error');
        }
    }

    _setNativeDragProxyActive(active) {
        if (!this.nativeDragProxy) return;
        this._nativeDragProxyActive = Boolean(active);
        this.nativeDragProxy.style.pointerEvents = 'none';
    }

    _getItemAtClientPoint(clientX, clientY) {
        const canvasPoint = this._getCanvasPointFromClient(clientX, clientY);
        let matched = null;
        Array.from(this.items.values())
            .sort((a, b) => b.group.getZIndex() - a.group.getZIndex())
            .some(item => {
                if (!item.group?.isVisible()) return false;
                const node = item.group.findOne('.displayNode') || item.group.findOne('.fallbackBg');
                if (!node) return false;
                const rect = node.getClientRect({ relativeTo: this.layer });
                const inside = canvasPoint.x >= rect.x
                    && canvasPoint.x <= rect.x + rect.width
                    && canvasPoint.y >= rect.y
                    && canvasPoint.y <= rect.y + rect.height;
                if (inside) matched = item;
                return inside;
            });
        return matched;
    }

    _isAltDragModifier(evt) {
        return !!(evt?.altKey || this.isAltPressed || evt?.getModifierState?.('Alt'));
    }

    _getSelectedFilePathsForExternalDrag(clickedGroup) {
        const entries = [];
        this.selectedItems.forEach(id => {
            const item = this.items.get(id);
            const filePath = this._copyableFilePath(item?.data);
            if (filePath && item.group.isVisible()) {
                entries.push({
                    filePath,
                    x: item.group.x(),
                    y: item.group.y()
                });
            }
        });

        if (entries.length === 0 && clickedGroup?.attrs?.filePath) {
            return [clickedGroup.attrs.filePath];
        }

        entries.sort((a, b) => (a.x - b.x) || (a.y - b.y));
        return entries.map(item => item.filePath);
    }

    async _handlePaste() {
        console.log('[Canvas] 尝试粘贴图片...');
        const targetDir = this._getDefaultSaveFolder();
        const result = await window.flowCanvas.image.pasteFromClipboard(targetDir);
        if (result && result.success) {
            this._addCapturedFile(result.filePath);
        } else {
            console.warn('[Canvas] 粘贴失败:', result?.error);
        }
    }

    async _archiveLocalDroppedFile(filePath, targetDir) {
        if (!targetDir) {
            return { success: true, filePath, archived: false, reason: 'no-target-dir' };
        }

        if (window.flowCanvas?.image?.archiveLocalFile) {
            return await window.flowCanvas.image.archiveLocalFile(filePath, targetDir);
        }

        return await window.flowCanvas.image.downloadFromUrl(`file:///${filePath.replace(/\\/g, '/')}`, targetDir);
    }

    _addCapturedFile(filePath, dropEvent, options = {}) {
        if (!mediaPolicy.isBoardMediaFile(filePath)) {
            this._showCanvasStatus('画布仅支持图片、视频和音频素材', 3000);
            return;
        }
        if (dropEvent || options.manualRestore) {
            this.emit('manualFileImport', filePath);
        }
        if (this._hasFilePath(filePath)) {
            return this._findItemByFilePath(filePath)?.data;
        }

        // 计算放置坐标
        let x = 0, y = 0;
        if (dropEvent) {
            // 将鼠标位置转换为画布坐标
            const stagePos = this.stage.position();
            const scale = this.stage.scaleX();
            x = (dropEvent.offsetX - stagePos.x) / scale;
            y = (dropEvent.offsetY - stagePos.y) / scale;
        } else {
            // Ctrl+V 粘贴：放在当前视口中心
            const stagePos = this.stage.position();
            const scale = this.stage.scaleX();
            const container = this.stage.container();
            x = (container.offsetWidth / 2 - stagePos.x) / scale;
            y = (container.offsetHeight / 2 - stagePos.y) / scale;
        }

        const data = {
            id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            filePath, x, y, addedAt: Date.now()
        };

        this._createCard(data);
        this._scheduleCullCheck(); // 新卡片创建后补加载内容
        this.emit('capturedFile', data); // 通知 main.js 保存到 store
        return data;
    }

    _selectionHasPlan(selection = this.selectedItems) {
        if (!selection) return false;
        for (const id of selection) {
            if (this.plans.has(id)) return true;
        }
        return false;
    }

    _refreshSelectionVisualState(previousSelection = null, hadSelectedConnection = false) {
        if (
            hadSelectedConnection
            || this._selectionHasPlan(previousSelection)
            || this._selectionHasPlan(this.selectedItems)
        ) {
            this._refreshConnectionInteractionState();
            return;
        }
        this._updateSelectionVisuals();
    }

    selectItem(id, add = false) {
        const previousSelection = new Set(this.selectedItems);
        const hadSelectedConnection = Boolean(this._selectedPlanConnection);
        if (!add) this.clearSelection({ skipVisualRefresh: true });
        this.selectedItems.add(id);
        this._refreshSelectionVisualState(previousSelection, hadSelectedConnection);
        this.emit('selectionChanged', this.getSelectedCanvasEntries());
    }

    focusItemById(id, worldPoint = null) {
        const item = this.items.get(id);
        if (!item) return false;

        const displayNode = item.group.findOne('.displayNode') || item.group.findOne('.fallbackBg');
        const width = Math.max(1, Number(displayNode?.width?.()) || Number(item.data.width) || IMAGE_DEFAULT_WIDTH);
        const height = Math.max(1, Number(displayNode?.height?.()) || Number(item.data.height) || IMAGE_DEFAULT_WIDTH);

        if (Number.isFinite(worldPoint?.x) && Number.isFinite(worldPoint?.y)) {
            item.group.position({
                x: worldPoint.x - width / 2,
                y: worldPoint.y - height / 2
            });
            item.data.x = item.group.x();
            item.data.y = item.group.y();
        } else {
            const scale = this.stage.scaleX();
            const container = this.stage.container();
            this.stage.position({
                x: container.offsetWidth / 2 - (item.group.x() + width / 2) * scale,
                y: container.offsetHeight / 2 - (item.group.y() + height / 2) * scale
            });
        }

        this.selectItem(id, false);
        this.stage.batchDraw();
        this.syncBackground();
        this.syncGifs();
        this.syncPlanInlineEditors();
        this.graphView?.sync();
        this._scheduleMinimapDraw();
        this.emit('change');
        return true;
    }

    selectItems(ids = []) {
        const previousSelection = new Set(this.selectedItems);
        const hadSelectedConnection = Boolean(this._selectedPlanConnection);
        this.selectedItems.clear();
        this._selectedPlanConnection = null;
        if (hadSelectedConnection) this._clearPlanConnectionFocusState();

        ids.forEach(id => {
            if (this.items.has(id) || this.plans.has(id)) this.selectedItems.add(id);
        });

        this._refreshSelectionVisualState(previousSelection, hadSelectedConnection);
        this.emit('selectionChanged', this.getSelectedCanvasEntries());
    }

    clearSelection(options = {}) {
        const previousSelection = new Set(this.selectedItems);
        const hadSelectedConnection = Boolean(this._selectedPlanConnection);
        this.selectedItems.clear();
        this._selectedPlanConnection = null;
        if (hadSelectedConnection) this._clearPlanConnectionFocusState();
        if (options.skipVisualRefresh) return;
        this._refreshSelectionVisualState(previousSelection, hadSelectedConnection);
        this.emit('selectionChanged', this.getSelectedCanvasEntries());
    }

    selectAll() {
        const previousSelection = new Set(this.selectedItems);
        const hadSelectedConnection = Boolean(this._selectedPlanConnection);
        this._selectedPlanConnection = null;
        if (hadSelectedConnection) this._clearPlanConnectionFocusState();
        this.items.forEach(item => {
            if (item.group.isVisible()) {
                this.selectedItems.add(item.data.id);
            }
        });
        this.plans.forEach(plan => {
            if (plan.group.isVisible()) {
                this.selectedItems.add(plan.data.id);
            }
        });
        this._refreshSelectionVisualState(previousSelection, hadSelectedConnection);
        this.emit('selectionChanged', this.getSelectedCanvasEntries());
    }

    async copySelectionToClipboard() {
        const selectedEntries = [];
        this.selectedItems.forEach(id => {
            const item = this.items.get(id);
            const filePath = this._copyableFilePath(item?.data);
            if (filePath && item.group.isVisible()) {
                selectedEntries.push({
                    filePath,
                    x: item.group.x(),
                    y: item.group.y()
                });
            }
        });

        selectedEntries.sort((a, b) => (a.x - b.x) || (a.y - b.y));
        const filePaths = selectedEntries.map(item => item.filePath);
        if (filePaths.length === 0) return;

        try {
            const res = await window.flowCanvas.clipboard.copy(filePaths);
            if (res?.success) {
                this._showCopyStatus(filePaths.length, res);
            }
        } catch (err) {
            console.error('[Canvas] Ctrl+C 复制失败:', err);
            this._showCopyStatus(filePaths.length, { type: 'error' });
        }
    }

    _showCopyStatus(count, res) {
        if (res?.type === 'error') {
            this._showCanvasStatus('复制失败', 0, 'error');
        } else if (res?.type === 'file') {
            this._showCanvasStatus(count > 1 ? `已复制 ${count} 个文件` : '已复制文件', 2200, 'success');
        } else {
            this._showCanvasStatus(count > 1 ? `已复制 ${count} 个路径` : '已复制路径', 2200, 'success');
        }
    }

    _updateSelectionVisuals() {
        this.items.forEach(item => {
            const isSelected = this.selectedItems.has(item.data.id);
            const node = item.group.findOne('.displayNode') || item.group.findOne('.fallbackBg');
            if (node) {
                const isMediaProduct = this._isInteractiveMediaProduct(item.data);
                if (isSelected) {
                    node.stroke('#d5d7db');
                    node.strokeWidth(isMediaProduct ? 2.5 : 2);
                } else {
                    const status = item.data.runStatus || 'idle';
                    node.stroke(item.data.kind === 'op' && !isMediaProduct
                        ? (status === 'error' ? OP_STATUS_COLORS.error : 'rgba(255,255,255,0.13)')
                        : 'rgba(255,255,255,0.14)');
                    node.strokeWidth(item.data.kind === 'op' && !isMediaProduct && status === 'error' ? 1.5 : 1);
                }
            }
        });
        this.graphView?.refreshPortVisibility();
        this.plans.forEach(plan => {
            const isSelected = this.selectedItems.has(plan.data.id);
            const node = plan.group.findOne('.planHitArea');
            if (!node) return;
            if (isSelected) {
                node.stroke('rgba(255, 255, 255, 0.01)');
                node.strokeWidth(0);
            } else {
                node.stroke('transparent');
                node.strokeWidth(0);
            }
        });
        this._scheduleMinimapDraw();
        this._syncImageTransformer();
        this._scheduleSelectionToolbarSync();
    }

    _getImageTransformerTarget() {
        const node = this.imageTransformer?.nodes?.()[0];
        const group = node?.getParent?.();
        const item = group ? this.items.get(group.id()) : null;
        const product = this._getMediaProduct(item?.data);
        if (!node || !item || product?.mediaType !== 'image' || !product.filePath) return null;
        return { item, group, node };
    }

    _syncImageTransformer() {
        if (!this.imageTransformer) return;
        if (this._activeImageCrop) {
            if (this.imageTransformer.nodes().length) this.imageTransformer.nodes([]);
            return;
        }
        const selectedIds = Array.from(this.selectedItems);
        const item = selectedIds.length === 1 ? this.items.get(selectedIds[0]) : null;
        const product = this._getMediaProduct(item?.data);
        const isImage = product?.mediaType === 'image' && Boolean(product.filePath);
        const node = isImage ? item.group.findOne('.displayNode') : null;
        const currentNode = this.imageTransformer.nodes()[0];

        if (!node) {
            if (currentNode) this.imageTransformer.nodes([]);
            return;
        }
        if (currentNode !== node) this.imageTransformer.nodes([node]);
        this.imageTransformer.moveToTop();
        this.imageTransformer.forceUpdate();
    }

    _beginImageResize() {
        const target = this._getImageTransformerTarget();
        if (!target) return;
        const { item, group, node } = target;
        item.isResizing = true;
        clearTimeout(item.hoverTimer);
        item.hoverTimer = null;
        if (item.loading && item.transitionOldNode === node) {
            this._prepareQualityReload(item, item.transitionPreviousIsThumbnail);
        }
        if (item.qualityTransition?.finish) item.qualityTransition.finish();
        group.draggable(false);
        if (item.gifDomElement) item.gifDomElement.style.display = 'none';
    }

    _updateImageResize() {
        const target = this._getImageTransformerTarget();
        if (!target) return;
        this._scheduleDragConnectionRefresh(target.item);
    }

    _finishImageResize() {
        const target = this._getImageTransformerTarget();
        if (!target) return;
        const { item, group, node } = target;
        const width = Math.max(48, node.width() * Math.abs(node.scaleX()));
        const height = Math.max(48, node.height() * Math.abs(node.scaleY()));

        group.position({
            x: group.x() + node.x(),
            y: group.y() + node.y()
        });
        node.position({ x: 0, y: 0 });
        node.scale({ x: 1, y: 1 });
        node.size({ width, height });

        item.data.x = group.x();
        item.data.y = group.y();
        item.data.width = width;
        item.data.height = height;
        this._syncExternalNodeTitle(item.group, item.data, this._getItemMediaType(item.data));
        item.isResizing = false;
        group.draggable(true);

        if (item.gifDomElement) {
            item.gifDomElement.style.width = `${width}px`;
            item.gifDomElement.style.height = `${height}px`;
            this.syncGifs();
        }

        const refreshedGeneratorProduct = item.data.kind === 'op' && this._isInteractiveMediaProduct(item.data);
        if (refreshedGeneratorProduct) {
            this.refreshOpNode(item.data.id);
            this._syncImageTransformer();
        } else {
            this.imageTransformer.forceUpdate();
        }
        this._scheduleSelectionToolbarSync();
        this._flushDragConnectionRefresh();
        this._refreshVisiblePlanConnections();
        this.layer.batchDraw();
        this.emit('change');
        if (this.resourceSaverMode && item.data.kind !== 'op') this._scheduleResourceSaverPromote(item);
    }

    // ── 清空画布上所有卡片（用于切换文件夹组） ──
    clearAll(options = {}) {
        this._assetImportProgress?.clear();
        this._activeCanvasPanStop?.(null, { commit: false });
        // 生成面板必须在清空之前关闭：它捕获的是打开时刻的 data 对象，
        // 而调用方（撤销/重做、切换文件夹组）会用快照深拷贝替换 storeData.items，
        // renderInitialItems 再以新对象重建 this.items。面板若继续存活，用户
        // 之后输入的内容只会写进那个已经游离的旧对象，保存时序列化的却是新对象，
        // 输入静默丢失。同类浮层一并关掉，避免"幽灵面板"指向已销毁的节点。
        this._closeGenerationComposer({ commit: true });
        this._closeOpQuickMenu();
        this._closeGenerationTypeMenu();
        this._closeImageCrop({ silent: true });
        if (!options.preserveTransients) this.clearVideoGenerationPlaceholders();
        this.graphView?.closeConnectionNodeMenu?.();
        this._closeInlineOpPromptEditor({ commit: false });
        this._removeAllPersistentTextEditors();
        this._closeMediaTitleEditor({ commit: false });
        this._closeOpPromptPresetMenu();
        this.endMediaReferencePick({ silent: true, clearHighlights: true });
        console.log('[Canvas] clearAll: 清除', this.items.size, '个卡片');
        this._flushDragConnectionRefresh();
        this._cancelPlanReferencePick('', { refresh: false });
        this._selectedPlanConnection = null;
        this._clearPlanConnectionFocusState();
        this._hidePlanConnectionHint();
        this._renderGeneration += 1;
        this._contentLoadQueue = [];
        this._activeContentLoads = 0;
        this.items.forEach(item => {
            clearTimeout(item.hoverTimer);
            item.hoverTimer = null;
            delete item.importTasks;
            this._unloadContent(item);
            if (item.group) item.group.destroy();
        });
        this.items.clear();
        this.plans.forEach(plan => {
            if (plan.group) plan.group.destroy();
        });
        this.plans.clear();
        this._removeAllPlanInlineEditors();
        this.selectedItems.clear();
        this.layer.batchDraw();
        this._canvasBounds = null;
        this._refreshCanvasBoundary({ reset: true });
    }

    // ── 设置视口位置和缩放 ──
    setViewport(viewport) {
        if (viewport) {
            const scale = Math.max(
                MIN_VIEWPORT_SCALE,
                Math.min(MAX_VIEWPORT_SCALE, Number(viewport.scale) || 1)
            );
            this.stage.position({ x: viewport.x || 0, y: viewport.y || 0 });
            this.stage.scale({ x: scale, y: scale });
            this.stage.batchDraw();
            this.syncGifs();
            this.syncBackground();
            this.syncPlanInlineEditors();
            this._syncPersistentTextEditors();
            this._syncCanvasViewDock();
            this._scheduleMinimapDraw();
        }
    }

    renderInitialItems() {
        this._initialRenderPending = true;
        const items = this.storeData.items || [];
        this._migrateCompletedImageGeneratorItems(items);
        console.log('[Canvas] renderInitialItems: storeData.items 数量 =', items.length);
        const generation = ++this._renderGeneration;
        const batchSize = 120;
        let index = 0;

        const renderBatch = () => {
            if (generation !== this._renderGeneration) return;

            const end = Math.min(index + batchSize, items.length);
            for (; index < end; index++) {
                const raw = items[index];
                if (raw?.kind === 'op') {
                    if (raw.id && this.items.has(raw.id)) continue;
                    this._createOpNode(raw);
                    continue;
                }
                if (this._isInternalProcessFile(raw?.filePath)) continue;
                if (raw?.id && this.items.has(raw.id)) continue;
                this._createCard(raw);
            }

            this.layer.batchDraw();
            this._refreshCanvasBoundary();

            if (index < items.length) {
                if (index === batchSize) this._loadAllContent();
                requestAnimationFrame(renderBatch);
            } else {
                this._initialRenderPending = false;
                console.log('[Canvas] renderInitialItems 完成: this.items.size =', this.items.size);
                this.graphView?.sync();
                this.emit('initialRenderComplete', { itemCount: this.items.size });
                this._loadAllContent();
            }
        };

        renderBatch();
        this.renderPlans();
    }

    async prepareStartupContent({ limit = 8, timeoutMs = 6500 } = {}) {
        const started = performance.now();
        let targets = null;
        while (performance.now() - started < timeoutMs) {
            if (!this._initialRenderPending && !targets) {
                const images = [...this.items.values()].filter(item => item.data?.kind !== 'op'
                    && item.data?.filePath && this._getItemMediaType(item.data) === 'image');
                const visible = item => {
                    const box = item.group.getClientRect();
                    return box.x + box.width >= 0 && box.y + box.height >= 0
                        && box.x <= this.stage.width() && box.y <= this.stage.height();
                };
                targets = [...images.filter(visible), ...images.filter(item => !visible(item))].slice(0, limit);
                const priority = new Set(targets);
                this._contentLoadQueue = [...this._contentLoadQueue.filter(item => priority.has(item)),
                    ...this._contentLoadQueue.filter(item => !priority.has(item))];
                this._drainContentLoadQueue();
            }
            if (targets && targets.every(item => item.loaded || item.loadError || !item.group.getLayer())) {
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return { ready: true, count: targets.length };
            }
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        return { ready: false, count: targets?.length || 0 };
    }

    _migrateCompletedImageGeneratorItems(items = []) {
        const additions = [];
        for (const raw of items) {
            if (raw?.kind !== 'op' || raw.nodeType !== 'image') continue;
            if (raw.preserveGeneratorStack === true) continue;
            const results = getGeneratorResultEntries(raw)
                .map(entry => ({
                    ...entry,
                    filePath: resolveCanvasFilePath(entry.filePath || entry.item?.filePath || '')
                }))
                .filter(entry => entry.filePath);
            if (!results.length) continue;

            const original = JSON.parse(JSON.stringify(raw));
            const recordedGeneration = getGenerationRecord(original);
            const generationBase = {
                nodeType: 'image',
                ...(recordedGeneration ? JSON.parse(JSON.stringify(recordedGeneration)) : {}),
                title: recordedGeneration?.title || original.title || '图片生成',
                prompt: recordedGeneration?.prompt || original.config?.prompt || '',
                config: JSON.parse(JSON.stringify(recordedGeneration?.config || original.config || {})),
                model: recordedGeneration?.model || original.model || original.config?.model || '',
                generatedAt: Number(recordedGeneration?.generatedAt || original.addedAt) || Date.now(),
                replacedGenerator: true,
                batchSize: results.length
            };
            const width = Math.max(1, Number(original.width) || IMAGE_DEFAULT_WIDTH);
            const height = Math.max(1, Number(original.height) || IMAGE_DEFAULT_WIDTH);
            const buildMediaData = (entry, index, id) => ({
                ...(entry.item || {}),
                ...(index === 0 && original.displayName ? { displayName: original.displayName } : {}),
                id,
                kind: 'media',
                mediaType: 'image',
                filePath: entry.filePath,
                x: (Number(original.x) || 0) + index * (width + 28),
                y: Number(original.y) || 0,
                width,
                height,
                addedAt: Number(original.addedAt) || Date.now(),
                generation: { ...generationBase, batchIndex: index }
            });

            const first = buildMediaData(results[0], 0, original.id);
            Object.keys(raw).forEach(key => { delete raw[key]; });
            Object.assign(raw, first);
            results.slice(1).forEach((entry, offset) => {
                const index = offset + 1;
                additions.push(buildMediaData(
                    entry,
                    index,
                    `${original.id}-result-${index}-${Math.random().toString(36).slice(2, 7)}`
                ));
            });
        }
        if (additions.length) items.push(...additions);
    }

    getSelectedCanvasEntries() {
        const selected = [];
        this.selectedItems.forEach(id => {
            const entry = this._getNodeEntry(id);
            if (!entry?.data || !entry.group?.isVisible()) return;
            const product = this._getMediaProduct(entry.data);
            selected.push({
                id,
                kind: entry.kind || entry.data.kind || (entry.data.filePath ? 'asset' : 'node'),
                filePath: product?.filePath || null,
                mediaType: product?.mediaType || null,
                x: entry.group.x(),
                y: entry.group.y(),
                width: Number(entry.data.width) || null,
                height: Number(entry.data.height) || null,
                model: entry.data.model || null,
                status: entry.data.status || null
            });
        });
        return selected.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    }

    renderPlans() {
        this._removeAllPlanInlineEditors();
        this.plans.forEach(plan => plan.group?.destroy());
        this.plans.clear();

        const plans = this.planService?.listPlans?.() || [];
        plans.forEach(plan => this._createPlanNode(plan));
        if (this._activePlanReferencePick) {
            const { planId, rowId } = this._activePlanReferencePick;
            if (!this._getPlanRowConnectionAnchor(planId, rowId)) {
                this._cancelPlanReferencePick('', { refresh: false });
            }
        }
        this.layer.batchDraw();
        this.syncPlanInlineEditors();
        this.setFilter(Array.isArray(this.currentFilter) ? this.currentFilter : [this.currentFilter]);
        this._refreshCanvasBoundary();
    }

    _getFileType(filePath) {
        const ext = String(filePath || '').split('.').pop().toLowerCase();
        if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff', 'tif', 'svg', 'ico'].includes(ext)) return 'image';
        if (['mp4', 'mov', 'avi', 'mkv', 'wmv', 'flv', 'webm', 'm4v'].includes(ext)) return 'video';
        if (['mp3', 'wav', 'aac', 'flac', 'ogg', 'wma', 'm4a'].includes(ext)) return 'audio';
        if (['pdf', 'doc', 'docx', 'txt', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext)) return 'document';
        return 'other';
    }

    _getMediaProduct(data = {}) {
        if (data.kind === 'op' && ['image', 'video'].includes(data.nodeType)) {
            const result = getGeneratorResultEntries(data)[0] || null;
            if (!result) return null;
            return {
                mediaType: data.nodeType,
                filePath: resolveCanvasFilePath(result.filePath || result.item?.filePath || ''),
                url: String(result.url || result.item?.url || '').trim(),
                generatorResult: true,
                result
            };
        }
        const filePath = resolveCanvasFilePath(data.filePath || '');
        const explicitType = String(data.mediaType || '').toLowerCase();
        const mediaType = ['image', 'video', 'audio', 'document', 'other'].includes(explicitType)
            ? explicitType
            : this._getFileType(filePath);
        if (!filePath) return null;
        return { mediaType, filePath, url: '', generatorResult: false, result: null };
    }

    _isInteractiveMediaProduct(data = {}) {
        const product = this._getMediaProduct(data);
        return Boolean(product
            && ['image', 'video', 'audio'].includes(product.mediaType)
            && (product.filePath || product.url));
    }

    _mediaOutputPortName(data = {}) {
        if (data.kind !== 'op') return 'out';
        return (NODE_TYPES[data.nodeType]?.outputs || [])[0]?.name || 'out';
    }

    _getItemMediaType(data = {}) {
        if (data.kind === 'op' && ['image', 'video'].includes(data.nodeType)) {
            return data.nodeType;
        }
        const explicitType = String(data.mediaType || '').toLowerCase();
        if (['image', 'video', 'audio', 'document', 'other'].includes(explicitType)) return explicitType;
        return this._getFileType(data.filePath);
    }

    _mediaPlaceholderSize(fileType, data = {}) {
        const savedWidth = Number(data.width) > 0 ? Number(data.width) : 0;
        const savedHeight = Number(data.height) > 0 ? Number(data.height) : 0;
        const defaults = fileType === 'image'
            ? { width: IMAGE_DEFAULT_WIDTH, height: IMAGE_DEFAULT_WIDTH }
            : fileType === 'video'
                ? { width: IMAGE_DEFAULT_WIDTH, height: Math.round(IMAGE_DEFAULT_WIDTH / VIDEO_PLACEHOLDER_DEFAULT_RATIO) }
                : fileType === 'audio'
                    ? { width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT }
                    : { width: DOC_DEFAULT_SIZE, height: DOC_DEFAULT_SIZE };
        const width = savedWidth || defaults.width;
        const height = savedHeight || (savedWidth ? Math.round(savedWidth * defaults.height / defaults.width) : defaults.height);
        return { width, height };
    }

    _nodeTypeLabel(type, data = {}) {
        if (data.kind === 'op') return data.title || NODE_TYPES[data.nodeType]?.title || '节点';
        const labels = {
            image: '图片',
            video: '视频',
            audio: '音频',
            document: '文件',
            other: '素材'
        };
        return labels[type] || labels.other;
    }

    _mediaDisplayName(data = {}, type = this._getItemMediaType(data)) {
        if (!['image', 'video'].includes(type)) return this._nodeTypeLabel(type, data);
        const customName = String(data.displayName || '').trim();
        if (customName) return customName;
        const result = data.kind === 'op' ? getGeneratorResultEntries(data)[0] : null;
        if (result?.item?.displayName) return result.item.displayName;
        const fileName = this._fileNameFromPath(result?.filePath || data.filePath);
        const extensionIndex = fileName.lastIndexOf('.');
        const stem = extensionIndex > 0 ? fileName.slice(0, extensionIndex) : fileName;
        return stem || (data.kind === 'op' ? this._nodeTypeLabel(type, data) : `未命名${type === 'video' ? '视频' : '图片'}`);
    }

    _canEditMediaTitle(data, type = this._getItemMediaType(data)) {
        return ['image', 'video'].includes(type)
            && (data.kind !== 'op' || Boolean(this._copyableFilePath(data)));
    }

    _truncateExternalTitle(value, maxWidth, fontSize = 13) {
        const text = String(value || '').trim();
        if (!text) return '';
        const suffix = '..';
        const canvas = this._externalTitleMeasureCanvas || document.createElement('canvas');
        this._externalTitleMeasureCanvas = canvas;
        const context = canvas.getContext('2d');
        if (!context) return text;
        context.font = `400 ${fontSize}px "Segoe UI", sans-serif`;
        if (context.measureText(text).width <= maxWidth) return text;
        if (context.measureText(suffix).width >= maxWidth) return suffix;

        const characters = Array.from(text);
        let low = 0;
        let high = characters.length;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            const candidate = `${characters.slice(0, middle).join('').trimEnd()}${suffix}`;
            if (context.measureText(candidate).width <= maxWidth) low = middle;
            else high = middle - 1;
        }
        return `${characters.slice(0, low).join('').trimEnd()}${suffix}`;
    }

    _syncExternalNodeTitle(group, data, type) {
        if (!group || !data) return;
        group.findOne('.externalNodeTitle')?.destroy();

        const nodeType = data.kind === 'op' ? data.nodeType : type;
        const editableMediaTitle = this._canEditMediaTitle(data, type);
        const label = editableMediaTitle
            ? this._mediaDisplayName(data, type)
            : this._nodeTypeLabel(type, data);
        const counterWidth = data.kind === 'op' && getGeneratorResultEntries(data).length > 1 ? 80 : 0;
        const stackControls = group.findOne('.generatorResultLayoutToggle');
        const availableWidth = stackControls ? stackControls.x() - 8 : (Number(data.width) || OP_NODE_WIDTH) - counterWidth;
        const titleWidth = Math.max(40, availableWidth);
        const textWidth = Math.max(20, titleWidth - 20);
        const visibleLabel = editableMediaTitle
            ? this._truncateExternalTitle(label, textWidth)
            : label;
        const title = new Konva.Group({
            name: editableMediaTitle ? 'externalNodeTitle editableMediaTitle' : 'externalNodeTitle',
            x: 0,
            y: -27,
            listening: editableMediaTitle
        });
        if (editableMediaTitle) {
            title.add(new Konva.Rect({
                name: 'externalNodeTitleHit',
                width: titleWidth,
                height: 24,
                fill: 'rgba(0,0,0,0.001)',
                listening: true
            }));
        }
        title.add(new Konva.Path({
            data: NODE_GLYPH_PATHS[nodeType] || NODE_GLYPH_PATHS.document,
            x: 0,
            y: 3,
            scaleX: nodeType === 'video' ? 0.6 : 0.72,
            scaleY: nodeType === 'video' ? 0.6 : 0.72,
            stroke: '#989ba1',
            strokeWidth: 1.35,
            lineCap: 'round',
            lineJoin: 'round',
            fill: null,
            perfectDrawEnabled: false,
            listening: false
        }));
        title.add(new Konva.Text({
            name: 'externalNodeTitleText',
            x: 20,
            y: 3,
            width: textWidth,
            height: 18,
            text: visibleLabel,
            fontFamily: 'Segoe UI, sans-serif',
            fontSize: 13,
            fontStyle: 'normal',
            fill: '#b8bbc0',
            wrap: 'none',
            listening: false
        }));

        if (editableMediaTitle) {
            // Keep the first click from rebuilding the title or opening the composer
            // before Konva can recognize the second click on the same target.
            title.on('mousedown touchstart click tap', event => {
                if (this._activeMediaReferencePick || this._activePlanReferencePick) return;
                if (event.evt?.button != null && event.evt.button !== 0) return;
                event.cancelBubble = true;
            });
            title.on('mouseenter', () => {
                if (!this._activeMediaReferencePick && !this._activePlanReferencePick) document.body.style.cursor = 'text';
            });
            title.on('mouseleave', () => {
                document.body.style.cursor = 'default';
            });
            title.on('dblclick dbltap', event => {
                if (this._activeMediaReferencePick || this._activePlanReferencePick) return;
                event.cancelBubble = true;
                this.openMediaTitleEditor(data.id);
            });
        }
        group.add(title);
        title.moveToTop();
    }

    _styleMediaDisplayNode(item, node) {
        if (!item || !node) return;
        this._styleMediaSurface(item.data, node);
        this._syncExternalNodeTitle(item.group, item.data, this._getItemMediaType(item.data));
        this.graphView?.renderPorts(item.data.id);
        this.graphView?.scheduleSync(item.data.id);
    }

    _styleMediaSurface(data, node) {
        if (!data || !node) return;
        node.cornerRadius?.(8);
        node.stroke(this.selectedItems.has(data.id)
            ? getThemeColor('accent', '#d5d7db')
            : getThemeColor('canvas-node-border', 'rgba(255,255,255,0.14)'));
        node.strokeWidth(this.selectedItems.has(data.id) ? 2.5 : 1);
        node.shadowEnabled?.(false);
        node.perfectDrawEnabled?.(false);
    }

    _createFallbackGroup(fileType, width = DOC_DEFAULT_SIZE, height = DOC_DEFAULT_SIZE, filePath = '') {
        const group = new Konva.Group({
            name: 'fallbackIcon',
            width,
            height
        });

        group.add(new Konva.Rect({
            name: 'fallbackBg',
            width,
            height,
            fill: getThemeColor('canvas-node-bg', '#202123'),
            stroke: getThemeColor('canvas-node-border', 'rgba(255,255,255,0.14)'),
            strokeWidth: 1,
            cornerRadius: 8,
            perfectDrawEnabled: false
        }));

        const documentTitle = fileType === 'document' ? this._fileNameFromPath(filePath) : '';
        if (fileType === 'audio') {
            group.add(this._createAudioWaveform(width, height, filePath));
        } else {
            const emptyImage = fileType === 'image' && !filePath;
            group.add(this._createFallbackGlyph(fileType, width, height, documentTitle ? 46 : (emptyImage ? 34 : 0)));
            if (emptyImage) {
                group.add(new Konva.Text({
                    name: 'emptyMediaLabel',
                    x: 12,
                    y: Math.max(12, height - 34),
                    width: Math.max(1, width - 24),
                    height: 18,
                    text: '上传图片',
                    fill: getThemeColor('canvas-node-muted', '#8e949f'),
                    fontSize: 11,
                    align: 'center',
                    verticalAlign: 'middle',
                    listening: false
                }));
            }
        }
        if (documentTitle) {
            group.add(new Konva.Text({
                name: 'fallbackTitle',
                x: 10,
                y: Math.max(8, height - 44),
                width: Math.max(1, width - 20),
                height: 34,
                text: documentTitle,
                fill: getThemeColor('canvas-node-text', '#d8dbe3'),
                fontSize: 11,
                lineHeight: 1.25,
                align: 'center',
                verticalAlign: 'middle',
                wrap: 'char',
                ellipsis: true,
                listening: false
            }));
        }
        return group;
    }

    _ensureAudioPlayer(item) {
        if (!item?.data?.filePath || this._getItemMediaType(item.data) !== 'audio') return null;
        item.audioPlayer ||= createAudioPlayer(this, item);
        const size = this._mediaPlaceholderSize('audio', item.data);
        item.audioPlayer.layout(size.width, size.height);
        return item.audioPlayer;
    }

    _createAudioWaveform(width, height, filePath) {
        const group = new Konva.Group({ name: 'audioWaveform', listening: false });
        const fileName = this._fileNameFromPath(filePath) || '未命名音频';
        const extension = fileName.includes('.') ? fileName.split('.').pop().toUpperCase() : 'AUDIO';
        group.add(new Konva.Path({
            data: NODE_GLYPH_PATHS.audio,
            x: 14,
            y: 12,
            scaleX: 0.9,
            scaleY: 0.9,
            stroke: getThemeColor('canvas-node-muted', '#aeb4bf'),
            strokeWidth: 1.5,
            lineCap: 'round',
            lineJoin: 'round',
            perfectDrawEnabled: false,
            listening: false
        }));
        group.add(new Konva.Text({
            name: 'audioFileName',
            x: 46,
            y: 10,
            width: Math.max(1, width - 60),
            height: 18,
            text: fileName,
            fill: getThemeColor('canvas-node-text', '#d0d3d9'),
            fontSize: 11,
            ellipsis: true,
            wrap: 'none',
            listening: false
        }));
        group.add(new Konva.Text({
            x: 46,
            y: 29,
            width: Math.max(1, width - 60),
            height: 14,
            text: extension,
            fill: getThemeColor('canvas-node-muted', '#6f7580'),
            fontSize: 8,
            listening: false
        }));

        const waveX = 14;
        const waveY = Math.max(46, height - 48);
        const waveWidth = Math.max(40, width - 28);
        const barCount = Math.max(18, Math.min(42, Math.floor(waveWidth / 7)));
        const gap = waveWidth / barCount;
        const seed = [...fileName].reduce((total, char) => (total + char.charCodeAt(0)) % 997, 37);
        for (let index = 0; index < barCount; index += 1) {
            const value = Math.abs(Math.sin((index + 1) * 1.71 + seed * 0.013));
            const barHeight = 4 + Math.round(value * Math.max(4, Math.min(10, height - 76)));
            group.add(new Konva.Rect({
                x: waveX + index * gap,
                y: waveY + (16 - barHeight) / 2,
                width: Math.max(2, gap - 3),
                height: barHeight,
                cornerRadius: 1,
                fill: index % 5 === 0
                    ? getThemeColor('canvas-node-muted', '#9da4af')
                    : getThemeColor('canvas-node-muted', '#666d78'),
                listening: false,
                perfectDrawEnabled: false
            }));
        }
        return group;
    }

    _requestMediaReplacement(data) {
        const filePath = this._copyableFilePath(data);
        const generatorResult = data?.kind === 'op' && ['image', 'video'].includes(data.nodeType);
        document.dispatchEvent(new CustomEvent('context-relink-material', {
            detail: {
                itemId: data.id,
                itemIds: [data.id],
                filePath,
                fileTargets: filePath ? [{ itemId: data.id, filePath, generatorResult }] : []
            }
        }));
    }

    _setHoveredMediaItem(itemId = null) {
        if (this._activeCanvasPanStop) return;
        const nextId = itemId && this.items.has(itemId) ? itemId : null;
        if (this._hoveredMediaItemId === nextId) return;

        const previousId = this._hoveredMediaItemId;
        this._hoveredMediaItemId = nextId;
        if (previousId) {
            const previous = this.items.get(previousId);
            if (previous) {
                previous.isHovered = false;
                this._demoteResourceSaverItem(previous);
                this.graphView?.setNodeHovered(previousId, false);
                previous.group.getLayer()?.batchDraw();
            }
        }

        if (!nextId) return;
        const next = this.items.get(nextId);
        if (!next || !this._isInteractiveMediaProduct(next.data)) return;
        next.isHovered = true;
        this._setVideoControlsVisible(next, true);
        if (next.data?.kind !== 'op') this._scheduleResourceSaverPromote(next);
        this.graphView?.setNodeHovered(nextId, true);
        next.group.getLayer()?.batchDraw();
    }

    _syncGenerationReferenceBadge(itemId) {
        const item = this.items.get(itemId);
        if (!item?.group || item.data?.kind === 'op') return;
        item.group.findOne('.generationReferenceBadge')?.destroy();
        item.group.getLayer()?.batchDraw();
    }

    _syncAllGenerationReferenceBadges() {
        this.items.forEach((_item, itemId) => this._syncGenerationReferenceBadge(itemId));
    }

    _syncHoveredMediaItemAtPointer() {
        const pointer = this.stage?.getPointerPosition?.();
        if (!pointer) return;
        const target = this.stage.getIntersection(pointer);
        const hoveredItem = this._findMediaReferenceItemFromNode(target);
        this._setHoveredMediaItem(
            this._isInteractiveMediaProduct(hoveredItem?.data) ? hoveredItem.data.id : null
        );
    }

    _markFallbackLoadError(item, message = '加载失败') {
        if (!item?.group) return;
        item.loadErrorMessage = String(message || '加载失败');
        if (!item.group.findOne('.fallbackIcon')) {
            const fileType = this._getItemMediaType(item.data);
            const { width: w, height: h } = this._mediaPlaceholderSize(fileType, item.data);
            item.group.add(this._createFallbackGroup(fileType, w, h, item.data.filePath));
        }

        const fallback = item.group.findOne('.fallbackIcon');
        if (!fallback) return;
        fallback.findOne('.fallbackErrorBadge')?.destroy();

        const bg = fallback.findOne('.fallbackBg');
        const width = bg?.width?.() || item.data.width || DOC_DEFAULT_SIZE;
        const height = bg?.height?.() || item.data.height || DOC_DEFAULT_SIZE;
        const badgeText = String(message || '加载失败');
        const badgeWidth = Math.max(52, Math.min(92, this._estimateTextWidth(badgeText) + 18));
        const badgeGroup = new Konva.Group({
            name: 'fallbackErrorBadge',
            x: Math.max(8, width - badgeWidth - 8),
            y: fallback.findOne('.fallbackTitle') ? 8 : Math.max(8, height - 27),
            listening: true
        });

        badgeGroup.add(new Konva.Rect({
            width: badgeWidth,
            height: 19,
            fill: 'rgba(72, 20, 26, 0.92)',
            stroke: 'rgba(255, 133, 133, 0.55)',
            strokeWidth: 1,
            cornerRadius: 9.5,
            perfectDrawEnabled: false,
            listening: true
        }));
        badgeGroup.add(new Konva.Text({
            x: 8,
            y: 5,
            width: badgeWidth - 16,
            text: badgeText,
            fill: '#ffb4b4',
            fontSize: 9,
            fontStyle: 'bold',
            align: 'center',
            listening: false
        }));

        badgeGroup.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
            this._showCanvasStatus('点击手动重接素材，或右键选择自动修补');
        });
        badgeGroup.on('mouseleave', () => {
            document.body.style.cursor = 'default';
        });
        badgeGroup.on('click tap', e => {
            e.cancelBubble = true;
            document.dispatchEvent(new CustomEvent('context-relink-material', {
                detail: {
                    itemId: item.data.id,
                    itemIds: [item.data.id],
                    filePath: item.data.filePath
                }
            }));
        });

        fallback.add(badgeGroup);
    }

    _createFallbackGlyph(fileType, width, height, reservedBottom = 0) {
        const size = Math.max(34, Math.min(58, Math.min(width, height) * 0.42));
        const scale = size / 24;
        const x = (width - size) / 2;
        const y = Math.max(8, (height - reservedBottom - size) / 2);
        const stroke = '#7d8492';

        const group = new Konva.Group({
            name: 'fallbackGlyph',
            x,
            y,
            scaleX: scale,
            scaleY: scale,
            listening: false
        });

        const base = {
            stroke,
            strokeWidth: 1.8,
            lineCap: 'round',
            lineJoin: 'round',
            listening: false,
            perfectDrawEnabled: false
        };

        const paths = {
            image: [
                { data: 'M4.5 5.5H19.5V18.5H4.5Z M7 15.5L10.2 12.3L13.2 15.2L15.3 13.1L18 15.8 M8.2 8.7H8.4' }
            ],
            video: [
                { data: ICONAMOON_GLYPHS.video }
            ],
            audio: [
                { data: 'M5.5 10H8.6L13.5 6.2V17.8L8.6 14H5.5Z M17 9.5C18.2 10.7 18.2 13.3 17 14.5' }
            ],
            document: [
                { data: 'M7 4.5H14.5L18 8V19.5H7Z M14.5 4.5V8H18 M10 12H15 M10 15H15 M10 18H13' }
            ],
            other: [
                { data: 'M7 4.5H14.5L18 8V19.5H7Z M14.5 4.5V8H18 M10 12H15 M10 15H15 M10 18H13' }
            ]
        };

        (paths[fileType] || paths.other).forEach(path => {
            group.add(new Konva.Path({
                ...base,
                ...path,
                fill: path.fill || null
            }));
        });

        return group;
    }

    async _createCard(data) {
        if (!mediaPolicy.isBoardMediaFile(data?.filePath)) return null;
        const fileType = this._getItemMediaType(data);
        const placeholderSize = this._mediaPlaceholderSize(fileType, data);
        data.mediaType = fileType;

        const group = new Konva.Group({
            x: data.x || 0, y: data.y || 0,
            draggable: true,
            id: data.id,
            name: 'nodeGroup',
            filePath: data.filePath
        });
        installMediaViewportCulling(group, data);

        // 默认占位块（在图片未加载完成前或非图片文件时显示）
        group.add(this._createFallbackGroup(fileType, placeholderSize.width, placeholderSize.height, data.filePath));
        this._syncExternalNodeTitle(group, data, fileType);

        group.on('mouseenter', () => {
            const item = this.items.get(data.id);
            this._setHoveredMediaItem(data.id);
            if (this._activePlanReferencePick) {
                document.body.style.cursor = 'crosshair';
                this._planReferencePickTargetId = data.id;
                this._setItemReferenceHighlight(data.id, true);
                if (item) this._updatePlanReferencePickPreview(item);
                return;
            }
            if (this._activeMediaReferencePick) {
                document.body.style.cursor = 'crosshair';
                return;
            }
            document.body.style.cursor = 'pointer';
            if (item?.loadError) {
                const errorLabel = item.loadErrorMessage || '加载失败';
                const guidance = errorLabel === '文件失联'
                    ? '文件已移动或删除，点击错误标记可手动重接'
                    : errorLabel === '无法解码'
                        ? (this._getItemMediaType(data) === 'video'
                            ? '文件仍在磁盘，但当前视频编码或容器无法读取，可重接为兼容文件'
                            : '图片读取失败，点击错误标记可手动重接')
                        : errorLabel === '文件是网页'
                            ? '此文件实际是 HTML 页面，不含可解码图片，请重新导入原图'
                            : errorLabel === '图片损坏或不支持'
                                ? '原文件无法生成兼容预览，请检查文件是否完整，或重接原图'
                                : '点击错误标记可手动重接';
                this._showCanvasStatus(`${errorLabel}：${this._fileNameFromPath(data.filePath)}，${guidance}`, 0, 'error', true);
            }
            if (this._countPlanReferencesToItem(data.id, data.filePath) > 0) {
                this._setHoveredReferenceItem(data.id, data.filePath);
            }
        });
        group.on('mouseleave', () => {
            document.body.style.cursor = 'default';
            if (this._hoveredMediaItemId === data.id) this._setHoveredMediaItem(null);
            if (this._activePlanReferencePick) {
                this._setItemReferenceHighlight(data.id, false);
                if (this._planReferencePickTargetId === data.id) {
                    this._planReferencePickTargetId = null;
                }
                this._updatePlanReferencePickPreview(null);
                return;
            }
            if (this._activeMediaReferencePick) return;
            if (this._isHoveredReferenceItem(data.id, data.filePath)) {
                this._setHoveredReferenceItem(null, null);
            }
        });

        group.on('click tap', (e) => {
            if (e.evt.button != null && e.evt.button !== 0) return;
            if (this._activeMediaReferencePick) {
                e.cancelBubble = true;
                e.evt.preventDefault();
                const recentPick = this._lastMediaReferencePointerPick;
                if (recentPick?.id === data.id && Date.now() - recentPick.at < 500) return;
                this._toggleMediaReferencePick(this.items.get(data.id));
                return;
            }
            if (this._activePlanReferencePick) {
                e.cancelBubble = true;
                e.evt.preventDefault();
                const item = this.items.get(data.id);
                if (item) this._finishPlanReferencePick(item);
                return;
            }
            const additive = e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey;
            if (additive) {
                if (this.selectedItems.has(data.id)) {
                    const previousSelection = new Set(this.selectedItems);
                    this.selectedItems.delete(data.id);
                    this._refreshSelectionVisualState(previousSelection);
                } else {
                    this.selectItem(data.id, true);
                }
            } else {
                this.selectItem(data.id, false);
                const product = this._getMediaProduct(data);
                if (fileType !== 'audio' && (hasGenerationRecord(data) || fileType === 'image')
                    && (product?.filePath || product?.url)) {
                    this.openMediaGenerationComposer(data.id);
                }
            }
        });

        group.on('mousemove', (e) => {
            if (!this._activePlanReferencePick) return;
            const item = this.items.get(data.id);
            if (item) this._updatePlanReferencePickPreview(item, e.evt);
        });

        group.on('contextmenu', (e) => {
            e.cancelBubble = true;
            if (!this.selectedItems.has(data.id)) {
                this.selectItem(data.id, false);
            }
            const selectedEntries = [];
            this.selectedItems.forEach(id => {
                const item = this.items.get(id);
                if (item) {
                    selectedEntries.push({
                        id,
                        filePath: item.data.filePath,
                        x: item.group.x(),
                        y: item.group.y()
                    });
                }
            });
            selectedEntries.sort((a, b) => (a.x - b.x) || (a.y - b.y));
            const selectedFiles = selectedEntries.map(item => item.filePath).filter(Boolean);
            const selectedIds = selectedEntries.map(item => item.id);
            const currentItem = this.items.get(data.id);
            this.contextMenu.show(e, {
                itemId: data.id,
                filePath: data.filePath,
                filePaths: selectedFiles,
                itemIds: selectedIds,
                loadError: Boolean(currentItem?.loadError),
                mediaType: currentItem?.data?.mediaType || fileType
            });
        });

        group.on('dblclick', () => {
            if (this._activePlanReferencePick || this._activeMediaReferencePick) return;
            if (this._getItemMediaType(data) === 'audio') {
                this._ensureAudioPlayer(this.items.get(data.id))?.toggle();
                return;
            }
            if (data.filePath) {
                window.flowCanvas.shell.openFile(data.filePath);
            } else {
                this._requestMediaReplacement(data);
            }
        });

        this.layer.add(group);
        // 标记为未加载，卡片创建完成后统一加载内容
        this.items.set(data.id, {
            group,
            data,
            loaded: !data.filePath,
            loading: false,
            isThumbnail: false,
            loadToken: 0,
            loadQueued: false,
            queuedUseThumbnail: false,
            hoverTimer: null,
            hoverFull: false,
            isResizing: false,
            qualityTransition: null,
            transitionOldNode: null,
            transitionPreviousIsThumbnail: null,
            gifDomElement: null,
            videoElement: null,
            videoAnimation: null,
            autoPlayVideo: false,
            loadError: false,
            loadErrorMessage: '',
            isHovered: false
        });
        this._ensureAudioPlayer(this.items.get(data.id));
        void this._hydrateReferenceAnnotation(data);

        const pendingPlacement = this.pendingGenerationPlacements.get(data.id);
        if (pendingPlacement) this._applyGenerationPlacement(data.id, pendingPlacement);

        this.graphView?.renderPorts(data.id);

        return group;
    }

    async _hydrateReferenceAnnotation(data) {
        if (!data?.filePath || typeof data.referenceAnnotation === 'string'
            || !window.flowCanvas?.asset?.readMetadata) return;
        try {
            const metadata = await window.flowCanvas.asset.readMetadata([data.filePath]);
            const annotation = normalizeReferenceAnnotation(metadata?.[data.filePath]?.referenceAnnotation);
            if (!annotation || !this.items.has(data.id) || typeof data.referenceAnnotation === 'string') return;
            data.referenceAnnotation = annotation;
            if (this._generationComposer?.nodeId) {
                this._renderGenerationComposerReferences(this._generationComposer.nodeId);
            }
        } catch (error) {
            console.warn('[Canvas] 素材标注读取失败:', error);
        }
    }

    async _saveReferenceAnnotation(source, value) {
        if (!source) return '';
        const annotation = normalizeReferenceAnnotation(value);
        source.referenceAnnotation = annotation;
        this.emit('change');
        const filePath = this._copyableFilePath(source);
        if (!filePath || !window.flowCanvas?.asset?.updateMetadata) return annotation;
        try {
            const result = await window.flowCanvas.asset.updateMetadata(filePath, { referenceAnnotation: annotation });
            if (!result?.success) throw new Error(result?.error || '素材标注保存失败');
            document.dispatchEvent(new CustomEvent('asset-reference-annotation-updated', {
                detail: { filePath, metadata: result.metadata }
            }));
        } catch (error) {
            this._showCanvasStatus(error?.message || '素材标注保存失败', 3200, 'error');
        }
        return annotation;
    }

    /**
     * 新建功能节点。pos 省略时落在视口中心。
     * 数据进 storeData.items，与素材卡片同一条持久化链路。
     */
    /**
     * 空白处右键的「插入节点」菜单。复用 .plan-context-menu 的样式与关闭逻辑，
     * 节点在光标处落地而非视口中心 —— 右键的位置就是用户想要的位置。
     */
    _showInsertNodeMenu(evt) {
        this.graphView?.closeConnectionNodeMenu?.();
        this._removePlanContextMenu();
        const at = evt.insertAt || this._getCanvasPointFromClient(evt.clientX, evt.clientY);

        const menu = document.createElement('div');
        menu.className = 'plan-context-menu insert-node-menu';

        const heading = document.createElement('div');
        heading.className = 'insert-node-heading';
        heading.textContent = '插入节点';
        menu.appendChild(heading);

        const emptyImageButton = document.createElement('button');
        emptyImageButton.type = 'button';
        emptyImageButton.className = 'plan-context-item insert-node-item';
        emptyImageButton.innerHTML =
            `<span class="insert-node-icon">${iconSvg('image', 20)}</span>` +
            '<span class="insert-node-label">空图片</span>';
        emptyImageButton.title = '创建可上传或替换素材的空图片节点';
        emptyImageButton.addEventListener('click', () => {
            this._removePlanContextMenu();
            this.addEmptyMediaNode('image', at);
        });
        menu.appendChild(emptyImageButton);

        const separator = () => {
            const divider = document.createElement('div');
            divider.className = 'insert-node-divider';
            divider.setAttribute('role', 'separator');
            menu.appendChild(divider);
        };
        separator();
        const labels = { image: '图像生成', video: '视频生成', batch: '批量处理' };

        Object.entries(NODE_TYPES).forEach(([nodeType, def]) => {
            if (nodeType === 'batch') separator();
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-context-item insert-node-item';
            button.style.setProperty('--insert-node-color', def.color || 'var(--text-secondary)');
            button.innerHTML =
                `<span class="insert-node-icon">${nodeIconSvg(nodeType, 20)}</span>` +
                `<span class="insert-node-label"></span>`;
            button.querySelector('.insert-node-label').textContent = labels[nodeType] || def.title || nodeType;
            button.addEventListener('click', () => {
                this._removePlanContextMenu();
                this.addOpNode(nodeType, at);
            });
            menu.appendChild(button);
        });

        menu.style.left = `${evt.clientX}px`;
        menu.style.top = `${evt.clientY}px`;
        document.body.appendChild(menu);

        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth) menu.style.left = `${window.innerWidth - rect.width - 10}px`;
        if (rect.bottom > window.innerHeight) menu.style.top = `${window.innerHeight - rect.height - 10}px`;

        this._bindPlanContextMenuDismiss(menu);
    }

    addEmptyMediaNode(mediaType = 'image', pos = null) {
        const normalizedType = ['image', 'video', 'audio'].includes(mediaType) ? mediaType : 'image';
        const at = pos || this._getViewportCenter();
        const size = this._mediaPlaceholderSize(normalizedType);
        const data = {
            id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            kind: 'media',
            mediaType: normalizedType,
            filePath: '',
            x: Math.round(at.x - size.width / 2),
            y: Math.round(at.y - size.height / 2),
            width: size.width,
            height: size.height,
            addedAt: Date.now()
        };

        this.storeData.items.push(data);
        this._createCard(data);
        this._refreshCanvasBoundary();
        this.clearSelection();
        this.selectItem(data.id, true);
        this.emit('change');
        return data;
    }

    _createDefaultOpConfig(nodeType) {
        const def = NODE_TYPES[nodeType];
        if (!def) return null;
        const config = {};
        (def.config || []).forEach(field => {
            config[field.key] = field.default ?? '';
        });
        if (nodeType === 'text' || nodeType === 'image' || nodeType === 'video') {
            const provider = nodeType === 'video'
                ? this.options.getVideoProvider?.()
                : nodeType === 'text'
                    ? this.options.getTextProvider?.()
                    : this.options.getImageProvider?.();
            if (provider) {
                config.providerId = provider.id || null;
                config.sourceProviderId = provider.sourceProviderId || provider.id || null;
                config.model = provider.model || '';
            }
            if (nodeType === 'image') {
                const preferences = this.options.getImageGenerationPreferences?.(config);
                if (preferences && typeof preferences === 'object') {
                    Object.assign(config, preferences);
                }
            }
            if (nodeType === 'video') {
                const profile = this.options.getVideoModelProfile?.(config);
                if (profile) {
                    config.ratio = profile.defaultRatio || config.ratio;
                    config.ratioMode = profile.resolveAdaptiveRatio === true && config.ratio === 'adaptive'
                        ? 'auto'
                        : 'manual';
                    config.resolution = profile.defaultResolution || config.resolution;
                    config.duration = profile.defaultDuration ?? config.duration;
                }
            }
        }
        return config;
    }

    _rememberImageGenerationPreferences(data) {
        if (data?.nodeType !== 'image' || !data.config) return;
        this.options.saveImageGenerationPreferences?.(data.config);
    }

    _applyImageGenerationProviderSelection(data, provider) {
        if (!data?.config || !provider) return;
        data.config.providerId = provider.id;
        data.config.sourceProviderId = provider.sourceProviderId || provider.id;
        data.config.model = provider.model || '';
        data.model = data.config.model;
        if (data.nodeType === 'image') {
            this.options.setImageProvider?.(provider.id);
            const preferences = this.options.getImageGenerationPreferences?.(data.config);
            if (preferences && typeof preferences === 'object') {
                Object.assign(data.config, preferences);
            }
            this._normalizeMidjourneyImageConfig(data);
            this._rememberImageGenerationPreferences(data);
        }
        if (data.nodeType === 'video') {
            const profile = this._normalizeVideoConfigForProfile(data.config);
            if (this._getVideoReferenceOverflow(data, profile).length) {
                this._showCanvasStatus('参考素材超出当前模型限制，连线已保留；请调整参考素材后再生成', 4200);
            }
        }
    }

    addOpNode(nodeType, pos = null) {
        const def = NODE_TYPES[nodeType];
        if (!def) {
            console.warn('[Canvas] 未知节点类型:', nodeType);
            return null;
        }

        const at = pos || this._getViewportCenter();
        const config = this._createDefaultOpConfig(nodeType);
        const isGenerator = nodeType === 'image' || nodeType === 'video';
        const placeholderSize = isGenerator ? getGeneratorPlaceholderSize(nodeType, config) : null;
        const width = placeholderSize?.width || Math.max(OP_NODE_WIDTH, Number(def.width) || 0);
        const height = placeholderSize?.height || OP_NODE_HEIGHTS[nodeType] || OP_NODE_HEIGHT;

        const data = {
            id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            kind: 'op',
            nodeType,
            title: nodeType === 'image' ? '图片生成' : nodeType === 'video' ? '视频生成' : def.title,
            config,
            model: config.model || '',
            x: Math.round(at.x - width / 2),
            y: Math.round(at.y - height / 2),
            width,
            height,
            runStatus: 'idle',
            runError: '',
            ...(isGenerator ? {
                generatorUiVersion: 1,
                resultEntries: [],
                resultFilePaths: [],
                resultUrls: [],
                resultItems: [],
                resultStackPosition: 0
            } : {})
        };

        this.storeData.items.push(data);
        this._createOpNode(data);
        this.clearSelection();
        this.selectItem(data.id, true);
        this.emit('change');
        return data;
    }

    duplicateItems(itemIds = [], { offset = 30 } = {}) {
        const sourceIds = [...new Set(Array.isArray(itemIds) && itemIds.length ? itemIds : [...this.selectedItems])]
            .filter(id => this.items.has(id));
        if (!sourceIds.length) return [];
        const incomingConnections = (this.graphView?.connections || [])
            .filter(connection => sourceIds.includes(connection.to?.nodeId));
        const nodeIds = new Map();

        const clones = sourceIds.map((id, index) => {
            const source = this.items.get(id);
            const data = JSON.parse(JSON.stringify(source.data || {}));
            data.id = `${data.kind === 'op' ? 'op' : 'item'}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`;
            nodeIds.set(id, data.id);
            data.x = Math.round(source.group.x() + offset + (offset ? index * 6 : 0));
            data.y = Math.round(source.group.y() + offset + (offset ? index * 6 : 0));
            data.addedAt = Date.now();
            if (data.kind === 'op') {
                data.runStatus = 'idle';
                data.runError = '';
                if (data.nodeType === 'image' || data.nodeType === 'video') {
                    keepFirstGeneratorResult(data);
                }
            }
            this.storeData.items.push(data);
            if (data.kind === 'op') this._createOpNode(data);
            else void this._createCard(data);
            return data;
        });

        // Reconnect inputs after every clone exists, preserving source order and edge kind.
        const connectionIds = new Map();
        for (const connection of incomingConnections) {
            const copied = this.graphView.connect(
                { ...connection.from, nodeId: nodeIds.get(connection.from.nodeId) || connection.from.nodeId },
                { ...connection.to, nodeId: nodeIds.get(connection.to.nodeId) },
                { kind: connection.kind, silent: true }
            );
            if (copied) connectionIds.set(connection.id, copied.id);
        }
        for (const data of clones) {
            const records = [...new Set([data.generation,
                ...getGeneratorResultEntries(data).map(entry => entry.item?.generation)].filter(Boolean))];
            for (const record of records) {
                for (const reference of [record.references, record.referenceBindings].flatMap(value => Array.isArray(value) ? value : [])) {
                    if (!reference || typeof reference !== 'object') continue;
                    for (const key of ['itemId', 'sourceNodeId']) {
                        if (nodeIds.has(reference[key])) reference[key] = nodeIds.get(reference[key]);
                    }
                    if (Array.isArray(reference.sourceNodeIds)) {
                        reference.sourceNodeIds = reference.sourceNodeIds.map(id => nodeIds.get(id) || id);
                    }
                    if (connectionIds.has(reference.connectionId)) reference.connectionId = connectionIds.get(reference.connectionId);
                }
            }
            for (const config of [data.config, data.generationPromptDraft,
                ...records.flatMap(record => [record.config, record.promptDraftConfig])]) {
                if (!config) continue;
                if (Array.isArray(config.referenceCitationIds)) {
                    config.referenceCitationIds = config.referenceCitationIds.map(id => connectionIds.get(id) || id);
                }
                if (Array.isArray(config.referenceCitationOccurrences)) {
                    config.referenceCitationOccurrences = config.referenceCitationOccurrences.map(entry => entry && ({
                        ...entry,
                        connectionId: connectionIds.get(entry.connectionId) || entry.connectionId,
                        ...(entry.sourceNodeId ? { sourceNodeId: nodeIds.get(entry.sourceNodeId) || entry.sourceNodeId } : {})
                    }));
                }
                for (const key of ['referenceCitationOffsets', 'referenceCitationAnnotations']) {
                    if (config[key] && typeof config[key] === 'object') {
                        config[key] = Object.fromEntries(Object.entries(config[key])
                            .map(([id, value]) => [connectionIds.get(id) || id, value]));
                    }
                }
            }
        }

        this.clearSelection();
        clones.forEach(data => this.selectItem(data.id, true));
        this._refreshCanvasBoundary();
        this.emit('change');
        this._showCanvasStatus(clones.length > 1 ? `已复制 ${clones.length} 个节点` : '已复制节点');
        return clones;
    }

    _createOpNode(data) {
        if (!data) return null;
        const def = NODE_TYPES[data.nodeType];
        if (!def) return null;

        const isGenerator = data.nodeType === 'image' || data.nodeType === 'video';
        if (isGenerator) {
            const nextTitle = data.nodeType === 'image' ? '图片生成' : '视频生成';
            if (!data.title || data.title === def.title || data.title === '图像' || data.title === '视频') data.title = nextTitle;
            data.generatorUiVersion = 1;
            ensureGeneratorResultEntries(data);
        }
        const placeholderSize = isGenerator && getGeneratorResultEntries(data).length === 0
            ? getGeneratorPlaceholderSize(data.nodeType, data.config)
            : null;
        const width = placeholderSize?.width
            || (isGenerator ? Math.max(112, Number(data.width) || 264) : Math.max(OP_NODE_WIDTH, Number(data.width) || 0, Number(def.width) || 0));
        const height = placeholderSize?.height
            || (isGenerator ? Math.max(112, Number(data.height) || 264) : Math.max(OP_NODE_HEIGHTS[data.nodeType] || OP_NODE_HEIGHT, Number(data.height) || 0));
        data.width = width;
        data.height = height;

        const group = new Konva.Group({
            x: data.x || 0,
            y: data.y || 0,
            draggable: true,
            id: data.id,
            name: 'nodeGroup',
            nodeKind: 'op'
        });

        this._drawOpNode(group, data, width, height);

        group.on('dragmove', (event) => {
            event.cancelBubble = true;
            data.x = group.x();
            data.y = group.y();
            this.graphView?.scheduleSync(data.id);
            if (data.nodeType === 'text') this._positionPersistentTextEditor(data.id);
            if (this._generationComposer?.nodeId === data.id) this._positionGenerationComposer();
        });
        group.on('dragend', (event) => {
            event.cancelBubble = true;
            data.x = group.x();
            data.y = group.y();
            this.graphView?.sync();
            this.emit('change');
        });
        group.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
            if (this._isInteractiveMediaProduct(data)) this._setHoveredMediaItem(data.id);
            this.graphView?.setNodeHovered(data.id, true);
        });
        group.on('mouseleave', () => {
            document.body.style.cursor = 'default';
            if (this._hoveredMediaItemId === data.id) this._setHoveredMediaItem(null);
            this.graphView?.setNodeHovered(data.id, false);
        });
        group.on('click', (e) => {
            if (e.evt.button === 2) return;
            const additive = e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey;
            this.selectItem(data.id, additive);
            const hasProduct = this._isInteractiveMediaProduct(data);
            if (isGenerator && !additive) {
                if (hasProduct && hasGenerationRecord(data)) {
                    this.openMediaGenerationComposer(data.id);
                } else {
                    this.openGenerationComposer(data.id, { focusPrompt: false });
                }
            }
        });
        group.on('dblclick', (e) => {
            e.cancelBubble = true;
            if (isGenerator) {
                const filePath = this._copyableFilePath(data);
                if (filePath) {
                    void window.flowCanvas?.shell?.openFile?.(filePath);
                    return;
                }
                this.openGenerationComposer(data.id);
                return;
            }
            const def = NODE_TYPES[data.nodeType] || {};
            if ((def.config || []).length) {
                this.openOpNodeEditor(data.id);
            } else {
                this.runFromNode(data.id);
            }
        });
        group.on('contextmenu', e => {
            e.cancelBubble = true;
            if (!this.selectedItems.has(data.id)) this.selectItem(data.id, false);
            const selectedEntries = [...this.selectedItems]
                .map(id => this.items.get(id))
                .filter(Boolean)
                .sort((left, right) => (left.group.x() - right.group.x()) || (left.group.y() - right.group.y()));
            const itemIds = selectedEntries.map(entry => entry.data.id);
            const filePath = this._copyableFilePath(data);
            const fileTargets = selectedEntries
                .map(entry => {
                    const selectedFilePath = this._copyableFilePath(entry.data);
                    if (!selectedFilePath) return null;
                    return {
                        itemId: entry.data.id,
                        filePath: selectedFilePath,
                        generatorResult: entry.data.kind === 'op'
                            && ['image', 'video'].includes(entry.data.nodeType)
                    };
                })
                .filter(Boolean);
            const filePaths = fileTargets.map(target => target.filePath);
            this.contextMenu.show(e, {
                kind: 'op',
                nodeType: data.nodeType,
                itemId: data.id,
                itemIds,
                hasRelayTask: data.nodeType === 'video' && Boolean(this.generationTaskStates.get(data.id)?.taskId || data.generation?.taskId),
                filePath,
                filePaths,
                fileTargets,
                generatorResult: ['image', 'video'].includes(data.nodeType) && Boolean(filePath)
            });
        });

        this.layer.add(group);
        this.items.set(data.id, { group, data, loaded: true, loading: false });
        if (data.nodeType === 'text') this._ensurePersistentTextEditor(data.id);
        this.graphView?.renderPorts(data.id);
        return group;
    }

    _opPromptTop(data) {
        return data?.nodeType === 'image' ? OP_GENERATOR_PROMPT_TOP : OP_NODE_PROMPT_TOP;
    }

    _generatorInputPortNames(data) {
        if (data?.nodeType === 'image') return new Set(['source', 'prompt', 'reference']);
        if (data?.nodeType === 'video') return new Set(['source', 'prompt', 'image', 'video', 'audio']);
        return new Set();
    }

    _isGeneratorInputConnection(data, connection) {
        return connection?.kind !== 'history'
            && connection?.to?.nodeId === data?.id
            && this._generatorInputPortNames(data).has(connection?.to?.port);
    }

    _connectionOutputDataType(connection) {
        const source = this.items.get(connection?.from?.nodeId)?.data;
        if (!source) return null;
        if (source.kind === 'op') {
            return (NODE_TYPES[source.nodeType]?.outputs || [])
                .find(port => port.name === connection.from.port)?.dataType || null;
        }
        const mediaType = this._getItemMediaType(source);
        return mediaType === 'image' || mediaType === 'video' ? mediaType : 'file';
    }

    _hasUpstreamPrompt(data) {
        if (data.config?.generationUpstreamPrompts?.some(prompt => typeof prompt === 'string' && prompt.trim())) return true;
        return (this.graphView?.connections || []).some(connection =>
            this._isGeneratorInputConnection(data, connection)
            && this._connectionOutputDataType(connection) === 'string'
        );
    }

    _opReferenceEntries(data) {
        if (!data?.id || !['image', 'video'].includes(data.nodeType)) return [];
        if (data.composerDraft && data.composerSourceItemId) {
            const sourceIds = [
                ...(data.composerUseSourceAsReference === false ? [] : [data.composerSourceItemId]),
                ...(Array.isArray(data.composerReferenceItemIds) ? data.composerReferenceItemIds : [])
            ];
            const sourcePorts = new Map(
                (Array.isArray(data.composerReferenceConnections) ? data.composerReferenceConnections : [])
                    .map(connection => [connection.nodeId, connection.port || 'out'])
            );
            const seen = new Set();
            return sourceIds.map((sourceId, index) => {
                if (!sourceId || seen.has(sourceId)) return null;
                const source = this.items.get(sourceId)?.data;
                if (!source) return null;
                seen.add(sourceId);
                return {
                    connection: {
                        id: `composer-reference-${data.id}-${index}`,
                        kind: 'transient',
                        transient: true,
                        from: { nodeId: source.id, port: sourcePorts.get(source.id) || 'out' },
                        to: { nodeId: data.id, port: 'source' }
                    },
                    source
                };
            }).filter(Boolean);
        }
        const acceptedTypes = data.nodeType === 'image'
            ? new Set(['image'])
            : new Set(['image', 'video', 'file']);
        return (this.graphView?.connections || [])
            .filter(connection => this._isGeneratorInputConnection(data, connection)
                && acceptedTypes.has(this._connectionOutputDataType(connection)))
            .map(connection => {
                const source = this.items.get(connection.from.nodeId)?.data;
                return source ? { connection, source } : null;
            })
            .filter(Boolean);
    }

    _getUpstreamAgentAttachments(nodeId) {
        const data = this.items.get(nodeId)?.data;
        if (!data) return [];
        const itemData = new Map(
            [...this.items].map(([id, entry]) => [id, entry?.data]).filter(([, item]) => item)
        );
        const transientSourceIds = this._opReferenceEntries(data)
            .map(({ source }) => source?.id)
            .filter(Boolean);
        return collectUpstreamMediaAttachments({
            targetNodeId: nodeId,
            items: itemData,
            connections: this.graphView?.connections || [],
            transientSourceIds
        });
    }

    getAgentGenerationContext(nodeId) {
        const data = this.items.get(nodeId)?.data;
        if (!data || !['image', 'video'].includes(data.nodeType)) return null;
        const itemData = new Map(
            [...this.items].map(([id, entry]) => [id, entry?.data]).filter(([, item]) => item)
        );
        const promptContext = collectUpstreamPromptContext({
            targetNodeId: nodeId,
            items: itemData,
            connections: this.graphView?.connections || []
        });
        const resolvedConfig = { ...(data.config || {}) };
        (NODE_TYPES[data.nodeType]?.config || []).forEach(field => {
            if ((resolvedConfig[field.key] === undefined || resolvedConfig[field.key] === '')
                && field.default !== undefined) {
                resolvedConfig[field.key] = field.default;
            }
        });
        const parameters = JSON.parse(JSON.stringify(resolvedConfig));
        delete parameters.prompt;
        return {
            nodeId,
            nodeType: data.nodeType,
            title: data.title || NODE_TYPES[data.nodeType]?.title || '生成节点',
            ...promptContext,
            model: data.config?.model || data.model || '',
            parameters,
            attachments: this._getUpstreamAgentAttachments(nodeId)
        };
    }

    prepareAgentGenerationContext(nodeId) {
        const data = this.items.get(nodeId)?.data;
        if (!data) return null;
        if (data.composerDraft) {
            this._cacheMediaGenerationPromptDraft(data);
            if (!this._materializeMediaComposerDraft(nodeId)) return null;
        }
        return this.getAgentGenerationContext(nodeId);
    }

    _drawOpReferenceStrip(group, data, width) {
        const references = this._opReferenceEntries(data);
        const y = OP_GENERATOR_REFERENCE_TOP;
        const tileSize = 40;
        const gap = 6;
        let x = 12;

        group.add(new Konva.Text({
            x,
            y: y + 13,
            width: 52,
            text: '参考素材',
            fontSize: 10,
            fill: '#8f939b',
            listening: false
        }));
        x += 58;

        const roomForTiles = Math.max(1, Math.floor((width - x - tileSize - 16) / (tileSize + gap)));
        const visibleReferences = references.slice(0, roomForTiles);
        visibleReferences.forEach(({ source }, index) => {
            const tile = new Konva.Group({ x, y, name: 'opReferenceThumbnail' });
            const background = new Konva.Rect({
                width: tileSize,
                height: tileSize,
                fill: '#292b2f',
                stroke: 'rgba(255,255,255,0.14)',
                strokeWidth: 1,
                cornerRadius: 6
            });
            tile.add(background);

            const mediaType = this._getItemMediaType(source);
            const sourceFilePath = this._copyableFilePath(source);
            if (mediaType === 'image' && sourceFilePath) {
                const preview = new Konva.Image({
                    x: 2,
                    y: 2,
                    width: tileSize - 4,
                    height: tileSize - 4,
                    cornerRadius: 4,
                    listening: false
                });
                tile.add(preview);
                const image = new window.Image();
                image.onload = () => {
                    if (!tile.getLayer()) return;
                    const side = Math.max(1, Math.min(image.width, image.height));
                    preview.image(image);
                    preview.crop({
                        x: Math.max(0, (image.width - side) / 2),
                        y: Math.max(0, (image.height - side) / 2),
                        width: side,
                        height: side
                    });
                    tile.getLayer()?.batchDraw();
                };
                image.src = 'local-res://' + encodeURIComponent(sourceFilePath);
            } else {
                tile.add(new Konva.Path({
                    data: NODE_GLYPH_PATHS[mediaType] || NODE_GLYPH_PATHS.document,
                    x: 10,
                    y: 10,
                    scaleX: mediaType === 'video' ? 20 / 24 : 1,
                    scaleY: mediaType === 'video' ? 20 / 24 : 1,
                    stroke: '#a7abb2',
                    strokeWidth: 1.25,
                    listening: false
                }));
            }

            tile.add(new Konva.Text({
                x: tileSize - 15,
                y: 3,
                width: 11,
                height: 11,
                text: String(index + 1),
                align: 'center',
                fontSize: 8,
                fill: '#d9dce1',
                shadowColor: '#000',
                shadowBlur: 3,
                shadowOpacity: 0.7,
                listening: false
            }));
            tile.on('mouseenter', () => {
                background.stroke('rgba(255,255,255,0.32)');
                document.body.style.cursor = 'pointer';
                group.getLayer()?.batchDraw();
            });
            tile.on('mouseleave', () => {
                background.stroke('rgba(255,255,255,0.14)');
                document.body.style.cursor = 'default';
                group.getLayer()?.batchDraw();
            });
            tile.on('mousedown touchstart click tap', event => {
                if (event.evt?.button != null && event.evt.button !== 0) return;
                event.cancelBubble = true;
                event.evt?.preventDefault?.();
                if (event.type === 'click' || event.type === 'tap') this.selectItem(source.id, false);
            });
            group.add(tile);
            x += tileSize + gap;
        });

        if (references.length > visibleReferences.length) {
            const remaining = references.length - visibleReferences.length;
            group.add(new Konva.Text({
                x: Math.max(70, x - tileSize - gap),
                y: y + 14,
                width: tileSize,
                text: `+${remaining}`,
                align: 'center',
                fontSize: 10,
                fill: getThemeColor('canvas-node-text', '#e0e2e5'),
                listening: false
            }));
        }

        const addButton = new Konva.Group({ x, y, name: 'opReferenceAddButton' });
        const addBackground = new Konva.Rect({
            width: tileSize,
            height: tileSize,
            fill: '#292b2f',
            stroke: 'rgba(255,255,255,0.12)',
            strokeWidth: 1,
            cornerRadius: 6
        });
        addButton.add(addBackground, new Konva.Line({
            points: [13, 20, 27, 20, 20, 20, 20, 13, 20, 27],
            stroke: getThemeColor('canvas-node-muted', '#aeb2b9'),
            strokeWidth: 1.5,
            lineCap: 'round',
            listening: false
        }));
        addButton.on('mouseenter', () => {
            addBackground.fill('#34363b');
            addBackground.stroke('rgba(255,255,255,0.24)');
            document.body.style.cursor = 'pointer';
            group.getLayer()?.batchDraw();
        });
        addButton.on('mouseleave', () => {
            addBackground.fill('#292b2f');
            addBackground.stroke('rgba(255,255,255,0.12)');
            document.body.style.cursor = 'default';
            group.getLayer()?.batchDraw();
        });
        addButton.on('mousedown touchstart click tap', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            if (event.type === 'click' || event.type === 'tap') this.beginNodeReferencePick(data.id);
        });
        group.add(addButton);
    }

    _drawGeneratorPlaceholder(group, data, width, height) {
        group.getAttr('generatorAnimation')?.stop?.();
        group.setAttr('generatorAnimation', null);
        const results = ensureGeneratorResultEntries(data);
        const retained = (group.getAttr('generatorVideoPreviews') || []).filter(entry => {
            const result = results[entry.isPrimary ? 0 : 1];
            const source = this._generatorPreviewSource(result);
            return data.nodeType === 'video' && entry.source === source;
        });
        retained.forEach(entry => {
            entry.preview.remove();
            entry.controls?.remove();
        });
        this._disposeGeneratorPreviewMedia(group, retained);
        group.off('.generatorStack');
        group.destroyChildren();

        const status = data.runStatus || 'idle';
        const recoveryTask = this.generationTaskStates.get(data.id) || null;
        const isRecovering = isGenerationRecoveryActive(recoveryTask);
        const resultCount = results.length;
        const isRecoverable = (!isGenerationFailureConfirmed(recoveryTask) || Boolean(recoveryTask?.filePath))
            && (['disconnected', 'failed', 'canceled'].includes(recoveryTask?.status)
                || (recoveryTask?.status === 'success' && !resultCount && canRecoverGenerationTask(recoveryTask)));
        const isBusy = recoveryTask ? recoveryTask.status === 'running'
            : status === STATUS.QUEUED || status === STATUS.RUNNING;
        const stroke = isRecoverable
            ? 'rgba(221, 166, 90, 0.72)'
            : status === STATUS.ERROR && !isRecovering
                ? OP_STATUS_COLORS.error
            : getThemeColor('canvas-node-border', 'rgba(255, 255, 255, 0.24)');
        const isBranched = data.nodeType === 'image'
            && resultCount > 1
            && getGeneratorResultLayout(data) === 'branched';

        if (resultCount > 1 && !isBranched) {
            const collapsedOffset = 7;
            const expandedOffset = Math.min(64, Math.max(40, Math.round(width * 0.18)));
            const nextCard = new Konva.Group({
                x: collapsedOffset,
                y: collapsedOffset,
                name: 'generatorStackNext'
            });
            nextCard.add(new Konva.Rect({
                width,
                height,
                fill: getThemeColor('canvas-node-bg-subtle', '#17181a'),
                stroke: getThemeColor('canvas-node-border', 'rgba(255, 255, 255, 0.14)'),
                strokeWidth: 1,
                cornerRadius: 8
            }));
            this._addGeneratorResultPreview(group, nextCard, data, results[1], width, height);
            nextCard.on('mouseenter.generatorStack', () => {
                document.body.style.cursor = 'pointer';
            });
            nextCard.on('mousedown.generatorStack touchstart.generatorStack click.generatorStack tap.generatorStack', event => {
                if (event.evt?.button != null && event.evt.button !== 0) return;
                event.cancelBubble = true;
                event.evt?.preventDefault?.();
                if (event.type !== 'click' && event.type !== 'tap') return;
                rotateGeneratorResults(data);
                this.refreshOpNode(data.id);
                this.emit('change');
            });
            group.add(nextCard);
            group.on('mouseenter.generatorStack', () => {
                nextCard.to({
                    x: expandedOffset,
                    y: 5,
                    duration: 0.16,
                    easing: Konva.Easings.EaseOut
                });
            });
            group.on('mouseleave.generatorStack', () => {
                nextCard.to({
                    x: collapsedOffset,
                    y: collapsedOffset,
                    duration: 0.14,
                    easing: Konva.Easings.EaseInOut
                });
            });
        } else if (isBranched) {
            results.slice(1).forEach((result, offset) => {
                const resultIndex = offset + 1;
                const card = new Konva.Group({
                    x: resultIndex * (width + GENERATOR_BRANCH_GAP),
                    name: 'generatorBranchResult'
                });
                card.add(new Konva.Rect({
                    width,
                    height,
                    fill: getThemeColor('canvas-node-bg-subtle', '#17181a'),
                    stroke: getThemeColor('canvas-node-border', 'rgba(255, 255, 255, 0.16)'),
                    strokeWidth: 1,
                    cornerRadius: 8
                }));
                this._addGeneratorResultPreview(group, card, data, result, width, height);
                card.on('mouseenter.generatorStack', () => {
                    document.body.style.cursor = 'pointer';
                });
                card.on('mouseleave.generatorStack', () => {
                    document.body.style.cursor = 'default';
                });
                card.on('mousedown.generatorStack touchstart.generatorStack click.generatorStack tap.generatorStack', event => {
                    if (event.evt?.button != null && event.evt.button !== 0) return;
                    event.cancelBubble = true;
                    event.evt?.preventDefault?.();
                    if (event.type !== 'click' && event.type !== 'tap') return;
                    promoteGeneratorResult(data, resultIndex);
                    this.refreshOpNode(data.id);
                    this.emit('change');
                });
                group.add(card);
            });
        }

        const background = new Konva.Rect({
            name: results[0] ? 'generatorResultBackground' : 'displayNode',
            width,
            height,
            fill: getThemeColor('canvas-node-bg', '#202123'),
            stroke,
            strokeWidth: status === STATUS.ERROR && !isRecovering ? 1.5 : 1,
            cornerRadius: 8
        });
        group.add(background);

        if (results[0]) {
            this._addGeneratorResultPreview(group, group, data, results[0], width, height, 'generatorResultPreview');
        } else if (!(isBusy && data.nodeType === 'video')) {
            const glyph = NODE_GLYPH_PATHS[data.nodeType] || NODE_GLYPH_PATHS.image;
            group.add(new Konva.Path({
                name: 'generatorPlaceholderGlyph',
                data: glyph,
                x: width / 2 - 22,
                y: height / 2 - 22,
                scaleX: data.nodeType === 'video' ? 44 / 24 : 2.2,
                scaleY: data.nodeType === 'video' ? 44 / 24 : 2.2,
                stroke: getThemeColor('canvas-node-muted', '#696c71'),
                strokeWidth: 1.8,
                lineCap: 'round',
                lineJoin: 'round',
                listening: false
            }));
        }

        if (isBusy) {
            const sweepWidth = Math.max(72, Math.round(width * 0.34));
            const sweep = new Konva.Rect({
                x: -sweepWidth,
                width: sweepWidth,
                height,
                fillLinearGradientStartPoint: { x: 0, y: 0 },
                fillLinearGradientEndPoint: { x: sweepWidth, y: 0 },
                fillLinearGradientColorStops: [
                    0, 'rgba(255,255,255,0)',
                    0.5, 'rgba(255,255,255,0.15)',
                    1, 'rgba(255,255,255,0)'
                ],
                listening: false
            });
            const clip = new Konva.Group({
                clipX: 1,
                clipY: 1,
                clipWidth: Math.max(1, width - 2),
                clipHeight: Math.max(1, height - 2),
                listening: false
            });
            clip.add(sweep);
            group.add(clip);
            if (!(Number(data.runStartedAt) > 0)) {
                data.runStartedAt = Date.parse(recoveryTask?.createdAt || '') || Date.now();
            }
            const updateElapsed = data.nodeType === 'video'
                ? this._addGenerationElapsedLabel(group, width, height, data.runStartedAt,
                    () => this.generationTaskStates.get(data.id))
                : null;
            const animation = new Konva.Animation(frame => {
                const progress = ((frame?.time || 0) % 1500) / 1500;
                sweep.x(-sweepWidth + (width + sweepWidth) * progress);
                updateElapsed?.();
            }, this.layer);
            group.setAttr('generatorAnimation', animation);
            animation.start();
            this._addGenerationCancelControl(group, {
                x: Math.max(8, width - 58),
                y: 8,
                onCancel: () => isRecovering
                    ? this.options.cancelGenerationTask?.(recoveryTask.id)
                    : this._cancelRunningGenerator(data.id)
            });
        }

        if (status === STATUS.ERROR && !isRecovering && recoveryTask?.status !== 'success' && data.runError) {
            group.add(new Konva.Rect({
                x: 8,
                y: height - 44,
                width: width - 16,
                height: 36,
                fill: 'rgba(31, 15, 16, 0.9)',
                cornerRadius: 5,
                listening: false
            }), new Konva.Text({
                x: 14,
                y: height - 36,
                width: width - 28,
                height: 24,
                text: data.runError,
                fontSize: 10,
                lineHeight: 1.25,
                fill: '#d99a94',
                ellipsis: true,
                wrap: 'word',
                listening: false
            }));
        }

        if (isRecoverable && (recoveryTask.status === 'failed' || canRecoverGenerationTask(recoveryTask))) {
            this._addGenerationRecoveryControl(group, data, recoveryTask, width, height);
        }

        if (resultCount > 1) {
            if (data.nodeType === 'image') this._addGeneratorResultLayoutToggle(group, data, width);
            group.add(new Konva.Text({
                name: 'generatorStackPosition',
                x: Math.max(0, width - 72),
                y: -24,
                width: 72,
                height: 18,
                text: `${Number(data.resultStackPosition || 0) + 1}/${resultCount}`,
                align: 'right',
                fontFamily: 'Segoe UI, sans-serif',
                fontSize: 11,
                fill: getThemeColor('canvas-node-muted', '#aeb1b7'),
                listening: false
            }));
        }

        this._syncExternalNodeTitle(group, data, data.nodeType);
    }

    _addGenerationRecoveryControl(group, data, task, width, height) {
        const controlWidth = Math.min(132, Math.max(108, width - 32));
        const controlHeight = 40;
        const control = new Konva.Group({
            x: (width - controlWidth) / 2,
            y: Math.max(14, (height - controlHeight) / 2),
            name: 'generationRecoveryControl',
            listening: true
        });
        const background = new Konva.Rect({
            width: controlWidth,
            height: controlHeight,
            fill: 'rgba(39, 40, 43, 0.96)',
            stroke: 'rgba(221, 166, 90, 0.62)',
            strokeWidth: 1,
            cornerRadius: 6,
            shadowColor: 'rgba(0, 0, 0, 0.42)',
            shadowBlur: 12,
            shadowOffsetY: 3,
            shadowOpacity: 0.6
        });
        const icon = new Konva.Path({
            x: 12,
            y: 10,
            data: 'M16.5 6.5V11H12 M7.1 7.2A6 6 0 1 1 6.2 15',
            stroke: '#d8ad72',
            strokeWidth: 1.8,
            lineCap: 'round',
            lineJoin: 'round',
            listening: false
        });
        const taskCanRecover = canRecoverGenerationTask(task);
        const isPromptModerationRecovery = task?.status === 'failed'
            && task?.params?.syncStage === 'prompt_moderation_failed'
            && taskCanRecover;
        const isDownloadRecovery = Boolean(task?.filePath)
            || (['ready', 'download', 'downloading'].includes(task?.params?.syncStage) && taskCanRecover);
        const isRetry = task?.status === 'failed' && !taskCanRecover && !isPromptModerationRecovery;
        const label = new Konva.Text({
            x: 38,
            y: 8,
            width: controlWidth - 46,
            text: isDownloadRecovery ? '继续下载' : (isRetry ? '重新生成' : '继续恢复'),
            fontSize: 12,
            fontStyle: 'bold',
            fill: '#e5e5e7',
            listening: false
        });
        const hint = new Konva.Text({
            x: 38,
            y: 24,
            width: controlWidth - 46,
            text: isDownloadRecovery ? '恢复到原节点' : (isRetry ? '使用原参数' : '使用原任务 ID'),
            fontSize: 8,
            fill: '#999ca2',
            listening: false
        });
        control.add(background, icon, label, hint);
        control.on('mouseenter', () => {
            background.fill('rgba(63, 52, 39, 0.98)');
            background.stroke('rgba(231, 182, 113, 0.9)');
            document.body.style.cursor = 'pointer';
            this._showCanvasStatus(isDownloadRecovery
                ? '恢复已完成的产物，不会重复提交'
                : (isRetry
                    ? '使用原参数重新提交，并恢复到当前节点'
                    : '从服务器继续原任务，不会重复提交'));
            group.getLayer()?.batchDraw();
        });
        control.on('mouseleave', () => {
            background.fill('rgba(39, 40, 43, 0.96)');
            background.stroke('rgba(221, 166, 90, 0.62)');
            document.body.style.cursor = 'default';
            group.getLayer()?.batchDraw();
        });
        control.on('mousedown touchstart click tap', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            if (!['click', 'tap'].includes(event.type) || control.getAttr('recoveryRequested')) return;
            control.setAttr('recoveryRequested', true);
            void this._retryDisconnectedGeneration(data.id, task.id);
        });
        group.add(control);
        control.moveToTop();
    }

    setGenerationTaskStates(tasks = []) {
        this.generationTasksById = new Map((Array.isArray(tasks) ? tasks : []).map(task => [task.id, task]));
        const previousNodeIds = new Set(this.generationTaskStates.keys());
        const next = new Map();
        const resolvedNodeIds = new Set();
        (Array.isArray(tasks) ? tasks : []).forEach(task => {
            const nodeId = String(task?.params?.nodeId || '').trim();
            if (!nodeId || resolvedNodeIds.has(nodeId)) return;
            resolvedNodeIds.add(nodeId);
            const relevant = ['image', 'video'].includes(task?.kind)
                && ['failed', 'disconnected', 'canceled', 'running', 'success'].includes(task?.status);
            if (!relevant) return;
            next.set(nodeId, task);
        });
        this.generationTaskStates = next;
        const previousSignatures = this._generationTaskVisualSignatures || new Map();
        const nextSignatures = new Map([...next].map(([id, task]) => [id, JSON.stringify([
            task.id, task.status, task.taskId, task.filePath, task.errorCode, task.confirmedFailure,
            task.createdAt, task.params?.syncStage, task.params?.recoveryStartedAt, generationTransferLabel(task)
        ])]));
        this._generationTaskVisualSignatures = nextSignatures;
        new Set([...previousNodeIds, ...next.keys()]).forEach(nodeId => {
            if (previousSignatures.get(nodeId) === nextSignatures.get(nodeId)) return;
            const data = this.items.get(nodeId)?.data;
            if (data?.kind === 'op' && ['image', 'video'].includes(data.nodeType)) {
                this.refreshOpNode(nodeId);
            }
        });
    }

    async _retryDisconnectedGeneration(nodeId, taskId) {
        if (!this.items.has(nodeId) || !taskId) return false;
        try {
            await this.options.retryGenerationTask?.(taskId, { restoreOnOriginalNode: true });
            return true;
        } catch (error) {
            this._showCanvasStatus(`重新连接失败：${error?.message || String(error)}`, 0, 'error');
            this.refreshOpNode(nodeId);
            return false;
        }
    }

    _addGeneratorResultLayoutToggle(group, data, width) {
        const current = getGeneratorResultLayout(data);
        const controlWidth = 102;
        const controlHeight = 20;
        const segmentWidth = controlWidth / 3;
        const control = new Konva.Group({
            name: 'generatorResultLayoutToggle',
            x: Math.max(76, width - 182),
            y: -26
        });
        control.add(new Konva.Rect({
            width: controlWidth,
            height: controlHeight,
            fill: 'rgba(24, 26, 30, 0.96)',
            stroke: 'rgba(255, 255, 255, 0.16)',
            strokeWidth: 1,
            cornerRadius: 5,
            shadowColor: '#000000',
            shadowBlur: 6,
            shadowOpacity: 0.24
        }));

        [
            { mode: 'branched', label: '分支' },
            { mode: 'collapsed', label: '收束' },
            { action: 'split', label: '拆开' }
        ].forEach((option, index) => {
            const selected = Boolean(option.mode) && current === option.mode;
            const button = new Konva.Group({ x: index * segmentWidth });
            const background = new Konva.Rect({
                width: segmentWidth,
                height: controlHeight,
                fill: selected ? 'rgba(105, 109, 118, 0.72)' : 'rgba(0, 0, 0, 0)',
                cornerRadius: 4
            });
            button.add(background, new Konva.Text({
                width: segmentWidth,
                height: controlHeight,
                text: option.label,
                align: 'center',
                verticalAlign: 'middle',
                fontFamily: 'Microsoft YaHei UI, Segoe UI, sans-serif',
                fontSize: 10,
                fill: selected ? '#f0f1f3' : '#a8abb1',
                listening: false
            }));
            button.on('mouseenter.generatorStack', () => {
                document.body.style.cursor = 'pointer';
                if (!selected) background.fill('rgba(255, 255, 255, 0.08)');
                group.getLayer()?.batchDraw();
            });
            button.on('mouseleave.generatorStack', () => {
                document.body.style.cursor = 'default';
                if (!selected) background.fill('rgba(0, 0, 0, 0)');
                group.getLayer()?.batchDraw();
            });
            button.on('mousedown.generatorStack touchstart.generatorStack click.generatorStack tap.generatorStack', event => {
                if (event.evt?.button != null && event.evt.button !== 0) return;
                event.cancelBubble = true;
                event.evt?.preventDefault?.();
                if (event.type !== 'click' && event.type !== 'tap') return;
                if (option.action === 'split') {
                    void this._splitGeneratorResults(data.id);
                    return;
                }
                if (!setGeneratorResultLayout(data, option.mode)) return;
                this.refreshOpNode(data.id);
                this._scheduleSelectionToolbarSync();
                this.emit('change');
            });
            control.add(button);
        });
        group.add(control);
    }

    async _splitGeneratorResults(nodeId) {
        const entry = this.items.get(nodeId);
        const source = entry?.data;
        if (!entry?.group || source?.kind !== 'op' || source.nodeType !== 'image') return [];

        const results = getGeneratorResultEntries(source)
            .map(result => ({
                ...result,
                filePath: resolveCanvasFilePath(result.filePath || result.item?.filePath || '')
            }))
            .filter(result => result.filePath);
        if (results.length < 2) {
            this._showCanvasStatus('没有可拆开的本地图片结果', 2800);
            return [];
        }
        const retainedResult = results[0];
        const branchResults = results.slice(1);
        const stackPosition = Number(source.resultStackPosition) || 0;

        this._splittingGeneratorResultIds ||= new Set();
        if (this._splittingGeneratorResultIds.has(nodeId)) return [];
        this._splittingGeneratorResultIds.add(nodeId);

        const positions = getGeneratorSplitPositions({
            x: entry.group.x(),
            y: entry.group.y(),
            width: source.width,
            height: source.height
        }, branchResults.length);
        const referenceEntries = this._opReferenceEntries(source).map(({ source: reference }) => ({
            itemId: reference.id,
            filePath: reference.filePath || ''
        }));
        const recordedGeneration = getGenerationRecord(source);
        const generationBase = {
            nodeType: 'image',
            ...(recordedGeneration ? JSON.parse(JSON.stringify(recordedGeneration)) : {}),
            title: recordedGeneration?.title || source.title || '图片生成',
            prompt: recordedGeneration?.prompt || source.config?.prompt || '',
            config: JSON.parse(JSON.stringify(recordedGeneration?.config || source.config || {})),
            model: recordedGeneration?.model || source.model || source.config?.model || '',
            references: recordedGeneration?.references?.length
                ? JSON.parse(JSON.stringify(recordedGeneration.references))
                : referenceEntries,
            generatedAt: Number(recordedGeneration?.generatedAt) || Date.now(),
            splitFromStack: true,
            sourceNodeId: source.id,
            batchSize: results.length
        };
        const created = [];
        const candidateIndexAt = (result, offset) => {
            const fallback = ((stackPosition + offset) % results.length) + 1;
            const candidateIndex = Number(result?.item?.candidateIndex);
            return Number.isFinite(candidateIndex) && candidateIndex > 0 ? candidateIndex : fallback;
        };

        try {
            for (let index = 0; index < branchResults.length; index += 1) {
                const result = branchResults[index];
                const position = positions[index];
                const resultItem = result.item && typeof result.item === 'object' ? result.item : {};
                const candidateIndex = candidateIndexAt(result, index + 1);
                const child = {
                    ...resultItem,
                    id: `split-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    kind: 'media',
                    mediaType: 'image',
                    filePath: result.filePath,
                    x: position.x,
                    y: position.y,
                    width: position.width,
                    height: position.height,
                    addedAt: Date.now(),
                    fromNodeId: source.id,
                    generation: {
                        ...generationBase,
                        batchIndex: Math.max(0, Number(candidateIndex) - 1),
                        candidateIndex
                    }
                };
                await this._createCard(child);
                this.storeData.items.push(child);
                created.push(child);
            }

            created.forEach(child => {
                this._connectResultHistory(source, { image: child.filePath }, child.id);
            });

            const retainedItem = retainedResult.item && typeof retainedResult.item === 'object'
                ? retainedResult.item
                : {};
            const retainedCandidateIndex = candidateIndexAt(retainedResult, 0);
            const retained = await this._convertImageGeneratorToMedia(source, {
                image: retainedResult.filePath,
                _resultFilePath: retainedResult.filePath,
                _resultMediaType: 'image',
                _candidateIndex: retainedCandidateIndex,
                _resultItem: {
                    ...retainedItem,
                    candidateIndex: retainedCandidateIndex
                },
                _generation: {
                    ...generationBase,
                    batchIndex: retainedCandidateIndex - 1,
                    candidateIndex: retainedCandidateIndex
                }
            }, retainedResult.filePath);
            if (!retained) throw new Error('当前首图无法替换图片生成节点');

            this.selectItems([retained.id, ...created.map(child => child.id)]);
            this.graphView?.sync();
            this._scheduleCullCheck();
            this.emit('change');
            this._showCanvasStatus(`当前首图已替换生成节点，并拆出 ${created.length} 张预选分支`, 3200);
            return created;
        } catch (error) {
            const createdIds = new Set(created.map(child => child.id));
            created.forEach(child => {
                const item = this.items.get(child.id);
                this.graphView?.removeNode(child.id);
                this.selectedItems.delete(child.id);
                if (!item) return;
                this._unloadContent(item);
                item.group.destroy();
                this.items.delete(child.id);
            });
            for (let index = this.storeData.items.length - 1; index >= 0; index -= 1) {
                if (createdIds.has(this.storeData.items[index]?.id)) this.storeData.items.splice(index, 1);
            }
            this._refreshCanvasBoundary();
            this.graphView?.sync();
            if (created.length) this.emit('change');
            this._showCanvasStatus(`拆开失败：${error?.message || error}`, 0, 'error');
            return [];
        } finally {
            this._splittingGeneratorResultIds.delete(nodeId);
        }
    }

    _generatorPreviewSource(result) {
        return result?.filePath
            ? `local-res://${encodeURIComponent(resolveCanvasFilePath(result.filePath))}`
            : result?.url || '';
    }

    _addGeneratorResultPreview(ownerGroup, parent, data, result, width, height, name = '') {
        const source = this._generatorPreviewSource(result);
        if (!source) return null;

        const isPrimary = parent === ownerGroup && name === 'generatorResultPreview';
        const retained = (ownerGroup.getAttr('generatorVideoPreviews') || []).find(entry =>
            entry.source === source && entry.isPrimary === isPrimary && !entry.preview.getParent());
        if (retained) {
            retained.preview.size({ width, height });
            parent.add(retained.preview);
            this._coverGeneratorPreview(retained.preview, retained.video.videoWidth, retained.video.videoHeight, width, height);
            if (isPrimary) this._styleMediaSurface(data, retained.preview);
            if (retained.controls) {
                ownerGroup.add(retained.controls);
                this._layoutVideoControlGroup(retained.controls, width, height);
            }
            return retained.preview;
        }
        const preview = new Konva.Image({
            name: isPrimary ? `${name} displayNode` : name,
            width,
            height,
            cornerRadius: 8,
            listening: isPrimary
        });
        if (isPrimary) this._styleMediaSurface(data, preview);
        parent.add(preview);

        if (data.nodeType === 'video') {
            const video = document.createElement('video');
            video.preload = isPrimary ? 'auto' : 'metadata';
            video.muted = isPrimary
                ? ownerGroup.getAttr('generatorVideoMuted') !== false
                : true;
            video.loop = isPrimary;
            video.playsInline = true;
            video.style.display = 'none';
            if (isPrimary) document.body.appendChild(video);
            const drawFrame = () => {
                if (!ownerGroup.getLayer() || !preview.getParent() || video.readyState < 2 || video.seeking) return;
                preview.image(video);
                this._coverGeneratorPreview(preview, video.videoWidth, video.videoHeight, preview.width(), preview.height());
                if (isPrimary) this._syncGeneratorProductAspect(ownerGroup, data, video.videoWidth, video.videoHeight);
                ownerGroup.getLayer()?.batchDraw();
            };
            video.addEventListener('loadeddata', () => {
                if (Number.isFinite(video.duration) && video.duration > 0.12) {
                    try { video.currentTime = Math.min(0.12, video.duration / 2); } catch (_) { drawFrame(); }
                } else {
                    drawFrame();
                }
            }, { once: true });
            video.addEventListener('seeked', drawFrame, { once: true });
            video.src = source;
            const videos = ownerGroup.getAttr('generatorPreviewVideos') || [];
            videos.push(video);
            ownerGroup.setAttr('generatorPreviewVideos', videos);
            if (isPrimary) this._addGeneratorVideoControls(ownerGroup, data, preview, video, width, height);
            const previews = ownerGroup.getAttr('generatorVideoPreviews') || [];
            previews.push({ source, isPrimary, preview, video,
                controls: isPrimary ? ownerGroup.findOne('.generatorVideoControls') : null });
            ownerGroup.setAttr('generatorVideoPreviews', previews);
        } else {
            const image = new window.Image();
            image.onload = () => {
                if (!ownerGroup.getLayer()) return;
                if (isPrimary && this._syncGeneratorProductAspect(
                    ownerGroup,
                    data,
                    image.naturalWidth || image.width,
                    image.naturalHeight || image.height
                )) return;
                preview.image(image);
                this._coverGeneratorPreview(preview, image.naturalWidth || image.width, image.naturalHeight || image.height, width, height);
                ownerGroup.getLayer()?.batchDraw();
            };
            image.src = source;
        }
        return preview;
    }

    _syncGeneratorProductAspect(group, data, mediaWidth, mediaHeight) {
        const sourceWidth = Number(mediaWidth) || 0;
        const sourceHeight = Number(mediaHeight) || 0;
        const displayWidth = Number(data?.width) || 0;
        if (!group?.getLayer() || sourceWidth <= 0 || sourceHeight <= 0 || displayWidth <= 0) return false;
        const targetHeight = Math.max(48, displayWidth * sourceHeight / sourceWidth);
        if (Math.abs(targetHeight - Number(data.height || 0)) < 0.75) return false;
        data.height = targetHeight;
        requestAnimationFrame(() => {
            const entry = this.items.get(data.id);
            if (!entry || entry.group !== group || !this._isInteractiveMediaProduct(data)) return;
            this.refreshOpNode(data.id);
            this.graphView?.scheduleSync(data.id);
            this._syncImageTransformer();
            this._scheduleSelectionToolbarSync();
            this.emit('change');
        });
        return true;
    }

    _disposeGeneratorPreviewMedia(group, retained = []) {
        if (!group) return;
        group.getAttr('generatorAnimation')?.stop?.();
        group.setAttr('generatorAnimation', null);
        if (!retained.some(entry => entry.isPrimary)) {
            group.getAttr('generatorVideoAnimation')?.stop?.();
            group.setAttr('generatorVideoAnimation', null);
        }
        const videos = group.getAttr('generatorPreviewVideos') || [];
        const retainedVideos = retained.map(entry => entry.video);
        videos.filter(video => !retainedVideos.includes(video)).forEach(video => this._disposeVideoElement(video));
        group.setAttr('generatorPreviewVideos', retainedVideos);
        group.setAttr('generatorVideoPreviews', retained);
    }

    _addGeneratorVideoControls(group, data, preview, video, width, height) {
        const controls = new Konva.Group({
            name: 'videoControls generatorVideoControls',
            x: 0,
            y: height - VIDEO_CONTROL_HEIGHT,
            opacity: 1,
            listening: true
        });
        const controlBackground = new Konva.Rect({
            name: 'videoControlBg',
            width,
            height: VIDEO_CONTROL_HEIGHT,
            fill: 'rgba(0,0,0,0.52)',
            visible: false
        });
        const playPauseIcon = this._createVideoPlayPauseGlyph(false);
        const volumeIcon = this._createVideoVolumeGlyph(video.muted);
        volumeIcon.x(VIDEO_CONTROL_BUTTON_WIDTH * 1.5);
        const playPauseHotspot = new Konva.Rect({
            name: 'videoControlHotspot videoPlayPauseHotspot',
            width: VIDEO_CONTROL_BUTTON_WIDTH,
            height: VIDEO_CONTROL_HEIGHT,
            fill: 'transparent'
        });
        const volumeHotspot = new Konva.Rect({
            name: 'videoControlHotspot videoVolumeHotspot',
            x: VIDEO_CONTROL_BUTTON_WIDTH,
            width: VIDEO_CONTROL_BUTTON_WIDTH,
            height: VIDEO_CONTROL_HEIGHT,
            fill: 'transparent'
        });
        const progressBackground = new Konva.Rect({
            name: 'videoProgressBg',
            x: VIDEO_CONTROL_PROGRESS_X,
            y: 12,
            width: Math.max(0, width - VIDEO_CONTROL_PROGRESS_X - VIDEO_CONTROL_PROGRESS_RIGHT_PADDING),
            height: 4,
            fill: '#555',
            cornerRadius: 2,
            visible: false
        });
        const progressForeground = new Konva.Rect({
            name: 'videoProgressFg',
            x: VIDEO_CONTROL_PROGRESS_X,
            y: 12,
            width: 0,
            height: 4,
            fill: '#b9bcc2',
            cornerRadius: 2,
            visible: false
        });
        const progressHotspot = new Konva.Rect({
            name: 'videoProgressHotspot',
            x: VIDEO_CONTROL_PROGRESS_X,
            width: Math.max(0, width - VIDEO_CONTROL_PROGRESS_X - VIDEO_CONTROL_PROGRESS_RIGHT_PADDING),
            height: VIDEO_CONTROL_HEIGHT,
            fill: 'transparent',
            visible: false
        });
        controls.add(
            controlBackground,
            progressBackground,
            progressForeground,
            playPauseIcon,
            volumeIcon,
            playPauseHotspot,
            volumeHotspot,
            progressHotspot
        );
        group.add(controls);
        this._layoutVideoControlGroup(controls, width, height);

        const revealTimeline = () => {
            controlBackground.visible(true);
            progressBackground.visible(true);
            progressForeground.visible(true);
            progressHotspot.visible(true);
        };
        const animation = new Konva.Animation(() => {
            if (!video.paused && Number.isFinite(video.duration) && video.duration > 0) {
                progressForeground.width((video.currentTime / video.duration) * progressBackground.width());
            }
        }, group.getLayer() || this.layer);
        group.setAttr('generatorVideoAnimation', animation);

        const play = () => {
            revealTimeline();
            return video.play().then(() => {
                animation.start();
                this._setVideoPlayPauseGlyph(playPauseIcon, true);
                group.getLayer()?.batchDraw();
            }).catch(error => {
                console.warn('[Canvas] 生成视频播放失败:', error);
            });
        };
        const stopControlEvent = event => {
            event.cancelBubble = true;
            event.evt?.stopPropagation?.();
        };
        const currentItem = () => this.items.get(data.id) || { group, data };
        playPauseHotspot.on('mousedown touchstart', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            if (this._pickMediaReferenceFromControl(currentItem(), event)) return;
            stopControlEvent(event);
            if (video.paused) {
                void play();
            } else {
                video.pause();
                animation.stop();
                this._setVideoPlayPauseGlyph(playPauseIcon, false);
                group.getLayer()?.batchDraw();
            }
        });
        playPauseHotspot.on('click tap', stopControlEvent);
        volumeHotspot.on('mousedown touchstart', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            if (this._pickMediaReferenceFromControl(currentItem(), event)) return;
            stopControlEvent(event);
            video.muted = !video.muted;
            group.setAttr('generatorVideoMuted', video.muted);
            this._setVideoVolumeGlyph(volumeIcon, video.muted);
            group.getLayer()?.batchDraw();
        });
        volumeHotspot.on('click tap', stopControlEvent);
        progressHotspot.on('mousedown touchstart', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            if (this._pickMediaReferenceFromControl(currentItem(), event)) return;
            stopControlEvent(event);
            if (!Number.isFinite(video.duration) || video.duration <= 0) return;
            const pointerX = group.getRelativePointerPosition()?.x;
            if (!Number.isFinite(pointerX)) return;
            const percent = Math.max(0, Math.min(
                1,
                (pointerX - progressHotspot.x()) / Math.max(1, progressHotspot.width())
            ));
            video.currentTime = video.duration * percent;
            progressForeground.width(percent * progressBackground.width());
            group.getLayer()?.batchDraw();
        });
        progressHotspot.on('click tap', stopControlEvent);
        video.addEventListener('pause', () => {
            animation.stop();
            this._setVideoPlayPauseGlyph(playPauseIcon, false);
            group.getLayer()?.batchDraw();
        });
        video.addEventListener('timeupdate', () => {
            if (!Number.isFinite(video.duration) || video.duration <= 0) return;
            progressForeground.width((video.currentTime / video.duration) * progressBackground.width());
            if (video.readyState >= 2 && !video.seeking && preview.image() !== video) preview.image(video);
            group.getLayer()?.batchDraw();
        });
    }

    _coverGeneratorPreview(preview, mediaWidth, mediaHeight, boxWidth, boxHeight) {
        const sourceWidth = Math.max(1, Number(mediaWidth) || boxWidth);
        const sourceHeight = Math.max(1, Number(mediaHeight) || boxHeight);
        const sourceRatio = sourceWidth / sourceHeight;
        const boxRatio = boxWidth / boxHeight;
        if (sourceRatio > boxRatio) {
            const cropWidth = sourceHeight * boxRatio;
            preview.crop({ x: (sourceWidth - cropWidth) / 2, y: 0, width: cropWidth, height: sourceHeight });
        } else {
            const cropHeight = sourceWidth / boxRatio;
            preview.crop({ x: 0, y: (sourceHeight - cropHeight) / 2, width: sourceWidth, height: cropHeight });
        }
    }

    _drawOpNode(group, data, width, height) {
        const def = NODE_TYPES[data.nodeType] || {};
        const status = data.runStatus || 'idle';
        const isGenerator = data.nodeType === 'image' || data.nodeType === 'video';

        if (isGenerator) {
            this._drawGeneratorPlaceholder(group, data, width, height);
            return;
        }

        group.destroyChildren();
        this._syncExternalNodeTitle(group, data, data.nodeType);

        group.add(new Konva.Rect({
            name: 'displayNode',
            width,
            height,
            fill: getThemeColor('canvas-node-bg', '#202123'),
            stroke: status === 'error' ? OP_STATUS_COLORS.error : getThemeColor('canvas-node-border', 'rgba(255,255,255,0.13)'),
            strokeWidth: status === 'error' ? 1.5 : 1,
            cornerRadius: 8
        }));

        const promptField = data.nodeType === 'text' ? 'text' : 'prompt';
        const isPromptNode = ['text', 'image', 'video'].includes(data.nodeType);
        const prompt = isPromptNode ? String(data.config?.[promptField] || '') : '';
        const footerY = data.nodeType === 'text' ? height : height - OP_NODE_FOOTER_HEIGHT;

        if (isPromptNode) {
            let actionX = 12;
            if (data.nodeType === 'image' || data.nodeType === 'video') {
                actionX += this._addOpToolbarAction(group, {
                    x: actionX,
                    label: '预设',
                    onClick: event => this._showOpPromptPresetMenu(data.id, event)
                });
            }
            actionX += this._addOpToolbarAction(group, {
                x: actionX,
                label: '优化',
                onClick: () => this._tidyOpPrompt(data.id)
            });
            if (data.nodeType === 'text') {
                this._addOpToolbarAction(group, {
                    x: actionX,
                    label: this._visualExtractingNodeIds.has(data.id) ? '提取中' : '画面提取',
                    onClick: () => this._extractVisualPrompt(data.id)
                });
            }
            if (data.nodeType === 'image' || data.nodeType === 'video') {
                this._addOpToolbarAction(group, {
                    x: actionX,
                    label: '参考',
                    onClick: () => this.beginNodeReferencePick(data.id)
                });
            }

            if (data.nodeType === 'image') this._drawOpReferenceStrip(group, data, width);

            if (data.nodeType !== 'text') {
                const promptY = this._opPromptTop(data);
                const promptHeight = Math.max(44, footerY - promptY - 8);
                const promptHit = new Konva.Rect({
                    name: 'opPromptEditorHit',
                    x: 10,
                    y: promptY - 3,
                    width: width - 20,
                    height: promptHeight + 4,
                    fill: 'rgba(255,255,255,0.001)',
                    cornerRadius: 5
                });
                const promptText = new Konva.Text({
                    name: 'opPromptText',
                    x: 16,
                    y: promptY + 4,
                    width: width - 32,
                    height: promptHeight - 8,
                    text: data.runError || prompt || '点击输入提示词…',
                    fontFamily: 'Segoe UI, sans-serif',
                    fontSize: 13,
                    lineHeight: 1.5,
                    fill: data.runError ? '#d36a72' : (prompt
                        ? getThemeColor('canvas-node-text', '#d9dade')
                        : getThemeColor('canvas-node-muted', '#74777d')),
                    ellipsis: true,
                    wrap: 'word',
                    listening: false
                });
                promptHit.on('mouseenter', () => {
                    promptHit.fill('rgba(255,255,255,0.025)');
                    document.body.style.cursor = 'text';
                    group.getLayer()?.batchDraw();
                });
                promptHit.on('mouseleave', () => {
                    promptHit.fill('rgba(255,255,255,0.001)');
                    document.body.style.cursor = 'default';
                    group.getLayer()?.batchDraw();
                });
                promptHit.on('mousedown touchstart click tap dblclick dbltap', event => {
                    if (event.evt?.button != null && event.evt.button !== 0) return;
                    event.cancelBubble = true;
                    event.evt?.preventDefault?.();
                    if (['click', 'tap', 'dblclick', 'dbltap'].includes(event.type)) {
                        this.selectItem(data.id, false);
                        this.openInlineOpPromptEditor(data.id);
                    }
                });
                group.add(promptHit, promptText);
            }
        } else {
            const summary = data.runError || this._opConfigSummary(data, def);
            group.add(new Konva.Text({
                x: 16,
                y: 17,
                width: width - 32,
                height: footerY - 28,
                text: summary,
                fontFamily: 'Segoe UI, sans-serif',
                fontSize: 13,
                lineHeight: 1.5,
                fill: data.runError ? '#f0a0a0' : '#85888e',
                ellipsis: true,
                wrap: 'word'
            }));
        }

        if (data.nodeType === 'text') {
            group.findOne('.externalNodeTitle')?.moveToTop();
            return;
        }

        group.add(new Konva.Line({
            points: [0, footerY, width, footerY],
            stroke: 'rgba(255,255,255,0.08)',
            strokeWidth: 1,
            listening: false
        }));

        const modelText = data.model || data.config?.model || (isGenerator ? '选择模型' : '编辑参数');
        const footerControlY = footerY + 10;
        const modelPillWidth = isGenerator
            ? Math.min(112, Math.max(72, 22 + String(modelText).length * 10))
            : Math.min(132, Math.max(76, 24 + String(modelText).length * 11));

        this._addOpFooterPill(group, {
            name: 'opModelButton',
            x: 12,
            y: footerControlY,
            width: modelPillWidth,
            text: modelText,
            onClick: event => isGenerator
                ? this._showOpModelMenu(data.id, event)
                : this.openOpNodeEditor(data.id)
        });

        if (isGenerator) {
            const controlGap = 5;
            const midjourneyImage = this._isMidjourneyImageData(data);
            const countWidth = midjourneyImage ? 58 : 42;
            const runSpace = 48;
            const parameterX = 12 + modelPillWidth + controlGap;
            let countX;
            if (data.nodeType === 'image') {
                const styleWidth = 62;
                const cameraWidth = 80;
                const parameterWidth = Math.max(
                    98,
                    width - parameterX - styleWidth - cameraWidth - countWidth - runSpace - controlGap * 5
                );
                let controlX = parameterX;
                this._addOpFooterPill(group, {
                    name: 'opParameterButton',
                    x: controlX,
                    y: footerControlY,
                    width: parameterWidth,
                    text: this._opParameterSummary(data),
                    onClick: event => this._showOpParameterMenu(data.id, event)
                });
                controlX += parameterWidth + controlGap;
                this._addOpFooterPill(group, {
                    name: 'opStyleButton',
                    x: controlX,
                    y: footerControlY,
                    width: styleWidth,
                    text: data.config?.style || '风格',
                    onClick: event => this._showOpChoiceMenu(data.id, event, {
                        title: '图像风格',
                        key: 'style',
                        choices: ['', '写实', '产品摄影', '电影感', '插画', '极简']
                    })
                });
                controlX += styleWidth + controlGap;
                this._addOpFooterPill(group, {
                    name: 'opCameraButton',
                    x: controlX,
                    y: footerControlY,
                    width: cameraWidth,
                    text: data.config?.cameraControl || '摄影控制',
                    onClick: event => this._showOpChoiceMenu(data.id, event, {
                        title: '摄影机控制',
                        key: 'cameraControl',
                        choices: ['', '自动', '特写', '近景', '中景', '广角', '俯拍']
                    })
                });
                countX = controlX + cameraWidth + controlGap;
            } else {
                const parameterWidth = Math.max(84, width - parameterX - countWidth - runSpace - controlGap * 2);
                countX = parameterX + parameterWidth + controlGap;
                this._addOpFooterPill(group, {
                    name: 'opParameterButton',
                    x: parameterX,
                    y: footerControlY,
                    width: parameterWidth,
                    text: this._opParameterSummary(data),
                    onClick: event => this._showOpParameterMenu(data.id, event)
                });
            }
            this._addOpFooterPill(group, {
                name: 'opCountButton',
                x: countX,
                y: footerControlY,
                width: countWidth,
                text: midjourneyImage ? '4候选' : `${Math.max(1, Number(data.config?.count) || 1)}×`,
                align: 'center',
                onClick: event => this._showOpCountMenu(data.id, event)
            });
        } else {
            const parameterText = data.nodeType === 'batch'
                ? `${Number(data.config?.count) || 1}×`
                : 'Prompt';
            const metaX = 20 + modelPillWidth;
            group.add(new Konva.Text({
                x: metaX,
                y: footerY + 18,
                width: Math.max(40, width - metaX - 58),
                text: `${parameterText} · ${OP_STATUS_LABELS[status] || OP_STATUS_LABELS.idle}`,
                fontSize: 11,
                fill: '#85888e',
                ellipsis: true,
                wrap: 'none',
                listening: false
            }));
        }

        const runButton = new Konva.Group({
            name: 'opRunButton',
            x: width - 40,
            y: footerY + 8
        });
        const runButtonBg = new Konva.Circle({
            x: 16,
            y: 16,
            radius: 16,
            fill: status === 'error' ? '#f4c7ca' : getThemeColor('canvas-control-bg', '#eeeeef'),
            opacity: status === 'running' ? 0.66 : 1,
            shadowColor: getThemeColor('canvas-control-shadow', 'rgba(0,0,0,0.3)'),
            shadowBlur: 6,
            shadowOffsetY: 2,
            shadowOpacity: 0.4
        });
        runButton.add(runButtonBg);
        if (status === 'running' || status === 'queued') {
            runButton.add(new Konva.Arc({
                x: 16,
                y: 16,
                innerRadius: 6,
                outerRadius: 7.5,
                angle: 250,
                rotation: -90,
                fill: getThemeColor('accent', '#4c4e52'),
                listening: false
            }));
        } else {
            runButton.add(new Konva.Line({
                points: [10, 17, 16, 11, 22, 17, 16, 11, 16, 22],
                stroke: getThemeColor('canvas-control-text', '#202123'),
                strokeWidth: 1.8,
                lineCap: 'round',
                lineJoin: 'round',
                listening: false
            }));
        }
        runButton.on('mouseenter', () => {
            runButtonBg.fill('#ffffff');
            document.body.style.cursor = 'pointer';
            group.getLayer()?.batchDraw();
        });
        runButton.on('mouseleave', () => {
            runButtonBg.fill(status === 'error' ? '#f4c7ca' : getThemeColor('canvas-control-bg', '#eeeeef'));
            document.body.style.cursor = 'default';
            group.getLayer()?.batchDraw();
        });
        runButton.on('mousedown touchstart click tap', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            if (event.type === 'click' || event.type === 'tap') this.runFromNode(data.id);
        });
        group.add(runButton);
        group.findOne('.externalNodeTitle')?.moveToTop();
    }

    _addOpFooterPill(group, { name, x, y, width, text, align = 'left', onClick }) {
        const button = new Konva.Group({ name, x, y });
        const background = new Konva.Rect({
            width,
            height: 28,
            fill: getThemeColor('canvas-node-bg-subtle', '#2a2b2e'),
            stroke: getThemeColor('canvas-node-border', 'rgba(255,255,255,0.08)'),
            strokeWidth: 1,
            cornerRadius: 6
        });
        button.add(background, new Konva.Text({
            x: align === 'center' ? 4 : 10,
            y: 8,
            width: width - (align === 'center' ? 8 : 20),
            text: String(text || ''),
            align,
            fontSize: 11,
            fill: getThemeColor('canvas-node-muted', '#b7b9bd'),
            ellipsis: true,
            wrap: 'none',
            listening: false
        }));
        button.on('mouseenter', () => {
            background.fill(getThemeColor('hover-bg', '#343539'));
            background.stroke(getThemeColor('canvas-node-border', 'rgba(255,255,255,0.15)'));
            document.body.style.cursor = 'pointer';
            group.getLayer()?.batchDraw();
        });
        button.on('mouseleave', () => {
            background.fill(getThemeColor('canvas-node-bg-subtle', '#2a2b2e'));
            background.stroke(getThemeColor('canvas-node-border', 'rgba(255,255,255,0.08)'));
            document.body.style.cursor = 'default';
            group.getLayer()?.batchDraw();
        });
        button.on('mousedown touchstart click tap', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            if (event.type === 'click' || event.type === 'tap') onClick?.(event);
        });
        group.add(button);
        return button;
    }

    _addOpToolbarAction(group, { x, label, onClick }) {
        const width = Math.max(44, 20 + String(label || '').length * 12);
        const button = new Konva.Group({ x, y: 10, name: 'opToolbarAction' });
        const background = new Konva.Rect({
            width,
            height: 24,
            fill: getThemeColor('canvas-node-bg-subtle', '#292a2d'),
            stroke: getThemeColor('canvas-node-border', 'rgba(255,255,255,0.07)'),
            strokeWidth: 1,
            cornerRadius: 5
        });
        button.add(background, new Konva.Text({
            x: 8,
            y: 6,
            width: width - 16,
            text: label,
            align: 'center',
            fontSize: 10,
            fill: getThemeColor('canvas-node-muted', '#a8abb1'),
            listening: false
        }));
        button.on('mouseenter', () => {
            background.fill(getThemeColor('hover-bg', '#35363a'));
            background.stroke(getThemeColor('canvas-node-border', 'rgba(255,255,255,0.14)'));
            document.body.style.cursor = 'pointer';
            group.getLayer()?.batchDraw();
        });
        button.on('mouseleave', () => {
            background.fill(getThemeColor('canvas-node-bg-subtle', '#292a2d'));
            background.stroke(getThemeColor('canvas-node-border', 'rgba(255,255,255,0.07)'));
            document.body.style.cursor = 'default';
            group.getLayer()?.batchDraw();
        });
        button.on('mousedown touchstart click tap', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            event.cancelBubble = true;
            event.evt?.preventDefault?.();
            if (event.type === 'click' || event.type === 'tap') onClick?.(event);
        });
        group.add(button);
        return width + 6;
    }

    _isMidjourneyImageData(data) {
        return data?.nodeType === 'image' && isMidjourneyImageModel(data.config?.model || data.model);
    }

    _normalizeMidjourneyImageConfig(data) {
        if (!this._isMidjourneyImageData(data)) return false;
        const config = data.config = data.config || {};
        const hadMidjourneySettings = [
            'midjourneyVersion',
            'midjourneyRaw',
            'midjourneyStylize',
            'midjourneyChaos',
            'midjourneyWeird',
            'midjourneyQuality'
        ].some(key => Object.prototype.hasOwnProperty.call(config, key));
        if (!hadMidjourneySettings) {
            const recommended = MIDJOURNEY_PARAMETER_PRESETS.find(preset => preset.id === 'recommended');
            Object.assign(config, recommended.values, { midjourneyPreset: recommended.id });
        }
        config.count = 1;
        config.concurrency = 1;
        config.resolutionTier = MIDJOURNEY_RESOLUTION_TIERS.includes(config.resolutionTier)
            ? config.resolutionTier
            : '2K';
        config.midjourneyVersion = MIDJOURNEY_VERSION_OPTIONS.some(option => option.value === config.midjourneyVersion)
            ? config.midjourneyVersion
            : '8.2';
        config.midjourneyRaw = config.midjourneyRaw === true;
        const normalizedNumber = (value, min, max, fallback) => {
            const number = Number(value);
            return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
        };
        config.midjourneyStylize = normalizedNumber(config.midjourneyStylize, 0, 1000, 200);
        config.midjourneyChaos = normalizedNumber(config.midjourneyChaos, 0, 100, 10);
        config.midjourneyWeird = normalizedNumber(config.midjourneyWeird, 0, 3000, 0);
        config.midjourneyQuality = ['default', '1', '2', '4'].includes(String(config.midjourneyQuality))
            ? String(config.midjourneyQuality)
            : 'default';
        const imageWeightMax = config.midjourneyVersion === 'niji-7' ? 2 : 3;
        config.midjourneyImageWeight = normalizedNumber(config.midjourneyImageWeight, 0, imageWeightMax, 1.5);
        config.midjourneyStyleWeight = normalizedNumber(config.midjourneyStyleWeight, 0, 1000, 200);
        config.midjourneyStyleVersion = ['', '1', '2', '3', '4', '5', '6'].includes(String(config.midjourneyStyleVersion ?? ''))
            ? String(config.midjourneyStyleVersion ?? '')
            : '6';
        config.midjourneyOmniWeight = normalizedNumber(config.midjourneyOmniWeight, 1, 1000, 300);
        const seed = String(config.midjourneySeed ?? '').trim();
        config.midjourneySeed = seed === '' ? '' : Math.round(normalizedNumber(seed, 0, 4294967295, 0));
        config.midjourneyRepeat = Math.round(normalizedNumber(config.midjourneyRepeat, 1, 4, 1));
        config.midjourneyTile = config.midjourneyTile === true;
        config.midjourneyDraft = config.midjourneyDraft === true;
        config.midjourneySpeed = ['', 'fast', 'relax', 'turbo'].includes(config.midjourneySpeed)
            ? config.midjourneySpeed
            : '';
        config.midjourneyVisibility = ['', 'public', 'stealth'].includes(config.midjourneyVisibility)
            ? config.midjourneyVisibility
            : '';
        config.midjourneyProfile = String(config.midjourneyProfile || '').trim();
        config.midjourneyStyleReference = String(config.midjourneyStyleReference || '').trim();
        config.midjourneyOmniReference = String(config.midjourneyOmniReference || '').trim();
        if (config.midjourneyDraft && !config.midjourneyOmniReference) {
            config.midjourneyVersion = '7';
            config.resolutionTier = '1K';
            config.midjourneyQuality = 'default';
        }
        if (config.midjourneyRepeat > 1 && config.midjourneySpeed === 'relax') {
            config.midjourneySpeed = 'fast';
        }
        if (config.midjourneyOmniReference) {
            config.midjourneyVersion = '7';
            config.resolutionTier = '1K';
            if (config.midjourneyQuality === '4') config.midjourneyQuality = '2';
            config.midjourneyDraft = false;
            if (['fast', 'turbo'].includes(config.midjourneySpeed)) config.midjourneySpeed = '';
        }
        const presetIds = new Set(MIDJOURNEY_PARAMETER_PRESETS.map(preset => preset.id));
        if (!presetIds.has(config.midjourneyPreset) && config.midjourneyPreset !== 'custom') {
            config.midjourneyPreset = hadMidjourneySettings ? 'custom' : 'recommended';
        }
        return true;
    }

    _appendMidjourneyParameterControls(host, data, commit) {
        if (!this._normalizeMidjourneyImageConfig(data)) return;
        const config = data.config;
        const controlSyncs = [];
        let syncPresetButtons = () => {};
        const markCustom = () => {
            config.midjourneyPreset = 'custom';
            syncPresetButtons();
        };
        const addChoices = (label, key, choices, description = '') => {
            const section = document.createElement('div');
            section.className = 'midjourney-setting-section';
            const title = document.createElement('span');
            title.className = 'midjourney-setting-title';
            title.textContent = label;
            if (description) title.title = description;
            const help = description ? document.createElement('span') : null;
            if (help) {
                help.className = 'midjourney-setting-help';
                help.textContent = description;
            }
            const options = document.createElement('div');
            options.className = 'midjourney-option-grid';
            choices.forEach(choice => {
                const value = typeof choice === 'object' ? choice.value : choice;
                const shown = typeof choice === 'object' ? choice.label : String(choice);
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = shown;
                button.addEventListener('click', () => {
                    config[key] = value;
                    markCustom();
                    this._normalizeMidjourneyImageConfig(data);
                    controlSyncs.forEach(controlSync => controlSync());
                    const panel = host.closest('.op-node-quick-menu, .generation-composer-image-settings-popover');
                    panel?.querySelectorAll('[data-quality] button, .op-quality-options button').forEach(candidate => {
                        candidate.classList.toggle('selected', candidate.textContent === config.resolutionTier);
                    });
                    commit();
                });
                options.appendChild(button);
            });
            const sync = () => {
                options.querySelectorAll('button').forEach((button, index) => {
                    const choice = choices[index];
                    const value = typeof choice === 'object' ? choice.value : choice;
                    button.classList.toggle('selected', String(config[key] ?? '') === String(value));
                });
            };
            controlSyncs.push(sync);
            sync();
            section.append(title);
            if (help) section.append(help);
            section.append(options);
            host.appendChild(section);
        };
        const addRange = (label, key, min, max, step, description = '') => {
            const section = document.createElement('label');
            section.className = 'midjourney-setting-section midjourney-range-setting';
            const heading = document.createElement('span');
            heading.className = 'midjourney-range-heading';
            const title = document.createElement('span');
            title.textContent = label;
            if (description) title.title = description;
            const output = document.createElement('output');
            output.textContent = String(config[key]);
            heading.append(title, output);
            const input = document.createElement('input');
            input.type = 'range';
            input.min = String(min);
            input.max = String(max);
            input.step = String(step);
            input.value = String(config[key]);
            input.setAttribute('aria-label', label);
            input.addEventListener('input', () => {
                config[key] = Number(input.value);
                output.textContent = input.value;
                markCustom();
            });
            input.addEventListener('change', commit);
            const sync = () => {
                input.value = String(config[key]);
                output.textContent = String(config[key]);
            };
            controlSyncs.push(sync);
            section.append(heading);
            if (description) {
                const help = document.createElement('span');
                help.className = 'midjourney-setting-help';
                help.textContent = description;
                section.append(help);
            }
            section.append(input);
            host.appendChild(section);
        };
        const addText = (label, key, placeholder, description = '', inputOptions = {}) => {
            const section = document.createElement('label');
            section.className = 'midjourney-setting-section midjourney-text-setting';
            const title = document.createElement('span');
            title.className = 'midjourney-setting-title';
            title.textContent = label;
            if (description) title.title = description;
            const input = document.createElement('input');
            input.type = inputOptions.type || 'text';
            if (inputOptions.min != null) input.min = String(inputOptions.min);
            if (inputOptions.max != null) input.max = String(inputOptions.max);
            if (inputOptions.step != null) input.step = String(inputOptions.step);
            input.value = String(config[key] ?? '');
            input.placeholder = placeholder;
            input.setAttribute('aria-label', label);
            input.addEventListener('change', () => {
                const value = input.value.trim();
                config[key] = input.type === 'number' && value !== '' ? Number(value) : value;
                markCustom();
                this._normalizeMidjourneyImageConfig(data);
                controlSyncs.forEach(sync => sync());
                const panel = host.closest('.op-node-quick-menu, .generation-composer-image-settings-popover');
                panel?.querySelectorAll('[data-quality] button, .op-quality-options button').forEach(candidate => {
                    candidate.classList.toggle('selected', candidate.textContent === config.resolutionTier);
                });
                commit();
            });
            const sync = () => {
                input.value = String(config[key] ?? '');
            };
            controlSyncs.push(sync);
            section.append(title);
            if (description) {
                const help = document.createElement('span');
                help.className = 'midjourney-setting-help';
                help.textContent = description;
                section.append(help);
            }
            section.append(input);
            host.appendChild(section);
        };

        const presetSection = document.createElement('div');
        presetSection.className = 'midjourney-setting-section midjourney-preset-section';
        const presetTitle = document.createElement('span');
        presetTitle.className = 'midjourney-setting-title';
        presetTitle.textContent = '参数预设';
        const presetGrid = document.createElement('div');
        presetGrid.className = 'midjourney-preset-grid';
        MIDJOURNEY_PARAMETER_PRESETS.forEach(preset => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = preset.label;
            button.title = preset.description;
            button.dataset.preset = preset.id;
            button.addEventListener('click', () => {
                Object.assign(config, preset.values, { midjourneyPreset: preset.id });
                this._normalizeMidjourneyImageConfig(data);
                controlSyncs.forEach(sync => sync());
                const panel = host.closest('.op-node-quick-menu, .generation-composer-image-settings-popover');
                panel?.querySelectorAll('[data-quality] button, .op-quality-options button').forEach(candidate => {
                    candidate.classList.toggle('selected', candidate.textContent === config.resolutionTier);
                });
                commit();
            });
            presetGrid.appendChild(button);
        });
        syncPresetButtons = () => {
            presetGrid.querySelectorAll('button').forEach(button => {
                button.classList.toggle('selected', button.dataset.preset === config.midjourneyPreset);
            });
        };
        controlSyncs.push(syncPresetButtons);
        syncPresetButtons();
        presetSection.append(presetTitle, presetGrid);
        host.appendChild(presetSection);

        addChoices('模型版本', 'midjourneyVersion', MIDJOURNEY_VERSION_OPTIONS);
        addChoices('原生模式（Raw）', 'midjourneyRaw', [
            { value: false, label: '关闭' },
            { value: true, label: '开启' }
        ], '减少模型默认美化，更贴近提示词本身');
        addChoices('生成质量（Quality）', 'midjourneyQuality', [
            { value: 'default', label: '默认' },
            { value: '1', label: '1' },
            { value: '2', label: '2' },
            { value: '4', label: '4' }
        ], '控制渲染投入；数值越高，通常耗时也越长');
        addRange('风格化（Stylize）', 'midjourneyStylize', 0, 1000, 10, '控制 Midjourney 默认审美的介入程度');
        addRange('变化度（Chaos）', 'midjourneyChaos', 0, 100, 1, '控制同批结果之间的差异幅度');
        addRange('奇异度（Weird）', 'midjourneyWeird', 0, 3000, 10, '增加非常规和实验性的视觉结果');
        addRange('图片权重（Image Weight）', 'midjourneyImageWeight', 0, config.midjourneyVersion === 'niji-7' ? 2 : 3, 0.1, '控制画布参考图对构图和内容的影响');
        addText('随机种子（Seed）', 'midjourneySeed', '留空则每次随机', '固定初始噪声，便于对照测试；不是风格保存功能', {
            type: 'number', min: 0, max: 4294967295, step: 1
        });
        addChoices('无缝纹理（Tile）', 'midjourneyTile', [
            { value: false, label: '关闭' },
            { value: true, label: '开启' }
        ], '生成可以连续平铺的图案');
        addChoices('重复组数（Repeat）', 'midjourneyRepeat', [1, 2, 3, 4], '每组会返回一套四宫格；仅 Fast 或 Turbo 可用');
        addChoices('GPU 速度', 'midjourneySpeed', [
            { value: '', label: '接口默认' },
            { value: 'fast', label: '快速' },
            { value: 'relax', label: '宽松' },
            { value: 'turbo', label: '极速' }
        ], 'V8.1 不支持 Turbo；Repeat 不支持 Relax');
        addChoices('草稿模式（Draft）', 'midjourneyDraft', [
            { value: false, label: '关闭' },
            { value: true, label: '开启' }
        ], 'API 路径只在 V7 编译该参数；V8 草稿目前仅支持官网');
        addChoices('作品可见性', 'midjourneyVisibility', [
            { value: '', label: '账号默认' },
            { value: 'public', label: '公开' },
            { value: 'stealth', label: '隐私' }
        ], '隐私模式需要对应 Midjourney 订阅权限');
        addText('个性化配置（Profile）', 'midjourneyProfile', 'Profile ID', '填写 Midjourney 个性化配置 ID');
        addText('风格参考（Style Reference）', 'midjourneyStyleReference', '风格代码或公网图片 URL', '支持多个代码或 URL，用空格分隔');
        addRange('风格权重（Style Weight）', 'midjourneyStyleWeight', 0, 1000, 10, '仅填写 Style Reference 后生效');
        addChoices('风格版本（Style Version）', 'midjourneyStyleVersion', [
            { value: '', label: '接口默认' }, '1', '2', '3', '4', '5', '6'
        ], 'V7 默认 6；旧风格代码通常使用 4');
        addText('全能参考（Omni Reference）', 'midjourneyOmniReference', '一张公网图片 URL', '填写后自动使用 V7，并忽略不兼容的 Q4、Draft、Fast 和 Turbo');
        addRange('全能权重（Omni Weight）', 'midjourneyOmniWeight', 1, 1000, 10, '官方建议通常低于 400；仅填写 Omni Reference 后生效');
        addText('排除内容（--no）', 'negativePrompt', '例如：文字、水印、边框');
    }

    _opParameterSummary(data) {
        if (data.nodeType === 'image') {
            const width = Math.max(1, Number(data.config?.width) || 1024);
            const height = Math.max(1, Number(data.config?.height) || 1024);
            const tier = data.config?.resolutionTier || inferImageResolutionTier(width, height);
            const ratio = data.config?.ratio || inferImageAspectRatio(width, height);
            if (this._isMidjourneyImageData(data)) {
                const version = MIDJOURNEY_VERSION_OPTIONS.find(option => option.value === data.config?.midjourneyVersion)?.label;
                return `${ratio === 'adaptive' ? '自适应' : ratio} · ${tier}${version && version !== '接口默认' ? ` · ${version}` : ''}`;
            }
            return `${ratio === 'adaptive' ? '自适应' : ratio} · ${tier}`;
        }
        if (data.nodeType === 'video') {
            const parts = [
                data.config?.ratio,
                data.config?.resolution,
                Number(data.config?.duration) === -1
                    ? '智能时长'
                    : (data.config?.duration ? `${data.config.duration}s` : '')
            ].filter(Boolean);
            return parts.join(' · ') || '接口默认';
        }
        return '参数';
    }

    _normalizeVideoConfigForProfile(config) {
        let profile = this.options.getVideoModelProfile?.(config);
        if (!profile) return null;
        const hasRatioMode = config.ratioMode === 'auto' || config.ratioMode === 'manual';
        if (profile.resolveAdaptiveRatio === true && !hasRatioMode) {
            // Older H3 nodes stored the former 16:9 default without recording
            // whether it was chosen manually. Migrate those nodes to adaptive.
            config.ratio = 'adaptive';
            config.ratioMode = 'auto';
        }
        const syncChoice = (key, values, fallback) => {
            const options = (values || []).map(String);
            if (!options.length) {
                config[key] = '';
                return;
            }
            const current = String(config[key] ?? '');
            config[key] = options.includes(current) ? config[key] : (fallback ?? values[0]);
        };
        syncChoice('ratio', profile.ratios, profile.defaultRatio);
        if (profile.resolveAdaptiveRatio !== true) {
            config.ratioMode = 'manual';
        } else if (config.ratio === 'adaptive') {
            config.ratioMode = 'auto';
        }
        syncChoice('resolution', profile.resolutions, profile.defaultResolution);
        profile = this.options.getVideoModelProfile?.(config) || profile;
        const seconds = Number(config.duration);
        if (profile.durationConstraint && profile.durations?.length && Number.isFinite(seconds)
            && !profile.durations.includes(seconds)) {
            config.duration = profile.durations.reduce((best, value) => Math.abs(value - seconds) < Math.abs(best - seconds) ? value : best);
            this._showCanvasStatus(`${config.resolution} 已调整为 ${config.duration} 秒，请核对提示词时长`);
        }
        syncChoice('duration', profile.durations, profile.defaultDuration);
        if (profile.supportsCameraFixed === false) config.cameraFixed = false;
        if (profile.supportsGeneratedAudio === false) config.generateAudio = false;
        if (profile.supportsWebSearch !== true) config.webSearch = false;
        if (profile.supportsWatermark === false) config.watermark = false;
        return profile;
    }

    _getVideoReferenceLimitsForConfig(config, profile = null) {
        return {
            image: 9,
            video: 3,
            audio: 3,
            ...(profile?.referenceLimits || this.options.getVideoModelProfile?.(config)?.referenceLimits || {})
        };
    }

    _getVideoReferenceOverflow(data, profile = null) {
        if (data?.nodeType !== 'video') return [];
        const limits = this._getVideoReferenceLimitsForConfig(data.config || {}, profile);
        const counts = { image: 0, video: 0, audio: 0 };
        const overflow = [];
        this._opReferenceEntries(data).forEach(({ connection, source }) => {
            const mediaType = this._getItemMediaType(source);
            if (!(mediaType in counts)) return;
            counts[mediaType] += 1;
            if (counts[mediaType] > Math.max(0, Number(limits[mediaType]) || 0)) {
                overflow.push(connection.id);
            }
        });
        return overflow;
    }

    _showOpModelMenu(nodeId, event = null) {
        const data = this.items.get(nodeId)?.data;
        if (!data || !['image', 'video'].includes(data.nodeType)) return;
        const isVideo = data.nodeType === 'video';
        const menu = document.createElement('section');
        menu.className = 'op-node-quick-menu op-node-model-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', '选择模型');
        menu.innerHTML = `
            <div class="op-quick-menu-head">
                <strong>选择模型</strong>
                <button type="button" data-close title="关闭" aria-label="关闭">×</button>
            </div>
            <label class="op-model-search">
                <span aria-hidden="true">⌕</span>
                <input type="search" autocomplete="off" placeholder="搜索模型或 API" aria-label="搜索模型或 API">
            </label>
            ${isVideo ? `
            <div class="video-model-sort-bar op-video-sort-bar" role="group" aria-label="视频模型排序方式">
                <span class="video-model-sort-label">排序</span>
                <div class="video-model-sort-pills">
                    <button type="button" class="video-model-sort-btn" data-video-sort-mode="availability">可用度优先</button>
                    <button type="button" class="video-model-sort-btn" data-video-sort-mode="default">默认</button>
                </div>
            </div>` : ''}
            <div class="op-model-options"></div>
        `;
        const search = menu.querySelector('input');
        const list = menu.querySelector('.op-model-options');
        let sortMode = isVideo ? normalizeVideoModelSortMode(this.options.getVideoModelSortMode?.()) : 'default';
        let healthCleanups = [];
        const clearHealth = () => {
            healthCleanups.forEach(clear => clear());
            healthCleanups = [];
        };
        const syncSortButtons = () => {
            menu.querySelectorAll('[data-video-sort-mode]').forEach(btn => {
                const active = btn.dataset.videoSortMode === sortMode;
                btn.classList.toggle('active', active);
                btn.setAttribute('aria-pressed', String(active));
            });
        };
        const render = () => {
            clearHealth();
            const rawProviders = this.options.getGenerationProviders?.(data.nodeType) || [];
            const providers = isVideo ? sortVideoProviders(rawProviders, { sortBy: sortMode, includeGroupOrder: true }) : rawProviders;
            syncSortButtons();
            const query = search.value.trim().toLowerCase();
            const matches = providers.filter(provider =>
                !query || `${provider.model || ''} ${provider.modelLabel || ''} ${provider.name || ''}`.toLowerCase().includes(query)
            );
            list.replaceChildren();
            if (!matches.length) {
                const empty = document.createElement('div');
                empty.className = 'op-quick-empty';
                empty.textContent = providers.length ? '没有匹配的模型' : '请先在右上角设置中添加 API';
                list.appendChild(empty);
                return;
            }
            matches.forEach(provider => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'op-model-option';
                const isSelected = provider.id === data.config?.providerId
                    || (provider.sourceProviderId === (data.config?.sourceProviderId || data.config?.providerId) && provider.model === data.config?.model);
                button.classList.toggle('selected', isSelected);
                const model = document.createElement('strong');
                model.textContent = provider.model || '未命名模型';
                const source = document.createElement('small');
                source.textContent = provider.description || provider.name || '未命名 API';
                if (provider.description) source.className = 'generation-composer-model-description';
                const marker = document.createElement('span');
                marker.textContent = isSelected ? '当前' : '›';
                button.append(model, source, marker);
                if (provider.priceText) {
                    const price = document.createElement('small');
                    price.className = 'generation-composer-model-price';
                    price.textContent = provider.priceText === '售价待配置' ? provider.priceText : `售价 ${provider.priceText}`;
                    price.title = provider.priceDetails || '';
                    button.appendChild(price);
                }
                if (isVideo && (provider.modelPlazaRate || provider.generationHealth)) {
                    healthCleanups.push(appendGenerationHealth(button, provider.generationHealth, provider.modelPlazaRate));
                }
                button.addEventListener('click', () => {
                    clearHealth();
                    data.config = data.config || {};
                    this._applyImageGenerationProviderSelection(data, provider);
                    this.refreshOpNode(nodeId);
                    this.emit('change');
                    this._closeOpQuickMenu();
                });
                list.appendChild(button);
            });
        };
        menu.querySelectorAll('[data-video-sort-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                sortMode = this.options.setVideoModelSortMode?.(btn.dataset.videoSortMode)
                    || normalizeVideoModelSortMode(btn.dataset.videoSortMode);
                render();
            });
        });
        search.addEventListener('input', render);
        menu.querySelector('[data-close]')?.addEventListener('click', () => {
            clearHealth();
            this._closeOpQuickMenu();
        });
        render();
        this._mountOpQuickMenu(menu, nodeId, event);
        if (isVideo) {
            void Promise.resolve(this.options.refreshModelPlaza?.()).then(() => {
                if (menu.isConnected) render();
            });
        }
        search.focus();
    }

    _showOpParameterMenu(nodeId, event = null) {
        const data = this.items.get(nodeId)?.data;
        if (!data || !['image', 'video'].includes(data.nodeType)) return;
        data.config = data.config || {};
        const menu = document.createElement('section');
        menu.className = 'op-node-quick-menu op-node-parameter-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', '生成参数');
        menu.innerHTML = `
            <div class="op-quick-menu-head">
                <strong>生成参数</strong>
                <button type="button" data-close title="关闭" aria-label="关闭">×</button>
            </div>
            <div class="op-parameter-sections"></div>
        `;
        const sections = menu.querySelector('.op-parameter-sections');
        const commit = () => {
            this.refreshOpNode(nodeId);
            if (data.nodeType === 'image') this._rememberImageGenerationPreferences(data);
            this.emit('change');
        };
        const addChoices = (label, key, values, formatter = value => String(value)) => {
            if (!values?.length) return;
            const section = document.createElement('div');
            section.className = 'op-quick-section';
            const title = document.createElement('span');
            title.className = 'op-quick-section-title';
            title.textContent = label;
            const options = document.createElement('div');
            options.className = 'op-parameter-options';
            values.forEach(value => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = formatter(value);
                button.classList.toggle('selected', String(data.config[key] ?? '') === String(value));
                button.addEventListener('click', () => {
                    data.config[key] = key === 'duration' ? Number(value) : value;
                    if (data.nodeType === 'video' && key === 'ratio') {
                        data.config.ratioMode = value === 'adaptive' ? 'auto' : 'manual';
                    }
                    options.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                    if (data.nodeType === 'video' && ['resolution', 'ratio', 'duration'].includes(key)) this._showOpParameterMenu(nodeId, event);
                    commit();
                });
                options.appendChild(button);
            });
            section.append(title, options);
            sections.appendChild(section);
        };

        if (data.nodeType === 'image') {
            const initialWidth = Math.max(64, Number(data.config.width) || 1024);
            const initialHeight = Math.max(64, Number(data.config.height) || 1024);
            const midjourney = this._normalizeMidjourneyImageConfig(data);
            const resolutionTiers = midjourney ? MIDJOURNEY_RESOLUTION_TIERS : IMAGE_RESOLUTION_TIERS;
            let widthInput = null;
            let heightInput = null;
            data.config.resolutionTier = resolutionTiers.includes(data.config.resolutionTier)
                ? data.config.resolutionTier
                : inferImageResolutionTier(initialWidth, initialHeight);
            data.config.ratio = IMAGE_ASPECT_RATIOS.includes(data.config.ratio)
                ? data.config.ratio
                : inferImageAspectRatio(initialWidth, initialHeight);

            const applyImageProfile = () => {
                const reference = this._opReferenceEntries(data)[0]?.source;
                const dimensions = resolveImageDimensions(
                    data.config.resolutionTier,
                    data.config.ratio,
                    {
                        width: Number(reference?.width) || data.config.width,
                        height: Number(reference?.height) || data.config.height
                    }
                );
                data.config.width = dimensions.width;
                data.config.height = dimensions.height;
            };

            const qualitySection = document.createElement('div');
            qualitySection.className = 'op-quick-section';
            qualitySection.innerHTML = '<span class="op-quick-section-title">画质</span><div class="op-parameter-options op-quality-options"></div>';
            const qualityOptions = qualitySection.querySelector('.op-parameter-options');
            resolutionTiers.forEach(tier => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = tier;
                button.classList.toggle('selected', data.config.resolutionTier === tier);
                button.addEventListener('click', () => {
                    data.config.resolutionTier = tier;
                    applyImageProfile();
                    qualityOptions.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                    if (widthInput) widthInput.value = String(data.config.width);
                    if (heightInput) heightInput.value = String(data.config.height);
                    commit();
                });
                qualityOptions.appendChild(button);
            });
            sections.appendChild(qualitySection);

            const ratioSection = document.createElement('div');
            ratioSection.className = 'op-quick-section';
            ratioSection.innerHTML = '<span class="op-quick-section-title">比例</span><div class="op-parameter-options op-ratio-options"></div>';
            const ratioOptions = ratioSection.querySelector('.op-parameter-options');
            IMAGE_ASPECT_RATIOS.forEach(ratio => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = ratio === 'adaptive' ? '自适应' : ratio;
                button.classList.toggle('selected', data.config.ratio === ratio);
                button.addEventListener('click', () => {
                    data.config.ratio = ratio;
                    applyImageProfile();
                    ratioOptions.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                    if (widthInput) widthInput.value = String(data.config.width);
                    if (heightInput) heightInput.value = String(data.config.height);
                    commit();
                });
                ratioOptions.appendChild(button);
            });
            sections.appendChild(ratioSection);

            if (midjourney) {
                this._appendMidjourneyParameterControls(sections, data, commit);
            } else {
                const searchSection = document.createElement('div');
                searchSection.className = 'op-quick-section';
                searchSection.innerHTML = '<span class="op-quick-section-title">联网搜索</span><div class="op-parameter-options op-binary-options"></div>';
                const searchOptions = searchSection.querySelector('.op-parameter-options');
                [true, false].forEach(enabled => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = enabled ? 'ON' : 'OFF';
                    button.classList.toggle('selected', Boolean(data.config.webSearch) === enabled);
                    button.addEventListener('click', () => {
                        data.config.webSearch = enabled;
                        searchOptions.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                        commit();
                    });
                    searchOptions.appendChild(button);
                });
                sections.appendChild(searchSection);

                const section = document.createElement('div');
                section.className = 'op-quick-section op-exact-dimensions';
                section.innerHTML = '<span class="op-quick-section-title">精确尺寸</span>';
                const dimensions = document.createElement('div');
                dimensions.className = 'op-dimension-inputs';
                widthInput = document.createElement('input');
                heightInput = document.createElement('input');
                [widthInput, heightInput].forEach(input => {
                    input.type = 'number';
                    input.min = '64';
                    input.max = '8192';
                    input.step = '64';
                });
                widthInput.value = String(Number(data.config.width) || 1024);
                heightInput.value = String(Number(data.config.height) || 1024);
                widthInput.setAttribute('aria-label', '图片宽度');
                heightInput.setAttribute('aria-label', '图片高度');
                const applyDimensions = () => {
                    data.config.width = Math.max(64, Math.min(8192, Number(widthInput.value) || 1024));
                    data.config.height = Math.max(64, Math.min(8192, Number(heightInput.value) || 1024));
                    data.config.resolutionTier = inferImageResolutionTier(data.config.width, data.config.height);
                    data.config.ratio = inferImageAspectRatio(data.config.width, data.config.height);
                    widthInput.value = String(data.config.width);
                    heightInput.value = String(data.config.height);
                    commit();
                };
                widthInput.addEventListener('change', applyDimensions);
                heightInput.addEventListener('change', applyDimensions);
                dimensions.append(widthInput, document.createTextNode('×'), heightInput);
                section.appendChild(dimensions);
                sections.appendChild(section);
            }
        } else {
            const profile = this._normalizeVideoConfigForProfile(data.config);
            addChoices('画面比例', 'ratio', profile?.ratios || [], value => value === 'adaptive' ? '自适应' : value);
            addChoices('输出分辨率', 'resolution', profile?.resolutions || []);
            addChoices('视频时长', 'duration', profile?.durations || [], value => Number(value) === -1 ? '智能' : `${value}s`);
            const capabilities = [
                ['cameraFixed', '固定镜头', profile?.supportsCameraFixed !== false],
                ['generateAudio', '生成音频', profile?.supportsGeneratedAudio !== false],
                ['webSearch', '联网搜索', profile?.supportsWebSearch === true],
                ['watermark', '添加水印', profile?.supportsWatermark !== false]
            ].filter(([, , supported]) => supported);
            if (capabilities.length) {
                const section = document.createElement('div');
                section.className = 'op-quick-section';
                const title = document.createElement('span');
                title.className = 'op-quick-section-title';
                title.textContent = '模型能力';
                const toggles = document.createElement('div');
                toggles.className = 'op-capability-toggles';
                capabilities.forEach(([key, label]) => {
                    const control = document.createElement('label');
                    const input = document.createElement('input');
                    input.type = 'checkbox';
                    input.checked = Boolean(data.config[key]);
                    input.addEventListener('change', () => {
                        data.config[key] = input.checked;
                        commit();
                    });
                    control.append(input, document.createTextNode(label));
                    toggles.appendChild(control);
                });
                section.append(title, toggles);
                sections.appendChild(section);
            }
            if (!sections.children.length) {
                const empty = document.createElement('div');
                empty.className = 'op-quick-empty';
                empty.textContent = '当前模型未声明可调参数，将使用接口默认值';
                sections.appendChild(empty);
            }
        }

        menu.querySelector('[data-close]')?.addEventListener('click', () => this._closeOpQuickMenu());
        this._mountOpQuickMenu(menu, nodeId, event);
    }

    _showOpChoiceMenu(nodeId, event, { title, key, choices = [] } = {}) {
        const data = this.items.get(nodeId)?.data;
        if (!data || data.nodeType !== 'image' || !key) return;
        data.config = data.config || {};
        const menu = document.createElement('section');
        menu.className = 'op-node-quick-menu op-node-choice-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', title || '选择参数');
        menu.innerHTML = `
            <div class="op-quick-menu-head">
                <strong></strong>
                <button type="button" data-close title="关闭" aria-label="关闭">×</button>
            </div>
            <div class="op-choice-options"></div>
        `;
        menu.querySelector('strong').textContent = title || '选择参数';
        const options = menu.querySelector('.op-choice-options');
        choices.forEach(value => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = value || '模型默认';
            button.classList.toggle('selected', String(data.config[key] || '') === String(value));
            button.addEventListener('click', () => {
                data.config[key] = value;
                this.refreshOpNode(nodeId);
                this.emit('change');
                this._closeOpQuickMenu();
            });
            options.appendChild(button);
        });
        menu.querySelector('[data-close]')?.addEventListener('click', () => this._closeOpQuickMenu());
        this._mountOpQuickMenu(menu, nodeId, event);
    }

    _showOpCountMenu(nodeId, event = null) {
        const data = this.items.get(nodeId)?.data;
        if (!data || !['image', 'video'].includes(data.nodeType)) return;
        data.config = data.config || {};
        if (this._normalizeMidjourneyImageConfig(data)) {
            const menu = document.createElement('section');
            menu.className = 'op-node-quick-menu op-node-count-menu';
            menu.setAttribute('role', 'dialog');
            menu.setAttribute('aria-label', 'Midjourney 候选数量');
            menu.innerHTML = `
                <div class="op-quick-menu-head">
                    <strong>候选数量</strong>
                    <button type="button" data-close title="关闭" aria-label="关闭">×</button>
                </div>
                <div class="op-quick-empty">一次 MJ 请求固定返回 4 张候选图，不会额外发起 4 次生成。</div>
            `;
            menu.querySelector('[data-close]')?.addEventListener('click', () => this._closeOpQuickMenu());
            this._mountOpQuickMenu(menu, nodeId, event);
            return;
        }
        const menu = document.createElement('section');
        menu.className = 'op-node-quick-menu op-node-count-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', '生成数量与并发');
        menu.innerHTML = `
            <div class="op-quick-menu-head">
                <strong>生成数量</strong>
                <button type="button" data-close title="关闭" aria-label="关闭">×</button>
            </div>
            <div class="op-count-stepper">
                <button type="button" data-step="-1" title="减少数量" aria-label="减少数量">−</button>
                <strong data-count></strong>
                <button type="button" data-step="1" title="增加数量" aria-label="增加数量">+</button>
            </div>
            <div class="op-count-presets" aria-label="常用生成数量"></div>
            <label class="op-concurrency-control"><span>并发任务</span><select aria-label="并发任务数"></select></label>
        `;
        const countOutput = menu.querySelector('[data-count]');
        const presets = menu.querySelector('.op-count-presets');
        const concurrency = menu.querySelector('select');
        const readCount = () => Math.max(1, Math.min(20, Number(data.config.count) || 1));
        const render = () => {
            const count = readCount();
            data.config.count = count;
            countOutput.textContent = `${count}×`;
            presets.querySelectorAll('button').forEach(button => button.classList.toggle('selected', Number(button.dataset.value) === count));
            const limit = Math.min(6, count);
            const selectedConcurrency = Math.max(1, Math.min(limit, Number(data.config.concurrency) || Math.min(limit, data.nodeType === 'video' ? 2 : 3)));
            data.config.concurrency = selectedConcurrency;
            concurrency.replaceChildren(...Array.from({ length: limit }, (_, index) => {
                const option = document.createElement('option');
                option.value = String(index + 1);
                option.textContent = `${index + 1} 路`;
                return option;
            }));
            concurrency.value = String(selectedConcurrency);
        };
        const commit = count => {
            data.config.count = Math.max(1, Math.min(20, Number(count) || 1));
            render();
            this.refreshOpNode(nodeId);
            if (data.nodeType === 'image') this._rememberImageGenerationPreferences(data);
            this.emit('change');
        };
        [1, 2, 4, 8].forEach(value => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.value = String(value);
            button.textContent = `${value}×`;
            button.addEventListener('click', () => commit(value));
            presets.appendChild(button);
        });
        menu.querySelectorAll('[data-step]').forEach(button => {
            button.addEventListener('click', () => commit(readCount() + Number(button.dataset.step)));
        });
        concurrency.addEventListener('change', () => {
            data.config.concurrency = Number(concurrency.value) || 1;
            this.refreshOpNode(nodeId);
            if (data.nodeType === 'image') this._rememberImageGenerationPreferences(data);
            this.emit('change');
        });
        menu.querySelector('[data-close]')?.addEventListener('click', () => this._closeOpQuickMenu());
        render();
        this._mountOpQuickMenu(menu, nodeId, event);
    }

    _mountOpQuickMenu(menu, nodeId, event = null) {
        this._closeOpQuickMenu();
        this._closeOpPromptPresetMenu();
        this._removeOpNodeEditor();
        document.body.appendChild(menu);
        const entry = this.items.get(nodeId);
        const containerRect = this.container.getBoundingClientRect();
        const scale = this.stage.scaleX();
        const clientX = Number(event?.evt?.clientX);
        const clientY = Number(event?.evt?.clientY);
        const fallbackX = containerRect.left + this.stage.x() + ((entry?.group?.x() || 0) + 12) * scale;
        const fallbackY = containerRect.top + this.stage.y()
            + ((entry?.group?.y() || 0) + (entry?.data?.height || OP_NODE_HEIGHT)) * scale;
        const anchorX = Number.isFinite(clientX) ? clientX : fallbackX;
        const anchorY = Number.isFinite(clientY) ? clientY : fallbackY;
        menu.style.left = `${anchorX}px`;
        menu.style.top = `${anchorY + 8}px`;
        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth - 10) menu.style.left = `${window.innerWidth - rect.width - 10}px`;
        if (rect.bottom > window.innerHeight - 10) {
            menu.style.top = `${Math.max(10, anchorY - rect.height - 8)}px`;
        }
        const closeOutside = outsideEvent => {
            if (!menu.contains(outsideEvent.target)) this._closeOpQuickMenu();
        };
        const closeOnKey = keyEvent => {
            if (keyEvent.key === 'Escape') this._closeOpQuickMenu();
        };
        this._opQuickMenu = { menu, closeOutside, closeOnKey };
        setTimeout(() => document.addEventListener('pointerdown', closeOutside, true), 0);
        document.addEventListener('keydown', closeOnKey, true);
    }

    _closeOpQuickMenu() {
        const active = this._opQuickMenu;
        if (!active) return;
        document.removeEventListener('pointerdown', active.closeOutside, true);
        document.removeEventListener('keydown', active.closeOnKey, true);
        active.menu?.remove();
        this._opQuickMenu = null;
    }

    _tidyOpPrompt(nodeId) {
        const data = this.items.get(nodeId)?.data;
        if (!data || !['text', 'image', 'video'].includes(data.nodeType)) return;
        const field = data.nodeType === 'text' ? 'text' : 'prompt';
        const current = String(data.config?.[field] || '');
        if (!current.trim()) {
            this.openInlineOpPromptEditor(nodeId);
            this._showCanvasStatus('先输入提示词，再进行优化');
            return;
        }
        const next = current
            .split(/\r?\n/)
            .map(line => line.trim())
            .join('\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        if (next === current) {
            this._showCanvasStatus('提示词格式已经很整洁');
            return;
        }
        data.config[field] = next;
        this.refreshOpNode(nodeId);
        this.emit('change');
        this._showCanvasStatus('已整理提示词格式');
    }

    _textNodeImageSources(nodeId) {
        return (this.graphView?.connections || [])
            .filter(connection => connection.kind !== 'history'
                && connection.to.nodeId === nodeId
                && connection.to.port === 'context')
            .map(connection => this.items.get(connection.from.nodeId)?.data || null)
            .filter(source => source?.filePath && this._getItemMediaType(source) === 'image');
    }

    async _extractVisualPrompt(nodeId) {
        const data = this.items.get(nodeId)?.data;
        if (data?.nodeType !== 'text' || this._visualExtractingNodeIds.has(nodeId)) return;
        const filePaths = [...new Set(this._textNodeImageSources(nodeId)
            .map(source => resolveCanvasFilePath(source.filePath))
            .filter(Boolean))].slice(0, 4);
        if (!filePaths.length) {
            this._showCanvasStatus('请先将图片连接到文本节点，再提取画面', 3200);
            return;
        }
        const provider = this.options.getTextProvider?.(data.config);
        if (!provider?.apiKey || !provider?.model) {
            this._showCanvasStatus('请先配置支持图片输入的文本与视觉 API', 3600);
            return;
        }
        if (!window.flowCanvas?.ai?.describeImages) {
            this._showCanvasStatus('画面提取接口不可用，请重启 Corvas', 3600);
            return;
        }

        this._closeInlineOpPromptEditor();
        this._visualExtractingNodeIds.add(nodeId);
        this.refreshOpNode(nodeId);
        this._showCanvasStatus(`正在提取${filePaths.length > 1 ? ` ${filePaths.length} 张图片的` : ''}画面…`, 120000);
        try {
            const result = await window.flowCanvas.ai.describeImages({ filePaths, provider });
            if (!result?.success) throw new Error(result?.error || '视觉模型没有返回画面描述');
            const extracted = String(result.text || '').trim();
            if (!extracted) throw new Error('视觉模型返回了空内容');
            data.config = data.config || {};
            const current = String(data.config.text || '').trim();
            data.config.text = current ? `${current}\n\n${extracted}` : extracted;
            this.refreshOpNode(nodeId);
            this.emit('change');
            this._showCanvasStatus('画面提取完成，已写入文本节点', 3000);
        } catch (error) {
            console.error('[Canvas] visual prompt extraction failed:', error);
            this._showCanvasStatus(`画面提取失败：${error?.message || error}`, 0, 'error');
        } finally {
            this._visualExtractingNodeIds.delete(nodeId);
            if (this.items.has(nodeId)) this.refreshOpNode(nodeId);
        }
    }

    _showOpPromptPresetMenu(nodeId, event = null) {
        const data = this.items.get(nodeId)?.data;
        if (!data || !['image', 'video'].includes(data.nodeType)) return;
        this._closeOpQuickMenu();
        this._closeOpPromptPresetMenu();

        const menu = document.createElement('section');
        menu.className = 'op-prompt-preset-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', '提示词预设');
        menu.innerHTML = `
            <div class="op-prompt-preset-head">
                <strong>提示词预设</strong>
                <button type="button" title="关闭" aria-label="关闭">×</button>
            </div>
            <select class="op-prompt-preset-select" aria-label="选择提示词预设"></select>
            <div class="op-prompt-preset-save-row">
                <input type="text" maxlength="60" placeholder="输入预设名称" aria-label="预设名称">
                <button type="button" data-save-preset>保存</button>
            </div>
            <div class="op-prompt-preset-status" aria-live="polite"></div>
        `;
        const select = menu.querySelector('select');
        const nameInput = menu.querySelector('input');
        const status = menu.querySelector('.op-prompt-preset-status');
        const readPresets = () => this.options.getPromptPresets?.(data.nodeType) || [];
        const renderOptions = (selectedId = '') => {
            const presets = readPresets();
            select.replaceChildren();
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = presets.length ? '选择预设…' : '暂无预设';
            select.appendChild(placeholder);
            presets.forEach(preset => {
                const option = document.createElement('option');
                option.value = preset.id;
                option.textContent = preset.name;
                select.appendChild(option);
            });
            select.value = presets.some(preset => preset.id === selectedId) ? selectedId : '';
        };
        renderOptions();

        select.addEventListener('change', () => {
            const preset = readPresets().find(candidate => candidate.id === select.value);
            if (!preset) return;
            data.config = data.config || {};
            data.config.prompt = preset.prompt;
            nameInput.value = preset.name;
            this.refreshOpNode(nodeId);
            if (data.nodeType === 'image') this._rememberImageGenerationPreferences(data);
            this.emit('change');
            status.textContent = `已写入“${preset.name}”`;
            status.dataset.state = 'success';
        });
        menu.querySelector('[data-save-preset]')?.addEventListener('click', () => {
            const name = nameInput.value.trim();
            const prompt = String(data.config?.prompt || '').trim();
            if (!name || !prompt) {
                status.textContent = !name ? '请填写预设名称' : '当前提示词为空';
                status.dataset.state = 'error';
                (!name ? nameInput : null)?.focus();
                return;
            }
            try {
                const saved = this.options.savePromptPreset?.(data.nodeType, {
                    id: select.value || null,
                    name,
                    prompt
                });
                if (!saved) throw new Error('预设存储不可用');
                renderOptions(saved.id);
                status.textContent = `已保存“${saved.name}”`;
                status.dataset.state = 'success';
            } catch (error) {
                status.textContent = error?.message || '预设保存失败';
                status.dataset.state = 'error';
            }
        });
        menu.querySelector('.op-prompt-preset-head button')?.addEventListener('click', () => {
            this._closeOpPromptPresetMenu();
        });

        document.body.appendChild(menu);
        const clientX = Number(event?.evt?.clientX);
        const clientY = Number(event?.evt?.clientY);
        const containerRect = this.container.getBoundingClientRect();
        const scale = this.stage.scaleX();
        const group = this.items.get(nodeId)?.group;
        const fallbackX = containerRect.left + this.stage.x() + ((group?.x() || 0) + 12) * scale;
        const fallbackY = containerRect.top + this.stage.y() + ((group?.y() || 0) + 40) * scale;
        menu.style.left = `${Number.isFinite(clientX) ? clientX : fallbackX}px`;
        menu.style.top = `${(Number.isFinite(clientY) ? clientY : fallbackY) + 8}px`;
        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth - 10) menu.style.left = `${window.innerWidth - rect.width - 10}px`;
        if (rect.bottom > window.innerHeight - 10) menu.style.top = `${window.innerHeight - rect.height - 10}px`;

        const closeOutside = outsideEvent => {
            if (!menu.contains(outsideEvent.target)) this._closeOpPromptPresetMenu();
        };
        const closeOnKey = keyEvent => {
            if (keyEvent.key === 'Escape') this._closeOpPromptPresetMenu();
        };
        this._opPromptPresetMenu = { menu, closeOutside, closeOnKey };
        setTimeout(() => document.addEventListener('pointerdown', closeOutside, true), 0);
        document.addEventListener('keydown', closeOnKey, true);
    }

    _closeOpPromptPresetMenu() {
        const active = this._opPromptPresetMenu;
        if (!active) return;
        document.removeEventListener('pointerdown', active.closeOutside, true);
        document.removeEventListener('keydown', active.closeOnKey, true);
        active.menu?.remove();
        this._opPromptPresetMenu = null;
    }

    _ensurePersistentTextEditor(nodeId) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.kind !== 'op' || entry.data.nodeType !== 'text') {
            this._removePersistentTextEditor(nodeId);
            return null;
        }

        entry.data.config = entry.data.config || {};
        let editor = this._textNodeEditors.get(nodeId);
        if (!editor?.element?.isConnected) {
            const textarea = document.createElement('textarea');
            textarea.className = 'op-inline-prompt-editor persistent';
            textarea.placeholder = '输入 Prompt 文本';
            textarea.spellcheck = false;
            textarea.setAttribute('aria-label', 'Prompt 文本');
            const resizeHandle = document.createElement('button');
            resizeHandle.type = 'button';
            resizeHandle.className = 'op-text-node-resize-handle';
            resizeHandle.title = '拖动调整文本框大小';
            resizeHandle.setAttribute('aria-label', '调整文本框大小');
            this.opInlineLayer.append(textarea, resizeHandle);
            editor = { element: textarea, resizeHandle };
            this._textNodeEditors.set(nodeId, editor);

            ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel'].forEach(type => {
                textarea.addEventListener(type, inputEvent => inputEvent.stopPropagation());
            });
            textarea.addEventListener('pointerdown', inputEvent => {
                const additive = inputEvent.ctrlKey || inputEvent.metaKey || inputEvent.shiftKey;
                this.selectItem(nodeId, additive);
            });
            textarea.addEventListener('input', () => {
                const current = this.items.get(nodeId)?.data;
                if (!current || current.nodeType !== 'text') return;
                current.config = current.config || {};
                current.config.text = textarea.value;
                clearTimeout(this._textNodeChangeTimers.get(nodeId));
                this._textNodeChangeTimers.set(nodeId, setTimeout(() => {
                    this._textNodeChangeTimers.delete(nodeId);
                    if (this.items.has(nodeId)) this.emit('change');
                }, 300));
            });
            textarea.addEventListener('keydown', keyEvent => {
                keyEvent.stopPropagation();
                if (keyEvent.key === 'Escape') textarea.blur();
            });
            textarea.addEventListener('blur', () => {
                const timer = this._textNodeChangeTimers.get(nodeId);
                if (!timer) return;
                clearTimeout(timer);
                this._textNodeChangeTimers.delete(nodeId);
                if (this.items.has(nodeId)) this.emit('change');
            });
            ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach(type => {
                resizeHandle.addEventListener(type, inputEvent => inputEvent.stopPropagation());
            });
            resizeHandle.addEventListener('pointerdown', inputEvent => {
                this._startPersistentTextNodeResize(nodeId, inputEvent);
            });
            resizeHandle.addEventListener('keydown', keyEvent => {
                const step = keyEvent.shiftKey ? 40 : 16;
                const deltaWidth = keyEvent.key === 'ArrowRight' ? step : keyEvent.key === 'ArrowLeft' ? -step : 0;
                const deltaHeight = keyEvent.key === 'ArrowDown' ? step : keyEvent.key === 'ArrowUp' ? -step : 0;
                if (!deltaWidth && !deltaHeight) return;
                keyEvent.preventDefault();
                keyEvent.stopPropagation();
                const current = this.items.get(nodeId)?.data;
                if (!current) return;
                this._resizePersistentTextNode(
                    nodeId,
                    (Number(current.width) || OP_NODE_WIDTH) + deltaWidth,
                    (Number(current.height) || OP_NODE_HEIGHTS.text) + deltaHeight,
                    { commit: true }
                );
            });
        }

        const nextValue = String(entry.data.config.text || '');
        if (editor.element.value !== nextValue) editor.element.value = nextValue;
        this._positionPersistentTextEditor(nodeId);
        return editor.element;
    }

    _positionPersistentTextEditor(nodeId) {
        const editor = this._textNodeEditors.get(nodeId);
        const entry = this.items.get(nodeId);
        if (!editor?.element?.isConnected || !entry?.group || entry.data?.nodeType !== 'text') return;
        const scale = this.stage.scaleX();
        const data = entry.data;
        const width = Number(data.width) || OP_NODE_WIDTH;
        const visible = isCanvasTextContentVisible(scale, width - 22);
        editor.element.hidden = !visible;
        if (editor.resizeHandle) editor.resizeHandle.hidden = !visible;
        editor.element.setAttribute('aria-hidden', visible ? 'false' : 'true');
        editor.element.tabIndex = visible ? 0 : -1;
        if (editor.resizeHandle) editor.resizeHandle.tabIndex = visible ? 0 : -1;
        if (!visible) return;
        const height = Number(data.height) || OP_NODE_HEIGHT;
        const footerY = height;
        const left = this.stage.x() + (entry.group.x() + 11) * scale;
        const top = this.stage.y() + (entry.group.y() + this._opPromptTop(data) - 2) * scale;
        const editorWidth = Math.max(120, (width - 22) * scale);
        const editorHeight = Math.max(58, (footerY - this._opPromptTop(data) - 4) * scale);
        Object.assign(editor.element.style, {
            left: `${left}px`,
            top: `${top}px`,
            width: `${editorWidth}px`,
            height: `${editorHeight}px`,
            fontSize: `${getCanvasTextFontSize(scale)}px`
        });
        if (editor.resizeHandle) {
            const nodeRight = this.stage.x() + (entry.group.x() + width) * scale;
            const nodeBottom = this.stage.y() + (entry.group.y() + height) * scale;
            Object.assign(editor.resizeHandle.style, {
                left: `${nodeRight - 8}px`,
                top: `${nodeBottom - 8}px`
            });
        }
    }

    _resizePersistentTextNode(nodeId, width, height, { commit = false } = {}) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.nodeType !== 'text') return false;
        const nextWidth = Math.round(Math.max(TEXT_NODE_MIN_WIDTH, Math.min(TEXT_NODE_MAX_WIDTH, Number(width) || TEXT_NODE_MIN_WIDTH)));
        const nextHeight = Math.round(Math.max(TEXT_NODE_MIN_HEIGHT, Math.min(TEXT_NODE_MAX_HEIGHT, Number(height) || TEXT_NODE_MIN_HEIGHT)));
        if (nextWidth === Number(entry.data.width) && nextHeight === Number(entry.data.height)) return false;
        entry.data.width = nextWidth;
        entry.data.height = nextHeight;
        this.refreshOpNode(nodeId);
        if (commit) {
            this.graphView?.sync();
            this._refreshCanvasBoundary();
            this.emit('change');
        }
        return true;
    }

    _startPersistentTextNodeResize(nodeId, event) {
        if (event.button !== 0) return;
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.nodeType !== 'text') return;
        event.preventDefault();
        event.stopPropagation();
        this._activeTextNodeResizeStop?.();
        this.selectItem(nodeId, event.ctrlKey || event.metaKey || event.shiftKey);

        const scale = Math.max(0.01, this.stage.scaleX() || 1);
        const startX = event.clientX;
        const startY = event.clientY;
        const startWidth = Number(entry.data.width) || OP_NODE_WIDTH;
        const startHeight = Number(entry.data.height) || OP_NODE_HEIGHTS.text;
        let changed = false;
        const move = moveEvent => {
            changed = this._resizePersistentTextNode(
                nodeId,
                startWidth + (moveEvent.clientX - startX) / scale,
                startHeight + (moveEvent.clientY - startY) / scale
            ) || changed;
        };
        const stop = () => {
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', stop, true);
            window.removeEventListener('pointercancel', stop, true);
            window.removeEventListener('blur', stop);
            document.body.classList.remove('text-node-resizing');
            this._activeTextNodeResizeStop = null;
            if (!changed) return;
            this.graphView?.sync();
            this._refreshCanvasBoundary();
            this.emit('change');
        };
        this._activeTextNodeResizeStop = stop;
        document.body.classList.add('text-node-resizing');
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', stop, true);
        window.addEventListener('pointercancel', stop, true);
        window.addEventListener('blur', stop);
    }

    _syncPersistentTextEditors() {
        this._textNodeEditors.forEach((_editor, nodeId) => {
            const data = this.items.get(nodeId)?.data;
            if (!data || data.nodeType !== 'text') this._removePersistentTextEditor(nodeId);
        });
        this.items.forEach((entry, nodeId) => {
            if (entry?.data?.kind === 'op' && entry.data.nodeType === 'text') {
                this._ensurePersistentTextEditor(nodeId);
            }
        });
    }

    _removePersistentTextEditor(nodeId) {
        clearTimeout(this._textNodeChangeTimers.get(nodeId));
        this._textNodeChangeTimers.delete(nodeId);
        const editor = this._textNodeEditors.get(nodeId);
        editor?.element?.remove();
        editor?.resizeHandle?.remove();
        this._textNodeEditors.delete(nodeId);
    }

    _removeAllPersistentTextEditors() {
        this._activeTextNodeResizeStop?.();
        this._textNodeEditors.forEach(editor => {
            editor.element?.remove();
            editor.resizeHandle?.remove();
        });
        this._textNodeEditors.clear();
        this._textNodeChangeTimers.forEach(timer => clearTimeout(timer));
        this._textNodeChangeTimers.clear();
    }

    openInlineOpPromptEditor(nodeId) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.kind !== 'op') return;
        const { data, group } = entry;
        if (!['text', 'image', 'video'].includes(data.nodeType)) return;
        if (data.nodeType === 'text') {
            const textarea = this._ensurePersistentTextEditor(nodeId);
            textarea?.focus();
            if (textarea) textarea.setSelectionRange(textarea.value.length, textarea.value.length);
            return;
        }
        if (this._activeOpPromptEditor?.nodeId === nodeId) {
            this._activeOpPromptEditor.element.focus();
            return;
        }
        this._closeMediaTitleEditor();
        this._closeInlineOpPromptEditor();

        data.config = data.config || {};
        const field = data.nodeType === 'text' ? 'text' : 'prompt';
        const originalValue = String(data.config[field] || '');
        const textarea = document.createElement('textarea');
        textarea.className = 'op-inline-prompt-editor';
        textarea.value = originalValue;
        textarea.placeholder = data.nodeType === 'text' ? '输入 Prompt 文本' : '描述要生成的内容';
        textarea.spellcheck = false;
        textarea.setAttribute('aria-label', data.nodeType === 'text' ? 'Prompt 文本' : '生成提示词');
        this.opInlineLayer.appendChild(textarea);
        group.draggable(false);
        this._activeOpPromptEditor = {
            nodeId,
            element: textarea,
            group,
            data,
            field,
            originalValue,
            changed: false
        };
        this._positionOpPromptEditor();

        ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel'].forEach(type => {
            textarea.addEventListener(type, inputEvent => inputEvent.stopPropagation());
        });
        textarea.addEventListener('input', () => {
            const active = this._activeOpPromptEditor;
            if (!active || active.element !== textarea) return;
            active.changed = textarea.value !== originalValue;
            data.config[field] = textarea.value;
            const promptText = group.findOne('.opPromptText');
            if (promptText) {
                promptText.text(textarea.value || '点击输入提示词…');
                promptText.fill(textarea.value ? '#d9dade' : '#74777d');
                group.getLayer()?.batchDraw();
            }
        });
        textarea.addEventListener('keydown', keyEvent => {
            keyEvent.stopPropagation();
            if (keyEvent.key === 'Escape') {
                keyEvent.preventDefault();
                this._closeInlineOpPromptEditor({ commit: false });
            } else if (keyEvent.key === 'Enter' && (keyEvent.ctrlKey || keyEvent.metaKey)) {
                keyEvent.preventDefault();
                this._closeInlineOpPromptEditor();
            }
        });
        textarea.addEventListener('blur', () => {
            setTimeout(() => {
                if (this._activeOpPromptEditor?.element === textarea) this._closeInlineOpPromptEditor();
            }, 0);
        });
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }

    _positionOpPromptEditor() {
        const active = this._activeOpPromptEditor;
        if (!active?.element?.isConnected) return;
        const entry = this.items.get(active.nodeId);
        if (!entry?.group) {
            this._closeInlineOpPromptEditor({ commit: false });
            return;
        }
        const scale = this.stage.scaleX();
        const data = entry.data;
        const width = Number(data.width) || OP_NODE_WIDTH;
        const height = Number(data.height) || OP_NODE_HEIGHT;
        const footerY = height - OP_NODE_FOOTER_HEIGHT;
        Object.assign(active.element.style, {
            left: `${this.stage.x() + (entry.group.x() + 11) * scale}px`,
            top: `${this.stage.y() + (entry.group.y() + this._opPromptTop(data) - 2) * scale}px`,
            width: `${Math.max(120, (width - 22) * scale)}px`,
            height: `${Math.max(58, (footerY - this._opPromptTop(data) - 4) * scale)}px`,
            fontSize: `${Math.max(11, Math.min(20, 13 * scale))}px`
        });
    }

    _closeInlineOpPromptEditor({ commit = true } = {}) {
        const active = this._activeOpPromptEditor;
        if (!active) return;
        this._activeOpPromptEditor = null;
        if (!commit) active.data.config[active.field] = active.originalValue;
        active.element?.remove();
        active.group?.draggable(true);
        if (this.items.has(active.nodeId)) this.refreshOpNode(active.nodeId);
        if (commit && active.changed) this.emit('change');
    }

    openMediaTitleEditor(nodeId) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || !this._canEditMediaTitle(entry.data)) return;
        if (this._activeMediaTitleEditor?.nodeId === nodeId) {
            this._activeMediaTitleEditor.element.focus();
            this._activeMediaTitleEditor.element.select();
            return;
        }

        this._closeGenerationComposer({ commit: true });
        this._closeInlineOpPromptEditor();
        this._closeMediaTitleEditor();
        const { data, group } = entry;
        const originalCustomName = Object.prototype.hasOwnProperty.call(data, 'displayName')
            ? data.displayName
            : undefined;
        const originalValue = this._mediaDisplayName(data);
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'media-title-inline-editor';
        input.value = originalValue;
        input.maxLength = 160;
        input.spellcheck = false;
        input.setAttribute('aria-label', this._getItemMediaType(data) === 'video' ? '视频名称' : '图片名称');
        this.opInlineLayer.appendChild(input);
        group.draggable(false);
        this._activeMediaTitleEditor = {
            nodeId,
            element: input,
            group,
            data,
            originalCustomName,
            originalValue
        };
        const closeOutside = event => {
            if (!input.contains(event.target)) this._closeMediaTitleEditor();
        };
        this._activeMediaTitleEditor.closeOutside = closeOutside;
        document.addEventListener('pointerdown', closeOutside, true);
        this._positionMediaTitleEditor();

        ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel'].forEach(type => {
            input.addEventListener(type, inputEvent => inputEvent.stopPropagation());
        });
        input.addEventListener('keydown', keyEvent => {
            keyEvent.stopPropagation();
            if (keyEvent.isComposing || keyEvent.keyCode === 229) return;
            if (keyEvent.key === 'Escape') {
                keyEvent.preventDefault();
                this._closeMediaTitleEditor({ commit: false });
            } else if (keyEvent.key === 'Enter') {
                keyEvent.preventDefault();
                this._closeMediaTitleEditor();
            }
        });
        input.addEventListener('blur', () => {
            setTimeout(() => {
                if (this._activeMediaTitleEditor?.element === input) this._closeMediaTitleEditor();
            }, 0);
        });
        input.focus();
        input.select();
    }

    _positionMediaTitleEditor() {
        const active = this._activeMediaTitleEditor;
        if (!active?.element?.isConnected) return;
        const entry = this.items.get(active.nodeId);
        if (!entry?.group) {
            this._closeMediaTitleEditor({ commit: false });
            return;
        }
        const scale = this.stage.scaleX();
        const width = Number(entry.data.width) || IMAGE_DEFAULT_WIDTH;
        Object.assign(active.element.style, {
            left: `${this.stage.x() + (entry.group.x() + 18) * scale}px`,
            top: `${this.stage.y() + (entry.group.y() - 29) * scale}px`,
            width: `${Math.max(72, (width - 18) * scale)}px`,
            height: `${Math.max(24, 22 * scale)}px`,
            fontSize: `${Math.max(11, Math.min(20, 13 * scale))}px`
        });
    }

    _closeMediaTitleEditor({ commit = true } = {}) {
        const active = this._activeMediaTitleEditor;
        if (!active) return;
        this._activeMediaTitleEditor = null;
        document.removeEventListener('pointerdown', active.closeOutside, true);

        if (commit) {
            const nextName = String(active.element?.value || '').trim();
            if (!nextName || (active.originalCustomName === undefined && nextName === active.originalValue)) {
                delete active.data.displayName;
            } else {
                active.data.displayName = nextName;
            }
        } else if (active.originalCustomName === undefined) {
            delete active.data.displayName;
        } else {
            active.data.displayName = active.originalCustomName;
        }

        const before = active.originalCustomName === undefined ? '' : String(active.originalCustomName || '').trim();
        const after = String(active.data.displayName || '').trim();
        const changed = before !== after;
        active.element?.remove();
        active.group?.draggable(true);
        if (this.items.has(active.nodeId)) {
            this._syncExternalNodeTitle(active.group, active.data, this._getItemMediaType(active.data));
            active.group.getLayer()?.batchDraw();
        }
        if (commit && changed) this.emit('change');
    }

    _opConfigSummary(data, def) {
        const fields = this._opConfigFields(data, def);
        if (!fields.length) return '点击运行，双击打开参数';
        if (data.nodeType === 'image' || data.nodeType === 'video' || data.nodeType === 'text') {
            return '双击填写提示词或连接上游节点';
        }
        return fields
            .map(field => {
                const value = data.config?.[field.key];
                const shown = (value === '' || value == null) ? '—' : String(value);
                return `${field.label || field.key}: ${shown}`;
            })
            .join('\n');
    }

    _opConfigFields(data, def, config = data.config || {}) {
        const profile = data.nodeType === 'video'
            ? this.options.getVideoModelProfile?.(config)
            : null;
        const imageProvider = data.nodeType === 'image'
            ? this.options.getImageProvider?.(config)
            : null;
        const gptImage2 = data.nodeType === 'image'
            && isGptImage2Model(config.model || imageProvider?.model);
        return (def.config || [])
            .filter(field => {
                if (field.gptImage2Only) return gptImage2;
                if (!profile) return true;
                if (field.key === 'ratio') return (profile.ratios || []).length > 0;
                if (field.key === 'resolution') return (profile.resolutions || []).length > 0;
                if (field.key === 'duration') return (profile.durations || []).length > 0;
                if (field.key === 'cameraFixed') return profile.supportsCameraFixed !== false;
                if (field.key === 'generateAudio') return profile.supportsGeneratedAudio !== false;
                if (field.key === 'webSearch') return profile.supportsWebSearch === true;
                if (field.key === 'watermark') return profile.supportsWatermark !== false;
                return true;
            })
            .map(field => {
                if (!profile) return field;
                if (field.key === 'ratio') {
                    return { ...field, options: profile.ratios, default: profile.defaultRatio ?? field.default };
                }
                if (field.key === 'resolution') {
                    return { ...field, options: profile.resolutions, default: profile.defaultResolution ?? field.default };
                }
                if (field.key === 'duration') {
                    return { ...field, options: profile.durations, default: profile.defaultDuration ?? field.default };
                }
                return field;
            });
    }

    openGenerationComposer(nodeId, options = {}) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.kind !== 'op' || !['image', 'video'].includes(entry.data.nodeType)) return;
        const { data } = entry;
        data.config = data.config || {};
        this._closeGenerationComposer({ commit: true, keepReferencePick: true });
        if (data.generation && !data.generation.promptDraftConfig
            && data.config.prompt === data.generation.prompt
            && withoutReferenceCitationGuide(data.config.prompt, data.config) !== data.config.prompt) {
            data.config = mergeImageNodePromptConfig(data.config, { generation: data.generation });
        }
        this._closeGenerationTypeMenu();
        this._closeOpQuickMenu();
        this._closeOpPromptPresetMenu();
        this._removeOpNodeEditor();

        const composer = document.createElement('section');
        composer.className = 'generation-composer';
        composer.setAttribute('role', 'dialog');
        composer.setAttribute('aria-label', data.nodeType === 'video' ? '视频生成设置' : '图片生成设置');
        composer.innerHTML = `
            ${data.nodeType === 'video' ? `
                <div class="generation-composer-prompt-length" data-prompt-length>
                    <span class="generation-composer-length-warning" data-prompt-length-warning role="status"></span>
                    <span data-prompt-length-count aria-label="提示词字数">0/5000</span>
                </div>
            ` : ''}
            <div class="generation-composer-reference-row">
                <div class="generation-composer-reference-scroll">
                    <div class="generation-composer-references" data-reference-list></div>
                </div>
                ${data.nodeType === 'image' ? `
                    <button class="generation-composer-upstream-plan" type="button" data-upstream-plan hidden
                        title="规划上游提示词" aria-label="规划上游提示词" aria-haspopup="dialog">
                        <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-sparkles"></use></svg>
                        <span>规划上游提示词</span>
                    </button>
                ` : ''}
            </div>
            <div class="generation-composer-prompt-shell">
                <div class="generation-composer-prompt" data-prompt contenteditable="true" role="textbox" aria-label="提示词" aria-multiline="true" spellcheck="false"></div>
            </div>
            <div class="generation-composer-options" data-option-row></div>
            <div class="generation-composer-footer">
                <button class="generation-composer-trigger generation-composer-model" type="button" data-model title="选择 API 和模型" aria-label="选择 API 和模型" aria-haspopup="dialog">
                    <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-models"></use></svg>
                    <span data-model-label></span>
                    <span class="generation-composer-trigger-arrow" aria-hidden="true">⌄</span>
                </button>
                <div class="generation-composer-parameters" data-parameters></div>
                <button class="generation-composer-agent-toggle" type="button" data-agent-mode role="switch"
                    title="Agent 规划模式" aria-label="Agent 规划模式">
                    <span>Agent 模式</span><i aria-hidden="true"></i>
                </button>
                <label class="generation-composer-count generation-composer-select" data-count-host title="生成数量"></label>
                <button class="generation-composer-submit" type="button" data-submit title="开始生成" aria-label="开始生成">
                    <svg viewBox="8 8 16 16" aria-hidden="true" focusable="false">
                        <path d="M10 17L16 11L22 17M16 11V22"></path>
                    </svg>
                </button>
            </div>
            <div class="generation-composer-sale-price" data-sale-price hidden>
                <span data-sale-site></span><strong data-sale-value></strong>
            </div>
            <div class="generation-composer-message" data-message aria-live="polite"></div>
        `;
        document.body.appendChild(composer);

        const active = {
            nodeId,
            anchorNodeId: options.anchorNodeId || nodeId,
            mediaSourceId: options.mediaSourceId || null,
            focusPrompt: options.focusPrompt !== false,
            element: composer,
            changed: false,
            closeOutside: null,
            closeOnKey: null,
            closeOutsideTimer: null,
            popover: null
        };
        this._generationComposer = active;
        this._bindGenerationComposerResize(active);

        const prompt = composer.querySelector('[data-prompt]');
        this._setGenerationComposerPromptValue(prompt, data.config.prompt || '');
        prompt.dataset.placeholder = data.nodeType === 'video'
            ? '描述你希望生成的视频，参考素材会通过连线传入'
            : '描述你希望生成的图片，参考素材会通过连线传入';
        ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel'].forEach(type => {
            prompt.addEventListener(type, event => event.stopPropagation());
        });
        prompt.addEventListener('input', () => {
            data.config.prompt = this._generationComposerPromptValue(prompt);
            if (data.config.promptTemplate?.appliedPrompt !== data.config.prompt) {
                delete data.config.promptTemplate;
            }
            const previousCitationIds = Array.isArray(data.config.referenceCitationIds)
                ? data.config.referenceCitationIds.join('\u0000')
                : '';
            const citationState = this._syncGenerationComposerCitationsFromPrompt(data, prompt);
            prompt.dataset.empty = data.config.prompt || citationState.selectedIds.size ? 'false' : 'true';
            this._syncGenerationComposerPromptLength(prompt);
            active.changed = true;
            if (previousCitationIds !== citationState.orderedIds.join('\u0000')) {
                this._renderGenerationComposerReferences(nodeId);
            }
            this._cacheMediaGenerationPromptDraft(data);
            this.emit('change');
        });
        prompt.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.isComposing) return;
            event.preventDefault();
            document.execCommand('insertText', false, '\n');
        });
        prompt.addEventListener('paste', event => {
            event.preventDefault();
            document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') || '');
        });
        composer.querySelector('.generation-composer-prompt-shell')?.addEventListener('click', event => {
            if (event.target !== event.currentTarget) return;
            this._focusGenerationComposerPromptEnd(prompt);
        });

        const model = composer.querySelector('[data-model]');
        this._syncGenerationComposerModelButton(nodeId);
        model.addEventListener('click', () => this._showGenerationComposerModelMenu(nodeId, model));

        const upstreamPlan = composer.querySelector('[data-upstream-plan]');
        upstreamPlan?.addEventListener('click', () => this._showGenerationComposerPromptMerge(nodeId, upstreamPlan));

        const agentToggle = composer.querySelector('[data-agent-mode]');
        const syncAgentToggle = () => {
            if (!agentToggle) return;
            const enabled = this.options.getImageIntentPipelineMode?.() !== 'off';
            agentToggle.setAttribute('aria-checked', String(enabled));
            agentToggle.classList.toggle('active', enabled);
        };
        syncAgentToggle();
        agentToggle?.addEventListener('click', async () => {
            if (agentToggle.disabled) return;
            const enable = agentToggle.getAttribute('aria-checked') !== 'true';
            agentToggle.disabled = true;
            agentToggle.classList.add('pending');
            try {
                const enabled = await this.options.setImageIntentPipelineEnabled?.(enable);
                if (enable && enabled) {
                    const context = this.prepareAgentGenerationContext(nodeId);
                    if (context) await this.options.prepareAgentFromNode?.(context);
                }
            } finally {
                agentToggle.disabled = false;
                agentToggle.classList.remove('pending');
                syncAgentToggle();
            }
        });

        this._syncGenerationComposerCount(nodeId);

        composer.querySelector('[data-submit]').addEventListener('click', () => this._runGeneratorFromComposer(nodeId));
        active.closeOutside = event => {
            if (active.resizeHandle?.contains(event.target)) return;
            const popover = active.popover;
            if (popover?.element?.contains(event.target)) return;
            if (composer.contains(event.target)) {
                if (!popover?.anchor?.contains(event.target)) this._closeGenerationComposerPopover(active);
                return;
            }
            if (this._activeNodeReferenceTargetId === nodeId && this.container.contains(event.target)) return;
            this._closeGenerationComposer({ commit: true });
        };
        active.closeOnKey = event => {
            if (event.key === 'Escape') {
                if (active.popover) {
                    this._closeGenerationComposerPopover(active);
                    return;
                }
                if (this._activeNodeReferenceTargetId === nodeId) {
                    this.endMediaReferencePick();
                    this._renderGenerationComposerReferences(nodeId);
                } else {
                    this._closeGenerationComposer({ commit: true });
                }
                return;
            }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                // 必须同时阻止冒泡：全局快捷键处理器（canvas.js 的 matchesShortcut
                // run 分支）也绑定了 Mod+Enter，而它的守卫只排除 INPUT/TEXTAREA/
                // contentEditable —— composer 默认 focusPrompt:false，焦点在 body 上，
                // 守卫放行。不拦的话一次 Ctrl+Enter 会同时触发两条运行路径：
                // 全局那一次先发起普通生成，随后 Agent 规划流程被
                // graph-runner 的「该节点链正在执行」顶掉（或反之弹出假错误）。
                event.stopPropagation();
                this._runGeneratorFromComposer(nodeId);
            }
        };
        active.closeOutsideTimer = setTimeout(() => {
            active.closeOutsideTimer = null;
            if (this._generationComposer !== active || !composer.isConnected) return;
            document.addEventListener('pointerdown', active.closeOutside, true);
        }, 0);
        document.addEventListener('keydown', active.closeOnKey, true);
        composer.addEventListener('scroll', () => this._positionGenerationComposerPopover(active));

        this._renderGenerationComposerReferences(nodeId);
        this._renderGenerationComposerParameters(nodeId);
        this._syncGenerationComposerStatus(nodeId);
        this._positionGenerationComposer();
        requestAnimationFrame(() => {
            this._positionGenerationComposer();
            if (active.focusPrompt) this._focusGenerationComposerPromptEnd(prompt);
        });
    }

    _generationComposerPromptValue(prompt) {
        if (!prompt) return '';
        const clone = prompt.cloneNode(true);
        clone.querySelectorAll('[data-citation-id]').forEach(citation => citation.remove());
        return String(clone.innerText || clone.textContent || '')
            .replace(/\u200B/g, '')
            .replace(/\u00a0/g, ' ')
            .replace(/\r\n/g, '\n');
    }

    _setGenerationComposerPromptValue(prompt, value) {
        if (!prompt) return;
        const text = String(value || '');
        const citations = [...prompt.querySelectorAll('[data-citation-id]')];
        prompt.replaceChildren(document.createTextNode(text), ...citations);
        citations.forEach(citation => this._ensureGenerationComposerCitationCaret(citation));
        prompt.dataset.empty = text || citations.length ? 'false' : 'true';
        this._syncGenerationComposerPromptLength(prompt);
    }

    _syncGenerationComposerPromptLength(prompt) {
        const composer = prompt?.closest?.('.generation-composer');
        const meter = composer?.querySelector('[data-prompt-length]');
        if (!meter) return;
        const length = Array.from(this._generationComposerPromptValue(prompt)).length;
        const exceeded = length > 5000;
        const changed = meter.classList.contains('is-over-limit') !== exceeded;
        meter.querySelector('[data-prompt-length-count]').textContent = `${length}/5000`;
        meter.querySelector('[data-prompt-length-warning]').textContent = exceeded ? '字数超5000可能导致生成失败' : '';
        meter.classList.toggle('is-over-limit', exceeded);
        if (changed && this._generationComposer?.element === composer) this._positionGenerationComposer();
    }

    _focusGenerationComposerPromptEnd(prompt) {
        if (!prompt) return;
        prompt.focus({ preventScroll: true });
        const selection = window.getSelection();
        if (!selection) return;
        const range = document.createRange();
        range.selectNodeContents(prompt);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
    }

    _focusGenerationComposerPromptAfterCitation(prompt, citation) {
        if (!prompt || !citation) return;
        prompt.focus({ preventScroll: true });
        const next = this._ensureGenerationComposerCitationCaret(citation);
        const selection = window.getSelection();
        if (!selection) return;
        const range = document.createRange();
        range.setStart(next, GENERATION_COMPOSER_CARET_ANCHOR.length);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
    }

    _ensureGenerationComposerCitationCaret(citation) {
        let next = citation.nextSibling;
        if (!next || next.nodeType !== Node.TEXT_NODE) {
            next = document.createTextNode(GENERATION_COMPOSER_CARET_ANCHOR);
            citation.after(next);
        } else if (!next.nodeValue?.startsWith(GENERATION_COMPOSER_CARET_ANCHOR)) {
            next.nodeValue = GENERATION_COMPOSER_CARET_ANCHOR + (next.nodeValue || '');
        }
        return next;
    }

    _renderGenerationComposerReferences(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const host = active.element.querySelector('[data-reference-list]');
        if (!host) return;
        host.replaceChildren();

        const references = this._opReferenceEntries(data);
        const profile = data.nodeType === 'video'
            ? this._normalizeVideoConfigForProfile(data.config || {})
            : null;
        const referenceLimits = data.nodeType === 'video'
            ? this._getVideoReferenceLimitsForConfig(data.config || {}, profile)
            : null;
        const overflowIds = new Set(this._getVideoReferenceOverflow(data, profile));
        const citationState = this._generationComposerCitationState(data, references);
        references.forEach(({ connection, source }, index) => {
            const tile = document.createElement('div');
            tile.className = 'generation-composer-reference has-annotation';
            tile.title = this._fileNameFromPath(source.filePath) || `参考素材 ${index + 1}`;
            const mediaType = this._getItemMediaType(source);
            if (overflowIds.has(connection.id)) {
                tile.classList.add('is-over-limit');
                tile.title += ' · 超出当前模型限制，请移除或切换模型';
            }
            const preview = document.createElement('span');
            preview.className = 'generation-composer-reference-preview';
            // 三类参考素材共用同一编号来源，避免 UI 标签与实际上传顺序错位。
            if (this._isCitableReference(source)) {
                const referenceLabel = citationState.labelsById.get(connection.id);
                if (mediaType === 'image') {
                    const image = document.createElement('img');
                    image.src = `local-res://${encodeURIComponent(resolveCanvasFilePath(this._referenceFilePath(source)))}`;
                    image.alt = '';
                    preview.appendChild(image);
                } else {
                    preview.innerHTML = `<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#${mediaType === 'audio' ? 'icon-audio' : 'icon-video'}"></use></svg>`;
                }
                tile.classList.add('citable');
                tile.classList.toggle('cited', citationState.selectedIds.has(connection.id));
                tile.tabIndex = 0;
                tile.setAttribute('role', 'button');
                tile.setAttribute('aria-label', `引用${referenceLabel}`);
                tile.title = `点击引用${referenceLabel} · ${tile.title}`;
                const addCitation = () => this._addGenerationComposerCitation(nodeId, connection.id);
                tile.addEventListener('pointerdown', event => {
                    if (event.target.closest('button')) return;
                    event.preventDefault();
                });
                tile.addEventListener('click', addCitation);
                tile.addEventListener('keydown', event => {
                    if (event.target !== tile) return;
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    addCitation();
                });
            } else {
                const iconId = mediaType === 'audio' ? 'icon-audio' : 'icon-video';
                preview.innerHTML = `<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#${iconId}"></use></svg>`;
            }
            tile.appendChild(preview);
            const caption = document.createElement('label');
            caption.className = 'generation-composer-reference-annotation';
            caption.addEventListener('pointerdown', event => event.stopPropagation());
            caption.addEventListener('click', event => event.stopPropagation());
            const referenceLabel = citationState.labelsById.get(connection.id)
                || { image: '图片', video: '视频', audio: '音频' }[mediaType] || '素材';
            const labelText = document.createElement('b');
            labelText.textContent = referenceLabel;
            const annotation = document.createElement('input');
            annotation.type = 'text';
            annotation.maxLength = 80;
            annotation.value = normalizeReferenceAnnotation(source.referenceAnnotation);
            annotation.placeholder = '标注用途';
            annotation.title = `为${referenceLabel}标注用途`;
            annotation.setAttribute('aria-label', `为${referenceLabel}标注用途`);
            for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'keydown']) {
                annotation.addEventListener(type, event => event.stopPropagation());
            }
            annotation.addEventListener('input', () => {
                source.referenceAnnotation = annotation.value.slice(0, 80);
                active.changed = true;
            });
            annotation.addEventListener('change', async () => {
                annotation.value = await this._saveReferenceAnnotation(source, annotation.value);
                this._renderGenerationComposerCitations(nodeId, references);
                this._cacheMediaGenerationPromptDraft(data);
            });
            caption.append(labelText, annotation);
            tile.appendChild(caption);
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'generation-composer-reference-remove';
            remove.title = '移除参考素材';
            remove.setAttribute('aria-label', `移除${referenceLabel}`);
            remove.textContent = '×';
            remove.addEventListener('pointerdown', event => {
                event.preventDefault();
                event.stopPropagation();
            });
            remove.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                this._removeGenerationComposerReference(nodeId, connection.id);
            });
            tile.appendChild(remove);
            host.appendChild(tile);
        });

        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'generation-composer-reference-add';
        const referenceLimitText = referenceLimits
            ? Object.entries(referenceLimits)
                .filter(([, limit]) => Number(limit) > 0)
                .map(([type, limit]) => `${{ image: '图片', video: '视频', audio: '音频' }[type]}最多${limit}`)
                .join('、')
            : '';
        add.title = referenceLimitText
            ? `从画布选择参考素材（${referenceLimitText}）`
            : '从画布选择参考素材';
        add.setAttribute('aria-label', referenceLimitText ? `添加参考素材，${referenceLimitText}` : '添加参考素材');
        add.innerHTML = '<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-add"></use></svg>';
        add.classList.toggle('active', this._activeNodeReferenceTargetId === nodeId);
        if (referenceLimits && !Object.values(referenceLimits).some(limit => Number(limit) > 0)) {
            add.disabled = true;
        }
        add.addEventListener('click', () => {
            if (data.composerDraft && !this._materializeMediaComposerDraft(nodeId)) return;
            if (this._activeNodeReferenceTargetId === nodeId) this.endMediaReferencePick();
            else this.beginNodeReferencePick(nodeId);
            this._renderGenerationComposerReferences(nodeId);
        });
        host.appendChild(add);
        this._renderGenerationComposerCitations(nodeId, references);
        this._syncGenerationComposerPromptMergeButton(nodeId);
        this._syncGenerationComposerSalePrice(nodeId);
        this._positionGenerationComposer();
    }

    _removeGenerationComposerReference(nodeId, connectionId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return false;
        const reference = this._opReferenceEntries(data).find(entry => entry.connection.id === connectionId);
        if (!reference) return false;
        const state = this._generationComposerCitationState(data);
        data.config.referenceCitationOccurrences = state.occurrences.filter(entry =>
            entry.connectionId !== connectionId && entry.sourceNodeId !== reference.source.id);
        data.config.referenceCitationIds = state.orderedIds.filter(id => id !== connectionId);
        if (reference.connection.transient) {
            const sourceId = reference.source.id;
            if (data.composerSourceItemId === sourceId) data.composerUseSourceAsReference = false;
            data.composerReferenceItemIds = (data.composerReferenceItemIds || []).filter(id => id !== sourceId);
            data.composerReferenceConnections = (data.composerReferenceConnections || []).filter(entry => entry.nodeId !== sourceId);
            data.composerExcludedSourceIds = [...new Set([...(data.composerExcludedSourceIds || []), sourceId])];
        } else {
            this.graphView?.disconnect(connectionId);
        }
        active.changed = true;
        this._renderGenerationComposerReferences(nodeId);
        this._cacheMediaGenerationPromptDraft(data);
        this.emit('change');
        return true;
    }

    _generationReferenceLabel(mediaType, index) {
        return referenceMaterialLabel(mediaType, index);
    }

    _referenceFilePath(source) {
        return String(this._copyableFilePath(source) || source?.filePath || '').trim();
    }

    _isCitableReference(source) {
        return ['image', 'video', 'audio'].includes(this._getItemMediaType(source))
            && Boolean(this._referenceFilePath(source));
    }

    _generationComposerCitationState(data, references = this._opReferenceEntries(data)) {
        data.config = data.config || {};
        const citableReferences = references.filter(({ source }) => this._isCitableReference(source));
        const pathsByType = new Map();
        const labelsById = new Map(citableReferences.map(({ connection, source }) => {
            const mediaType = this._getItemMediaType(source);
            if (!pathsByType.has(mediaType)) pathsByType.set(mediaType, []);
            const paths = pathsByType.get(mediaType);
            const filePath = this._referenceFilePath(source);
            if (!paths.includes(filePath)) paths.push(filePath);
            return [connection.id, this._generationReferenceLabel(mediaType, paths.indexOf(filePath))];
        }));
        const configuredIds = Array.isArray(data.config.referenceCitationIds)
            ? data.config.referenceCitationIds
            : [];
        const occurrences = (Array.isArray(data.config.referenceCitationOccurrences)
            ? data.config.referenceCitationOccurrences
            : configuredIds.map(connectionId => ({
                id: crypto.randomUUID(), connectionId,
                offset: data.config.referenceCitationOffsets?.[connectionId]
            }))).map(entry => {
                if (!entry) return null;
                const reference = entry.sourceNodeId
                    ? citableReferences.find(({ source }) => source.id === entry.sourceNodeId)
                    : citableReferences.find(({ connection }) => connection.id === entry.connectionId);
                return reference ? { ...entry, connectionId: reference.connection.id, sourceNodeId: reference.source.id,
                    annotation: normalizeReferenceAnnotation(reference.source.referenceAnnotation), missing: false }
                    : { ...entry, missing: true };
            }).filter(Boolean);
        data.config.referenceCitationOccurrences = occurrences;
        const selectedIds = new Set(occurrences.map(entry => entry.connectionId));
        const orderedIds = citableReferences
            .map(({ connection }) => connection.id)
            .filter(id => selectedIds.has(id));
        const configuredOffsets = data.config.referenceCitationOffsets
            && typeof data.config.referenceCitationOffsets === 'object'
            ? data.config.referenceCitationOffsets
            : {};
        const offsets = {};
        orderedIds.forEach(id => {
            const offset = Number(configuredOffsets[id]);
            if (Number.isFinite(offset) && offset >= 0) offsets[id] = offset;
        });
        const labels = orderedIds.map(id => labelsById.get(id));
        data.config.referenceCitationIds = orderedIds;
        data.config.referenceCitationLabels = labels;
        data.config.referenceCitationAnnotations = Object.fromEntries(citableReferences
            .filter(({ connection, source }) => orderedIds.includes(connection.id) && normalizeReferenceAnnotation(source.referenceAnnotation))
            .map(({ connection, source }) => [connection.id, normalizeReferenceAnnotation(source.referenceAnnotation)]));
        data.config.referenceCitationOffsets = offsets;
        return { citableReferences, imageReferences: citableReferences, labelsById,
            selectedIds: new Set(orderedIds), orderedIds, labels, offsets, occurrences };
    }

    _addGenerationComposerCitation(nodeId, connectionId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const state = this._generationComposerCitationState(data);
        const index = state.citableReferences.findIndex(({ connection }) => connection.id === connectionId);
        if (index < 0) return;
        const prompt = active.element.querySelector('[data-prompt]');
        const citation = this._createGenerationComposerCitation(
            nodeId, connectionId, state.labelsById.get(connectionId), crypto.randomUUID()
        );
        this._insertGenerationComposerCitation(prompt, citation, undefined, this._generationComposerPromptSelection(prompt));
        this._syncGenerationComposerCitationsFromPrompt(data, prompt);
        active.changed = true;
        this._renderGenerationComposerReferences(nodeId);
        this._focusGenerationComposerPromptAfterCitation(prompt, citation);
        this._cacheMediaGenerationPromptDraft(data);
        this.emit('change');
    }

    _renderGenerationComposerCitations(nodeId, references = null) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const prompt = active.element.querySelector('[data-prompt]');
        if (!prompt) return;
        const state = this._generationComposerCitationState(data, references || this._opReferenceEntries(data));
        const labelsById = state.labelsById;
        const existingById = new Map();
        const occurrencesById = new Map(state.occurrences.map(entry => [entry.id, entry]));
        prompt.querySelectorAll('[data-citation-id]').forEach(citation => {
            const occurrenceId = citation.dataset.citationOccurrenceId;
            const occurrence = occurrencesById.get(occurrenceId);
            if (!occurrence || existingById.has(occurrenceId)) {
                citation.remove();
                return;
            }
            citation.dataset.citationId = occurrence.connectionId;
            const label = occurrence.missing ? '引用失联' : labelsById.get(occurrence.connectionId);
            const reference = state.citableReferences.find(entry => entry.source.id === occurrence.sourceNodeId);
            const annotation = normalizeReferenceAnnotation(reference?.source.referenceAnnotation || occurrence.annotation);
            citation.textContent = occurrence.missing ? label : (annotation ? `${annotation} · ${label}` : label);
            citation.classList.toggle('is-missing', occurrence.missing === true);
            citation.dataset.referencePath = reference ? this._referenceFilePath(reference.source) : '';
            citation.dataset.referenceMediaType = reference ? this._getItemMediaType(reference.source) : '';
            citation.title = occurrence.missing ? '素材已失联，点击移除此引用' : `取消引用${label}`;
            citation.setAttribute('aria-label', `取消引用${label}`);
            existingById.set(occurrenceId, citation);
        });

        const missing = state.occurrences.filter(entry => !existingById.has(entry.id));
        for (let index = missing.length - 1; index >= 0; index -= 1) {
            const entry = missing[index];
            const label = entry.missing ? '引用失联' : labelsById.get(entry.connectionId);
            const reference = state.citableReferences.find(candidate => candidate.source.id === entry.sourceNodeId);
            const annotation = normalizeReferenceAnnotation(reference?.source.referenceAnnotation || entry.annotation);
            const pill = this._createGenerationComposerCitation(nodeId, entry.connectionId,
                entry.missing ? label : (annotation ? `${annotation} · ${label}` : label), entry.id);
            pill.classList.toggle('is-missing', entry.missing === true);
            if (entry.missing) pill.title = '素材已失联，点击移除此引用';
            pill.dataset.referencePath = reference ? this._referenceFilePath(reference.source) : '';
            pill.dataset.referenceMediaType = reference ? this._getItemMediaType(reference.source) : '';
            this._insertGenerationComposerCitation(
                prompt,
                pill,
                Number.isFinite(entry.offset) ? entry.offset : this._generationComposerPromptValue(prompt).length
            );
            existingById.set(entry.id, pill);
        }
        const synced = this._syncGenerationComposerCitationsFromPrompt(data, prompt);
        prompt.dataset.empty = this._generationComposerPromptValue(prompt) || synced.selectedIds.size
            ? 'false'
            : 'true';
    }

    _createGenerationComposerCitation(nodeId, connectionId, label, occurrenceId) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'generation-composer-citation';
        pill.dataset.citationId = connectionId;
        pill.dataset.citationOccurrenceId = occurrenceId;
        pill.contentEditable = 'false';
        pill.textContent = label;
        pill.title = `取消引用${label}`;
        pill.setAttribute('aria-label', `取消引用${label}`);
        const closePreview = () => pill.querySelector('.generation-citation-preview')?.remove();
        pill.addEventListener('mouseenter', () => {
            closePreview();
            const filePath = pill.dataset.referencePath;
            if (!filePath || pill.dataset.referenceMediaType !== 'image') return;
            const preview = document.createElement('img');
            preview.className = 'generation-citation-preview';
            preview.setAttribute('popover', 'manual');
            preview.alt = '';
            preview.src = 'local-res://' + encodeURIComponent(filePath);
            preview.addEventListener('error', closePreview, { once: true });
            pill.appendChild(preview);
            const bounds = pill.getBoundingClientRect();
            preview.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - 208))}px`;
            preview.style.top = `${bounds.top > 166 ? bounds.top - 158 : bounds.bottom + 8}px`;
            preview.showPopover();
        });
        pill.addEventListener('mouseleave', closePreview);
        pill.addEventListener('pointerdown', event => {
            closePreview();
            event.preventDefault();
            event.stopPropagation();
        });
        pill.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            const active = this._generationComposer;
            const data = this.items.get(nodeId)?.data;
            if (active?.nodeId !== nodeId || !data) return;
            const prompt = active.element.querySelector('[data-prompt]');
            pill.remove();
            this._syncGenerationComposerCitationsFromPrompt(data, prompt);
            active.changed = true;
            this._renderGenerationComposerReferences(nodeId);
            this._cacheMediaGenerationPromptDraft(data);
            this.emit('change');
        });
        return pill;
    }

    _generationComposerPromptSelection(prompt) {
        const selection = window.getSelection();
        if (!selection?.rangeCount) return null;
        const range = selection.getRangeAt(0);
        const common = range.commonAncestorContainer;
        if (common !== prompt && !prompt.contains(common)) return null;
        const element = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
        if (element?.closest?.('[data-citation-id]')) return null;
        return range.cloneRange();
    }

    _insertGenerationComposerCitation(prompt, citation, offset, selectionRange = null) {
        const textPosition = Number.isFinite(offset)
            ? this._generationComposerTextPosition(prompt, offset)
            : null;
        const range = document.createRange();
        if (textPosition) {
            range.setStart(textPosition.node, textPosition.offset);
        } else if (selectionRange) {
            range.setStart(selectionRange.endContainer, selectionRange.endOffset);
        } else {
            range.selectNodeContents(prompt);
            range.collapse(false);
        }
        range.collapse(true);
        range.insertNode(citation);
        this._ensureGenerationComposerCitationCaret(citation);
    }

    _generationComposerTextPosition(prompt, requestedOffset) {
        let remaining = Math.max(0, Number(requestedOffset) || 0);
        const walker = document.createTreeWalker(prompt, NodeFilter.SHOW_TEXT, {
            acceptNode: node => node.parentElement?.closest?.('[data-citation-id]')
                ? NodeFilter.FILTER_REJECT
                : NodeFilter.FILTER_ACCEPT
        });
        let node = walker.nextNode();
        let last = null;
        while (node) {
            last = node;
            const value = node.nodeValue || '';
            const length = value.replace(/\u200B/g, '').length;
            if (remaining <= length) {
                let rawOffset = 0;
                let visibleOffset = 0;
                while (rawOffset < value.length && visibleOffset < remaining) {
                    if (value[rawOffset] !== GENERATION_COMPOSER_CARET_ANCHOR) visibleOffset += 1;
                    rawOffset += 1;
                }
                return { node, offset: rawOffset };
            }
            remaining -= length;
            node = walker.nextNode();
        }
        return last ? { node: last, offset: last.nodeValue?.length || 0 } : null;
    }

    _generationComposerCitationOffsets(prompt) {
        const offsets = {};
        let textOffset = 0;
        const visit = node => {
            if (node.nodeType === Node.TEXT_NODE) {
                textOffset += (node.nodeValue || '').replace(/\u200B/g, '').length;
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            if (node.matches('[data-citation-id]')) {
                offsets[node.dataset.citationOccurrenceId] = textOffset;
                return;
            }
            if (node.tagName === 'BR') {
                textOffset += 1;
                return;
            }
            node.childNodes.forEach(visit);
        };
        prompt.childNodes.forEach(visit);
        return offsets;
    }

    _syncGenerationComposerCitationsFromPrompt(data, prompt) {
        const references = this._opReferenceEntries(data);
        const citableReferences = references.filter(({ source }) => this._isCitableReference(source));
        const measuredOffsets = this._generationComposerCitationOffsets(prompt);
        const previous = new Map((data.config.referenceCitationOccurrences || []).map(entry => [entry.id, entry]));
        data.config.referenceCitationOccurrences = [...prompt.querySelectorAll('[data-citation-id]')]
            .map(citation => ({
                ...previous.get(citation.dataset.citationOccurrenceId),
                id: citation.dataset.citationOccurrenceId,
                connectionId: citation.dataset.citationId,
                sourceNodeId: previous.get(citation.dataset.citationOccurrenceId)?.sourceNodeId
                    || citableReferences.find(({ connection }) => connection.id === citation.dataset.citationId)?.source.id,
                annotation: normalizeReferenceAnnotation(citableReferences
                    .find(({ connection }) => connection.id === citation.dataset.citationId)?.source.referenceAnnotation),
                offset: measuredOffsets[citation.dataset.citationOccurrenceId]
            }));
        const state = this._generationComposerCitationState(data, references);
        data.config.referenceCitationOffsets = Object.fromEntries(state.occurrences
            .map(entry => [entry.connectionId, entry.offset]));
        state.offsets = data.config.referenceCitationOffsets;
        return state;
    }

    _syncGenerationComposerModelButton(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const button = active.element.querySelector('[data-model]');
        const label = button?.querySelector('[data-model-label]');
        if (!button || !label) return;
        const providers = this.options.getGenerationProviders?.(data.nodeType) || [];
        const selected = providers.find(provider =>
            provider.id === data.config?.providerId
            || (provider.sourceProviderId === (data.config?.sourceProviderId || data.config?.providerId) && provider.model === data.config?.model)
        );
        const modelLabel = selected?.modelLabel && selected.modelLabel !== '未收录模型' ? selected.modelLabel : selected?.model;
        label.textContent = [...new Set([selected?.routeLabel, modelLabel || data.config?.model].filter(Boolean))].join(' · ')
            || (providers.length ? '选择模型' : '请先添加 API');
        button.title = selected
            ? `${selected.name || '未命名 API'} · ${selected.model || '未命名模型'}`
            : (providers.length ? '选择 API 和模型' : '请先在设置中添加 API');
        button.classList.toggle('is-empty', !selected && !data.config?.model);
        this._syncGenerationComposerSalePrice(nodeId, selected);
    }

    _syncGenerationComposerSalePrice(nodeId, selectedProvider) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const host = active.element.querySelector('[data-sale-price]');
        if (!host) return;
        const providers = selectedProvider ? [] : this.options.getGenerationProviders?.(data.nodeType) || [];
        const selected = selectedProvider || providers.find(provider =>
            provider.id === data.config?.providerId
            || (provider.sourceProviderId === (data.config?.sourceProviderId || data.config?.providerId)
                && provider.model === data.config?.model)
        );
        host.hidden = !selected?.priceText;
        if (host.hidden) return;
        const price = formatModelSalePrice(selected.salePricing, {
            resolution: data.config?.resolution || data.config?.resolutionTier,
            hasVideoReference: this._opReferenceEntries(data).some(({ source }) => this._getItemMediaType(source) === 'video')
        });
        host.querySelector('[data-sale-site]').textContent = '售价';
        host.querySelector('[data-sale-site]').hidden = price === '售价待配置';
        host.querySelector('[data-sale-value]').textContent = price;
        host.title = selected.priceDetails || '';
    }

    _syncGenerationComposerCount(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const label = active.element.querySelector('[data-count-host]');
        if (!label) return;
        const midjourney = this._normalizeMidjourneyImageConfig(data);
        label.replaceChildren();
        label.classList.toggle('is-midjourney', midjourney);
        label.title = midjourney ? '一次请求返回 4 张候选' : '生成数量';
        if (midjourney) {
            const dropdown = this._createGenerationComposerDropdown(label, {
                values: [1],
                value: 1,
                formatter: () => '4候选',
                title: label.title
            });
            label.classList.add('is-disabled');
            if (dropdown?.trigger) dropdown.trigger.disabled = true;
            return;
        }
        label.classList.remove('is-disabled');
        this._createGenerationComposerDropdown(label, {
            values: Array.from({ length: 8 }, (_, index) => index + 1),
            value: Math.max(1, Math.min(8, Number(data.config.count) || 1)),
            formatter: value => `${value}×`,
            title: label.title,
            onChange: value => {
                data.config.count = Number(value) || 1;
                data.config.concurrency = Math.max(1, Math.min(data.config.count, data.nodeType === 'video' ? 2 : 3));
                active.changed = true;
                this.emit('change');
            }
        });
    }

    refreshGenerationModelPresentation() {
        const active = this._generationComposer;
        if (!active) return;
        this._syncGenerationComposerModelButton(active.nodeId);
        const data = this.items.get(active.nodeId)?.data;
        if (data?.nodeType === 'video') {
            const signature = JSON.stringify(this.options.getVideoModelProfile?.(data.config),
                (key, value) => (key === 'generationHealth' || key === 'modelPlazaRate') ? undefined : value);
            if (signature !== active.parameterProfileSignature) {
                const before = JSON.stringify(data.config);
                if (active.popover?.anchor?.closest('[data-parameters]')) this._closeGenerationComposerPopover(active);
                this._renderGenerationComposerParameters(active.nodeId);
                if (before !== JSON.stringify(data.config)) { active.changed = true; this.emit('change'); }
            }
        }
        active.popover?.refreshModels?.();
        this._positionGenerationComposer();
    }

    _showGenerationComposerModelMenu(nodeId, anchor) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        if (active.popover?.anchor === anchor) {
            this._closeGenerationComposerPopover(active);
            return;
        }
        const isVideo = data.nodeType === 'video';
        const popover = document.createElement('section');
        popover.className = 'generation-composer-popover generation-composer-model-popover';
        if (isVideo) popover.classList.add('is-video-model-popover');
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', '选择模型');
        popover.innerHTML = `
            <div class="generation-composer-popover-head">
                <div class="generation-composer-popover-title">选择模型</div>
                ${isVideo ? `
                <div class="video-model-sort-pills" role="group" aria-label="视频模型排序方式">
                    <button type="button" class="video-model-sort-btn" data-video-sort-mode="availability" title="按视频站点模型广场可用度由高到低排序">可用度优先</button>
                    <button type="button" class="video-model-sort-btn" data-video-sort-mode="default" title="按默认目录顺序排序">默认</button>
                </div>` : ''}
            </div>
            <label class="generation-composer-popover-search">
                <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-search"></use></svg>
                <input type="search" autocomplete="off" placeholder="搜索模型或 API" aria-label="搜索模型或 API">
            </label>
            ${isVideo ? '<div class="video-model-plaza-hint" data-plaza-hint hidden></div>' : ''}
            <div class="generation-composer-model-options" role="listbox"></div>
        `;
        const search = popover.querySelector('input');
        const list = popover.querySelector('.generation-composer-model-options');
        const plazaHint = popover.querySelector('[data-plaza-hint]');
        let sortMode = isVideo ? normalizeVideoModelSortMode(this.options.getVideoModelSortMode?.()) : 'default';
        let routeEvents = null;
        let closeTimers = [];
        const cleanup = () => {
            routeEvents?.abort();
            closeTimers.forEach(clear => clear());
            closeTimers = [];
        };
        const syncSortButtons = () => {
            if (!isVideo) return;
            sortMode = normalizeVideoModelSortMode(this.options.getVideoModelSortMode?.() ?? sortMode);
            popover.querySelectorAll('[data-video-sort-mode]').forEach(btn => {
                const active = btn.dataset.videoSortMode === sortMode;
                btn.classList.toggle('active', active);
                btn.setAttribute('aria-pressed', String(active));
            });
        };
        const syncPlazaHint = providers => {
            if (!plazaHint) return;
            const status = this.options.getModelPlazaStatus?.() || {};
            const hasAnyPlaza = providers.some(provider => Boolean(provider.modelPlazaRate));
            if (status.authRequired && !hasAnyPlaza) {
                plazaHint.hidden = false;
                plazaHint.replaceChildren();
                const text = document.createElement('span');
                text.textContent = '登录视频站后同步模型广场可用度';
                const loginBtn = document.createElement('button');
                loginBtn.type = 'button';
                loginBtn.textContent = '去登录';
                loginBtn.addEventListener('click', () => {
                    void this.options.openRelayLogin?.('vids');
                });
                plazaHint.append(text, loginBtn);
            } else {
                plazaHint.hidden = true;
                plazaHint.replaceChildren();
            }
        };
        const render = () => {
            cleanup();
            routeEvents = new AbortController();
            syncSortButtons();
            const providers = this.options.getGenerationProviders?.(data.nodeType) || [];
            syncPlazaHint(providers);
            const rawRows = [];
            const groups = new Map();
            let openRoute = null;
            for (const provider of providers) {
                const sourceId = provider.sourceProviderId;
                const key = sourceId && provider.routeGroup && provider.routeLabel
                    ? JSON.stringify([provider.routeGroupScope === 'catalog' ? 'catalog' : sourceId, provider.routeGroup]) : null;
                let row = key && groups.get(key);
                if (!row) {
                    row = [];
                    rawRows.push(row);
                    if (key) groups.set(key, row);
                }
                row.push(provider);
            }
            let rows;
            if (isVideo) {
                rows = sortVideoProviderRows(rawRows, { sortBy: sortMode });
            } else {
                rawRows.forEach(row => row.sort((a, b) => (a.routeOrder ?? 0) - (b.routeOrder ?? 0)
                    || ((a.routeLabel || '') < (b.routeLabel || '') ? -1 : (a.routeLabel || '') > (b.routeLabel || '') ? 1 : 0)));
                rawRows.sort((a, b) => (a[0].routeGroupOrder ?? 0) - (b[0].routeGroupOrder ?? 0));
                rows = rawRows;
            }
            const query = search.value.trim().toLowerCase();
            const matches = rows.filter(row => row.some(provider => !query
                || `${provider.routeLabel || ''} ${provider.routeGroupLabel || ''} ${provider.routeGroupDescription || ''} ${provider.model || ''} ${provider.modelLabel || ''} ${provider.description || ''} ${provider.name || ''}`.toLowerCase().includes(query)));
            list.replaceChildren();
            if (!matches.length) {
                const empty = document.createElement('div');
                empty.className = 'generation-composer-popover-empty';
                empty.textContent = providers.length
                    ? '没有匹配的模型'
                    : this.options.getModelConfigStatus?.().catalogMode === 'remote'
                        ? '远程目录暂无可用模型'
                        : `请先在设置中添加${data.nodeType === 'video' ? '视频' : '图片'} API`;
                list.appendChild(empty);
                return;
            }
            matches.forEach(row => {
                const split = (row.length > 1 || row[0].routeGroupAlways) && row.every(provider => provider.routeGroup && provider.routeLabel);
                let container = list;
                if (split) {
                    const group = document.createElement('div');
                    group.className = 'generation-composer-model-routes';
                    group.setAttribute('role', 'group');
                    const groupLabel = row[0].routeGroupLabel || row[0].modelLabel || row[0].model;
                    group.setAttribute('aria-label', `${groupLabel}线路选择`);
                    const current = row.find(provider => provider.id === data.config?.providerId
                        || (provider.sourceProviderId === (data.config?.sourceProviderId || data.config?.providerId) && provider.model === data.config?.model));
                    const trigger = document.createElement('button');
                    trigger.type = 'button';
                    trigger.className = 'generation-composer-route-trigger';
                    trigger.classList.toggle('selected', !!current);
                    trigger.innerHTML = '<span><strong></strong><small></small></span><svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-arrow-up"></use></svg>';
                    trigger.querySelector('strong').textContent = groupLabel;
                    const displayedProvider = current || row[0];
                    trigger.querySelector('small').textContent = `当前使用：${displayedProvider.routeLabel || displayedProvider.modelLabel || displayedProvider.model}`;
                    const panel = document.createElement('div');
                    panel.className = 'generation-composer-route-panel';
                    panel.setAttribute('popover', 'manual');
                    container = document.createElement('div');
                    container.className = 'generation-composer-route-options';
                    panel.appendChild(container);
                    let closeTimer;
                    closeTimers.push(() => clearTimeout(closeTimer));
                    const expand = open => {
                        clearTimeout(closeTimer);
                        if (open && openRoute !== expand) {
                            openRoute?.(false);
                            openRoute = expand;
                        } else if (!open && openRoute === expand) openRoute = null;
                        group.classList.toggle('expanded', open);
                        trigger.setAttribute('aria-expanded', String(open));
                        panel.inert = !open;
                        if (open && group.isConnected) {
                            const bounds = trigger.getBoundingClientRect();
                            const menuBounds = popover.getBoundingClientRect();
                            const margin = 10;
                            const gap = 6;
                            const width = Math.min(bounds.width, window.innerWidth - margin * 2);
                            const rightSpace = window.innerWidth - menuBounds.right - gap - margin;
                            const leftSpace = menuBounds.left - gap - margin;
                            const side = rightSpace >= width || rightSpace >= leftSpace ? 'right' : 'left';
                            const available = side === 'right' ? rightSpace : leftSpace;
                            panel.style.maxHeight = '';
                            if (available < 240) {
                                panel.style.width = `${width}px`;
                                panel.style.left = `${Math.max(margin, Math.min(bounds.left, window.innerWidth - width - margin))}px`;
                                panel.showPopover();
                                const below = window.innerHeight - bounds.bottom - gap - margin;
                                const above = bounds.top - gap - margin;
                                const down = below >= panel.offsetHeight || below >= above;
                                panel.dataset.side = down ? 'below' : 'above';
                                panel.style.maxHeight = `${Math.max(0, down ? below : above)}px`;
                                panel.style.top = `${down ? bounds.bottom + gap : bounds.top - gap - panel.offsetHeight}px`;
                                return;
                            }
                            panel.style.width = `${Math.min(width, Math.max(240, available))}px`;
                            panel.dataset.side = side;
                            panel.style.top = `${bounds.top}px`;
                            panel.showPopover();
                            const left = side === 'right' ? menuBounds.right + gap : menuBounds.left - gap - panel.offsetWidth;
                            panel.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - panel.offsetWidth - margin))}px`;
                            panel.style.top = `${Math.max(margin, Math.min(bounds.top, window.innerHeight - panel.offsetHeight - margin))}px`;
                        } else if (panel.matches(':popover-open')) panel.hidePopover();
                    };
                    const deferClose = () => {
                        clearTimeout(closeTimer);
                        closeTimer = setTimeout(() => {
                            if (!group.matches(':hover') && !panel.matches(':hover') && !group.matches(':focus-within')) expand(false);
                        }, 120);
                    };
                    group.addEventListener('mouseenter', () => expand(true));
                    group.addEventListener('mouseleave', deferClose);
                    panel.addEventListener('mouseenter', () => clearTimeout(closeTimer));
                    panel.addEventListener('mouseleave', deferClose);
                    popover.addEventListener('mouseleave', deferClose, { signal: routeEvents.signal });
                    window.addEventListener('resize', () => {
                        if (group.classList.contains('expanded')) expand(true);
                    }, { signal: routeEvents.signal });
                    list.addEventListener('scroll', () => {
                        if (!panel.matches(':popover-open')) return;
                        const bounds = trigger.getBoundingClientRect();
                        const viewport = list.getBoundingClientRect();
                        expand(bounds.bottom > viewport.top && bounds.top < viewport.bottom);
                    }, { signal: routeEvents.signal });
                    group.addEventListener('focusin', () => expand(true));
                    group.addEventListener('focusout', event => {
                        if (!group.contains(event.relatedTarget)) expand(false);
                    });
                    trigger.addEventListener('click', () => expand(true));
                    group.addEventListener('keydown', event => {
                        if (event.key === 'ArrowRight' && event.target === trigger) {
                            event.preventDefault();
                            event.stopPropagation();
                            expand(true);
                            container.querySelector('button')?.focus();
                        } else if (event.key === 'Escape' || event.key === 'ArrowLeft') {
                            event.preventDefault();
                            event.stopPropagation();
                            trigger.focus();
                            expand(false);
                        }
                    });
                    expand(false);
                    group.append(trigger, panel);
                    list.appendChild(group);
                }
                row.forEach(provider => {
                    const selected = provider.id === data.config?.providerId
                        || (provider.sourceProviderId === (data.config?.sourceProviderId || data.config?.providerId) && provider.model === data.config?.model);
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'generation-composer-model-option';
                    button.classList.toggle('selected', selected);
                    button.setAttribute('role', 'option');
                    button.setAttribute('aria-selected', String(selected));
                    button.title = [provider.routeLabel, provider.model, provider.name].filter(Boolean).join(' · ');
                    const copy = document.createElement('span');
                    const model = document.createElement('strong');
                    model.textContent = (split
                        ? provider.routeLabel + (provider.recommended ? '（推荐）' : '')
                        : (provider.modelLabel && provider.modelLabel !== '未收录模型' ? provider.modelLabel : provider.model)) || '未命名模型';
                    const source = document.createElement('small');
                    source.textContent = split
                        ? [provider.model, provider.description].filter(Boolean).join(' · ')
                        : provider.description || provider.name || '未命名 API';
                    if (provider.description) source.className = 'generation-composer-model-description';
                    copy.append(model, source);
                    if (provider.priceText) {
                        const price = document.createElement('small');
                        price.className = 'generation-composer-model-price';
                        price.textContent = provider.priceText === '售价待配置' ? provider.priceText : `售价 ${provider.priceText}`;
                        price.title = provider.priceDetails || '';
                        copy.appendChild(price);
                    }
                    const marker = document.createElement('span');
                    marker.textContent = selected ? '当前' : '›';
                    button.append(copy, marker);
                    closeTimers.push(appendGenerationHealth(button, provider.generationHealth, provider.modelPlazaRate || null));
                    button.addEventListener('click', () => {
                        this._applyImageGenerationProviderSelection(data, provider);
                        active.changed = true;
                        this._closeGenerationComposerPopover(active);
                        this._syncGenerationComposerModelButton(nodeId);
                        this._renderGenerationComposerParameters(nodeId);
                        this._syncGenerationComposerCount(nodeId);
                        this.refreshOpNode(nodeId);
                        this.emit('change');
                    });
                    container.appendChild(button);
                });
            });
        };
        popover.querySelectorAll('[data-video-sort-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                sortMode = this.options.setVideoModelSortMode?.(btn.dataset.videoSortMode)
                    || normalizeVideoModelSortMode(btn.dataset.videoSortMode);
                render();
                this._positionGenerationComposerPopover(active);
            });
        });
        search.addEventListener('input', render);
        render();
        this._mountGenerationComposerPopover(active, popover, anchor);
        active.popover.cleanup = cleanup;
        active.popover.refreshModels = () => {
            render();
            this._positionGenerationComposerPopover(active);
        };
        if (isVideo) {
            void Promise.resolve(this.options.refreshModelPlaza?.()).then(() => {
                if (popover.isConnected) {
                    render();
                    this._positionGenerationComposerPopover(active);
                }
            });
        }
        search.focus({ preventScroll: true });
    }

    _showGenerationComposerPromptPresets(nodeId, anchor) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'video') return;
        if (active.popover?.anchor === anchor) {
            this._closeGenerationComposerPopover(active);
            return;
        }

        const popover = document.createElement('section');
        popover.className = 'generation-composer-popover generation-composer-video-preset-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', '视频提示词预设');
        popover.innerHTML = `
            <div class="generation-composer-popover-title">视频提示词预设</div>
            <select class="op-prompt-preset-select" aria-label="选择视频提示词预设"></select>
            <div class="op-prompt-preset-save-row">
                <input type="text" maxlength="60" placeholder="预设名称" aria-label="视频提示词预设名称">
                <button type="button" data-save-preset>保存</button>
                <button class="generation-composer-preset-delete" type="button" data-delete-preset title="删除当前预设" aria-label="删除当前预设" disabled>×</button>
            </div>
            <div class="op-prompt-preset-status" aria-live="polite"></div>
        `;
        const select = popover.querySelector('select');
        const nameInput = popover.querySelector('input');
        const saveButton = popover.querySelector('[data-save-preset]');
        const deleteButton = popover.querySelector('[data-delete-preset]');
        const status = popover.querySelector('.op-prompt-preset-status');
        let selectedId = '';
        const readPresets = () => this.options.getPromptPresets?.('video') || [];
        const render = (preferredId = selectedId) => {
            const presets = readPresets();
            select.replaceChildren();
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = presets.length ? '选择预设…' : '暂无视频预设';
            select.appendChild(placeholder);
            presets.forEach(preset => {
                const option = document.createElement('option');
                option.value = preset.id;
                option.textContent = preset.name;
                select.appendChild(option);
            });
            selectedId = presets.some(preset => preset.id === preferredId) ? preferredId : '';
            select.value = selectedId;
            deleteButton.disabled = !selectedId;
        };
        const setStatus = (message = '', state = '') => {
            status.textContent = message;
            status.dataset.state = state;
        };

        select.addEventListener('change', () => {
            selectedId = select.value;
            const preset = readPresets().find(candidate => candidate.id === selectedId);
            deleteButton.disabled = !preset;
            if (!preset) return;
            nameInput.value = preset.name;
            data.config.prompt = preset.prompt;
            this._setGenerationComposerPromptValue(active.element.querySelector('[data-prompt]'), preset.prompt);
            active.changed = true;
            this.refreshOpNode(nodeId);
            this.emit('change');
            setStatus(`已写入“${preset.name}”`, 'success');
        });
        saveButton.addEventListener('click', () => {
            try {
                const saved = this.options.savePromptPreset?.('video', {
                    id: selectedId || null,
                    name: nameInput.value,
                    prompt: data.config?.prompt || ''
                });
                if (!saved) throw new Error('预设存储不可用');
                selectedId = saved.id;
                render(saved.id);
                nameInput.value = saved.name;
                setStatus(`已保存“${saved.name}”`, 'success');
            } catch (error) {
                setStatus(error?.message || '预设保存失败', 'error');
            }
        });
        deleteButton.addEventListener('click', () => {
            if (!selectedId) return;
            const preset = readPresets().find(candidate => candidate.id === selectedId);
            if (!this.options.deletePromptPreset?.('video', selectedId)) {
                setStatus('预设删除失败', 'error');
                return;
            }
            selectedId = '';
            nameInput.value = '';
            render();
            setStatus(preset ? `已删除“${preset.name}”` : '预设已删除', 'success');
        });
        nameInput.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            saveButton.click();
        });
        render();
        this._mountGenerationComposerPopover(active, popover, anchor);
    }

    _showGenerationComposerPromptLibrary(nodeId, anchor) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'image') return;
        if (active.popover?.anchor === anchor) {
            this._closeGenerationComposerPopover(active);
            return;
        }

        const pack = getPromptPack(DEFAULT_IMAGE_PROMPT_PACK_ID);
        if (!pack) return;
        const popover = document.createElement('section');
        popover.className = 'generation-composer-popover generation-composer-prompt-library-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', '提示词模板库');
        popover.innerHTML = `
            <div class="generation-composer-prompt-library-head">
                <div>
                    <strong>提示词模板</strong>
                    <small>${pack.name} · ${pack.templates.length}</small>
                </div>
                <span>本地</span>
            </div>
            <div class="generation-composer-prompt-library-filters">
                <label class="generation-composer-popover-search">
                    <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-search"></use></svg>
                    <input type="search" autocomplete="off" placeholder="搜索模板、风格或场景" aria-label="搜索提示词模板">
                </label>
                <select aria-label="筛选模板分类" data-template-category></select>
            </div>
            <div class="generation-composer-prompt-library-count" aria-live="polite"></div>
            <div class="generation-composer-prompt-library-list"></div>
        `;
        const search = popover.querySelector('input');
        const category = popover.querySelector('[data-template-category]');
        const count = popover.querySelector('.generation-composer-prompt-library-count');
        const list = popover.querySelector('.generation-composer-prompt-library-list');
        const allOption = document.createElement('option');
        allOption.value = '';
        allOption.textContent = '全部分类';
        category.appendChild(allOption);
        pack.categories.forEach(item => {
            const option = document.createElement('option');
            option.value = item.id;
            option.textContent = item.name;
            category.appendChild(option);
        });

        const applyTemplate = (template, mode) => {
            const promptElement = active.element.querySelector('[data-prompt]');
            const currentPrompt = this._generationComposerPromptValue(promptElement);
            const previous = data.config.promptTemplate;
            const basePrompt = mode === 'enhance' && previous?.appliedPrompt === currentPrompt
                ? previous.basePrompt
                : currentPrompt;
            const nextPrompt = composePromptFromTemplate(template, basePrompt, mode);
            data.config.prompt = nextPrompt;
            data.config.promptTemplate = {
                packId: pack.id,
                packVersion: pack.version,
                templateId: template.id,
                mode,
                basePrompt: mode === 'enhance' ? basePrompt : '',
                appliedPrompt: nextPrompt
            };
            this._setGenerationComposerPromptValue(promptElement, nextPrompt);
            this._syncGenerationComposerCitationsFromPrompt(data, promptElement);
            active.changed = true;
            this._cacheMediaGenerationPromptDraft(data);
            anchor.title = `当前模板：${template.name}`;
            anchor.classList.add('has-template');
            this._closeGenerationComposerPopover(active);
            this.refreshOpNode(nodeId);
            this.emit('change');
            this._showCanvasStatus(mode === 'enhance' ? `已用“${template.name}”增强提示词` : `已写入“${template.name}”模板`);
            this._focusGenerationComposerPromptEnd(promptElement);
        };

        const render = () => {
            const matches = findPromptTemplates(pack.id, {
                query: search.value,
                category: category.value
            });
            count.textContent = `${matches.length} 个模板`;
            list.replaceChildren();
            if (!matches.length) {
                const empty = document.createElement('div');
                empty.className = 'generation-composer-popover-empty';
                empty.textContent = '没有匹配的模板';
                list.appendChild(empty);
                return;
            }
            matches.forEach(template => {
                const card = document.createElement('article');
                card.className = 'generation-composer-prompt-template';
                const heading = document.createElement('div');
                heading.className = 'generation-composer-prompt-template-heading';
                const title = document.createElement('strong');
                title.textContent = template.name;
                const categoryLabel = document.createElement('span');
                categoryLabel.textContent = template.categoryName;
                heading.append(title, categoryLabel);
                const summary = document.createElement('p');
                summary.textContent = template.summary;
                const tags = document.createElement('div');
                tags.className = 'generation-composer-prompt-template-tags';
                [...new Set([...(template.styles || []), ...(template.scenes || [])])].slice(0, 3).forEach(value => {
                    const tag = document.createElement('span');
                    tag.textContent = value;
                    tags.appendChild(tag);
                });
                const actions = document.createElement('div');
                actions.className = 'generation-composer-prompt-template-actions';
                const write = document.createElement('button');
                write.type = 'button';
                write.textContent = '写入结构';
                write.addEventListener('click', () => applyTemplate(template, 'template'));
                const enhance = document.createElement('button');
                enhance.type = 'button';
                enhance.className = 'primary';
                enhance.textContent = '增强当前';
                enhance.addEventListener('click', () => applyTemplate(template, 'enhance'));
                actions.append(write, enhance);
                card.append(heading, summary, tags, actions);
                list.appendChild(card);
            });
            this._positionGenerationComposerPopover(active);
        };
        search.addEventListener('input', render);
        category.addEventListener('change', render);
        render();
        this._mountGenerationComposerPopover(active, popover, anchor);
        search.focus({ preventScroll: true });
    }

    _syncGenerationComposerImageButtons(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'image') return;
        const parameterLabel = active.element.querySelector('[data-image-settings-label]');
        const cameraLabel = active.element.querySelector('[data-image-camera-label]');
        if (parameterLabel) parameterLabel.textContent = this._opParameterSummary(data);
        if (cameraLabel) cameraLabel.textContent = data.config?.cameraControl || '摄影机控制';
    }

    _syncGenerationComposerPromptMergeButton(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'image') return;
        const button = active.element.querySelector('[data-upstream-plan]');
        if (!button) return;
        const visible = this._hasUpstreamPrompt(data);
        const labels = { append: '追加', prepend: '前置', replace: '替换' };
        const mode = ['append', 'prepend', 'replace'].includes(data.config?.promptMergeMode)
            ? data.config.promptMergeMode
            : 'append';
        button.hidden = !visible;
        button.dataset.mode = mode;
        button.title = `规划上游提示词（${labels[mode]}）`;
        button.setAttribute('aria-label', button.title);
        if (!visible && active.popover?.anchor === button) this._closeGenerationComposerPopover(active);
    }

    _showGenerationComposerPromptMerge(nodeId, anchor) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'image' || !this._hasUpstreamPrompt(data)) return;
        if (active.popover?.anchor === anchor) {
            this._closeGenerationComposerPopover(active);
            return;
        }
        const popover = document.createElement('section');
        popover.className = 'generation-composer-popover generation-composer-prompt-merge-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', '规划上游提示词');
        popover.innerHTML = `
            <div class="generation-composer-popover-title">规划上游提示词</div>
            <div class="generation-composer-segmented" data-prompt-merge role="group" aria-label="上游提示词合并方式"></div>
        `;
        const host = popover.querySelector('[data-prompt-merge]');
        const selectedMode = ['append', 'prepend', 'replace'].includes(data.config.promptMergeMode)
            ? data.config.promptMergeMode
            : 'append';
        [
            { value: 'append', label: '追加' },
            { value: 'prepend', label: '前置' },
            { value: 'replace', label: '替换' }
        ].forEach(option => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = option.label;
            button.classList.toggle('selected', selectedMode === option.value);
            button.addEventListener('click', () => {
                data.config.promptMergeMode = option.value;
                host.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                active.changed = true;
                this._syncGenerationComposerPromptMergeButton(nodeId);
                this.refreshOpNode(nodeId);
                this.emit('change');
            });
            host.appendChild(button);
        });
        this._mountGenerationComposerPopover(active, popover, anchor);
    }

    _showGenerationComposerImageSettings(nodeId, anchor) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'image') return;
        if (active.popover?.anchor === anchor) {
            this._closeGenerationComposerPopover(active);
            return;
        }
        const midjourney = this._normalizeMidjourneyImageConfig(data);
        const profile = this.options.getImageModelProfile?.(data.config) || null;
        const profileTiers = profile?.resolutionTiers?.length
            ? profile.resolutionTiers
            : IMAGE_RESOLUTION_TIERS;
        const compatibleMidjourneyTiers = MIDJOURNEY_RESOLUTION_TIERS.filter(tier => profileTiers.includes(tier));
        const availableTiers = midjourney
            ? (compatibleMidjourneyTiers.length ? compatibleMidjourneyTiers : MIDJOURNEY_RESOLUTION_TIERS)
            : profileTiers;
        const popover = document.createElement('section');
        popover.className = 'generation-composer-popover generation-composer-image-settings-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', '图片生成参数');
        popover.innerHTML = `
            <div class="generation-composer-setting-section">
                <div class="generation-composer-setting-title">${isNanoBananaModel(data.config.model) ? '分辨率' : '画质'}</div>
                <div class="generation-composer-segmented" data-quality role="group" aria-label="${isNanoBananaModel(data.config.model) ? '分辨率' : '画质'}"></div>
            </div>
            <div class="generation-composer-setting-section">
                <div class="generation-composer-setting-title">比例</div>
                <div class="generation-composer-ratio-grid" data-ratios role="group" aria-label="画面比例"></div>
            </div>
            ${midjourney ? '<div class="generation-composer-midjourney-settings" data-midjourney-settings></div>' : profile?.supportsWebSearch === false ? '' : `
                <div class="generation-composer-setting-section">
                    <div class="generation-composer-setting-title">联网搜索</div>
                    <div class="generation-composer-segmented" data-web-search role="group" aria-label="联网搜索"></div>
                </div>
            `}
        `;
        const commitImageProfile = () => {
            const reference = this._opReferenceEntries(data)[0]?.source;
            Object.assign(data.config, resolveImageDimensions(
                data.config.resolutionTier || '1K',
                data.config.ratio || 'adaptive',
                { width: reference?.width || data.config.width, height: reference?.height || data.config.height }
            ));
            active.changed = true;
            this._syncGenerationComposerImageButtons(nodeId);
            this.refreshOpNode(nodeId);
            this._syncGenerationComposerSalePrice(nodeId);
            this.emit('change');
        };
        const qualityHost = popover.querySelector('[data-quality]');
        (midjourney ? MIDJOURNEY_RESOLUTION_TIERS : IMAGE_RESOLUTION_TIERS).forEach(tier => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = tier;
            button.disabled = !availableTiers.includes(tier);
            button.classList.toggle('selected', data.config.resolutionTier === tier);
            button.addEventListener('click', () => {
                data.config.resolutionTier = tier;
                qualityHost.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                commitImageProfile();
            });
            qualityHost.appendChild(button);
        });
        const ratioHost = popover.querySelector('[data-ratios]');
        (profile?.ratios?.length ? profile.ratios : IMAGE_ASPECT_RATIOS).forEach(ratio => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.value = ratio;
            button.classList.toggle('selected', data.config.ratio === ratio);
            const icon = document.createElement('span');
            icon.className = 'generation-composer-ratio-icon';
            if (ratio === 'adaptive') {
                icon.innerHTML = '<svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-fit"></use></svg>';
            } else {
                const [ratioWidth, ratioHeight] = ratio.split(':').map(Number);
                const numericRatio = ratioWidth / ratioHeight;
                const width = numericRatio >= 1 ? 22 : Math.max(7, Math.round(22 * numericRatio));
                const height = numericRatio >= 1 ? Math.max(7, Math.round(22 / numericRatio)) : 22;
                icon.style.setProperty('--ratio-width', `${width}px`);
                icon.style.setProperty('--ratio-height', `${height}px`);
            }
            const label = document.createElement('span');
            label.textContent = ratio === 'adaptive' ? '自适应' : ratio;
            button.append(icon, label);
            button.addEventListener('click', () => {
                data.config.ratio = ratio;
                ratioHost.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                commitImageProfile();
            });
            ratioHost.appendChild(button);
        });
        const searchHost = popover.querySelector('[data-web-search]');
        if (searchHost) {
            [true, false].forEach(enabled => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = enabled ? 'ON' : 'OFF';
                button.classList.toggle('selected', Boolean(data.config.webSearch) === enabled);
                button.addEventListener('click', () => {
                    data.config.webSearch = enabled;
                    searchHost.querySelectorAll('button').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
                    active.changed = true;
                    this.refreshOpNode(nodeId);
                    this.emit('change');
                });
                searchHost.appendChild(button);
            });
        }
        const midjourneyHost = popover.querySelector('[data-midjourney-settings]');
        if (midjourneyHost) {
            this._appendMidjourneyParameterControls(midjourneyHost, data, () => {
                active.changed = true;
                this._syncGenerationComposerImageButtons(nodeId);
                this.refreshOpNode(nodeId);
                this.emit('change');
            });
        }
        this._mountGenerationComposerPopover(active, popover, anchor);
    }

    _showGenerationComposerImageCamera(nodeId, anchor) {
        this._showGenerationComposerImageChoice(nodeId, anchor, {
            key: 'cameraControl',
            title: '摄影机控制',
            emptyLabel: '模型默认'
        });
    }

    _showGenerationComposerImageChoice(nodeId, anchor, { key, title, emptyLabel }) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || data?.nodeType !== 'image') return;
        if (active.popover?.anchor === anchor) {
            this._closeGenerationComposerPopover(active);
            return;
        }
        const field = NODE_TYPES.image?.config?.find(candidate => candidate.key === key);
        const choices = field?.options || [''];
        const popover = document.createElement('section');
        popover.className = 'generation-composer-popover generation-composer-style-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', title);
        const titleElement = document.createElement('div');
        titleElement.className = 'generation-composer-popover-title';
        titleElement.textContent = title;
        const options = document.createElement('div');
        options.className = 'generation-composer-style-options';
        choices.forEach(value => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = value || emptyLabel;
            button.classList.toggle('selected', String(data.config[key] || '') === String(value));
            button.addEventListener('click', () => {
                data.config[key] = value;
                active.changed = true;
                this._syncGenerationComposerImageButtons(nodeId);
                this.refreshOpNode(nodeId);
                this.emit('change');
                this._closeGenerationComposerPopover(active);
            });
            options.appendChild(button);
        });
        popover.append(titleElement, options);
        this._mountGenerationComposerPopover(active, popover, anchor);
    }

    _mountGenerationComposerPopover(active, element, anchor) {
        if (!active || this._generationComposer !== active) return;
        this._closeGenerationComposerPopover(active);
        document.body.appendChild(element);
        active.popover = { element, anchor };
        anchor.classList.add('is-open');
        anchor.setAttribute('aria-expanded', 'true');
        this._positionGenerationComposerPopover(active);
    }

    _positionGenerationComposerPopover(active = this._generationComposer) {
        const popover = active?.popover;
        if (!popover?.element?.isConnected || !popover.anchor?.isConnected) return;
        const margin = 10;
        const gap = 9;
        const anchorRect = popover.anchor.getBoundingClientRect();
        const rect = popover.element.getBoundingClientRect();
        let left = anchorRect.left;
        let top = anchorRect.top - rect.height - gap;
        let placement = 'above';
        if (top < margin) {
            top = anchorRect.bottom + gap;
            placement = 'below';
        }
        left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - rect.width - margin));
        top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - rect.height - margin));
        popover.element.style.left = `${left}px`;
        popover.element.style.top = `${top}px`;
        popover.element.dataset.placement = placement;
    }

    _closeGenerationComposerPopover(active = this._generationComposer) {
        const popover = active?.popover;
        if (!popover) return;
        active.popover = null;
        popover.cleanup?.();
        popover.anchor?.classList.remove('is-open');
        popover.anchor?.setAttribute('aria-expanded', 'false');
        popover.element?.remove();
    }

    _createGenerationComposerDropdown(host, { values = [], value = '', formatter = null, title = '', onChange = null } = {}) {
        if (!host || !values.length) return null;
        const optionValues = values.map(option => String(option));
        let selectedValue = optionValues.includes(String(value)) ? String(value) : optionValues[0];
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'generation-composer-select-trigger';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-label', title);
        const valueElement = document.createElement('span');
        valueElement.className = 'generation-composer-select-value';
        const arrow = document.createElement('span');
        arrow.className = 'generation-composer-select-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        trigger.append(valueElement, arrow);
        host.appendChild(trigger);

        const formatValue = option => formatter ? formatter(option) : String(option);
        const syncTrigger = nextValue => {
            selectedValue = String(nextValue);
            const originalValue = values.find(option => String(option) === selectedValue);
            valueElement.textContent = formatValue(originalValue ?? selectedValue);
            trigger.dataset.value = selectedValue;
            trigger.title = `${title}: ${valueElement.textContent}`;
        };
        syncTrigger(selectedValue);

        const openMenu = (focusOffset = 0) => {
            const active = this._generationComposer;
            if (!active || !host.isConnected) return;
            if (active.popover?.anchor === trigger) {
                this._closeGenerationComposerPopover(active);
                return;
            }
            const popover = document.createElement('section');
            popover.className = 'generation-composer-popover generation-composer-select-popover';
            popover.setAttribute('role', 'listbox');
            popover.setAttribute('aria-label', title);
            const optionsHost = document.createElement('div');
            optionsHost.className = 'generation-composer-select-options';
            const optionButtons = [];
            optionValues.forEach((optionValue, index) => {
                const option = document.createElement('button');
                option.type = 'button';
                option.className = 'generation-composer-select-option';
                option.setAttribute('role', 'option');
                option.setAttribute('aria-selected', String(optionValue === selectedValue));
                option.tabIndex = -1;
                option.textContent = formatValue(values[index]);
                option.addEventListener('click', () => {
                    syncTrigger(optionValue);
                    onChange?.(values[index]);
                    this._closeGenerationComposerPopover(active);
                    trigger.focus({ preventScroll: true });
                });
                option.addEventListener('keydown', event => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const delta = event.key === 'ArrowDown' ? 1 : -1;
                        const nextIndex = Math.max(0, Math.min(optionButtons.length - 1, index + delta));
                        optionButtons[nextIndex]?.focus({ preventScroll: true });
                        return;
                    }
                    if (event.key === 'Home' || event.key === 'End') {
                        event.preventDefault();
                        optionButtons[event.key === 'Home' ? 0 : optionButtons.length - 1]?.focus({ preventScroll: true });
                        return;
                    }
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        option.click();
                    }
                });
                optionButtons.push(option);
                optionsHost.appendChild(option);
            });
            popover.appendChild(optionsHost);
            ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel'].forEach(type => {
                popover.addEventListener(type, event => event.stopPropagation());
            });
            this._mountGenerationComposerPopover(active, popover, trigger);
            const selectedIndex = Math.max(0, optionValues.indexOf(selectedValue));
            const focusIndex = Math.max(0, Math.min(optionButtons.length - 1, selectedIndex + focusOffset));
            requestAnimationFrame(() => optionButtons[focusIndex]?.focus({ preventScroll: true }));
        };

        trigger.addEventListener('click', () => openMenu());
        trigger.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openMenu(event.key === 'ArrowUp' ? -1 : 0);
            }
        });
        return { trigger, sync: syncTrigger };
    }

    _renderGenerationComposerParameters(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const host = active.element.querySelector('[data-parameters]');
        const optionRow = active.element.querySelector('[data-option-row]');
        if (!host || !optionRow) return;
        host.replaceChildren();
        optionRow.replaceChildren();

        const addSelect = (parent, key, values, formatter, title) => {
            if (!values?.length) return null;
            const label = document.createElement('label');
            label.className = 'generation-composer-select';
            label.title = title;
            parent.appendChild(label);
            const dropdown = this._createGenerationComposerDropdown(label, {
                values,
                value: data.config[key] ?? values[0],
                formatter,
                title,
                onChange: value => {
                    data.config[key] = key === 'duration' ? Number(value) : value;
                    if (data.nodeType === 'video' && key === 'ratio') {
                        data.config.ratioMode = value === 'adaptive' ? 'auto' : 'manual';
                    }
                    if (data.nodeType === 'image' && (key === 'ratio' || key === 'resolutionTier')) {
                        const reference = this._opReferenceEntries(data)[0]?.source;
                        Object.assign(data.config, resolveImageDimensions(
                            data.config.resolutionTier || '1K',
                            data.config.ratio || 'adaptive',
                            { width: reference?.width || data.config.width, height: reference?.height || data.config.height }
                        ));
                    }
                    active.changed = true;
                    if (data.nodeType === 'video' && ['resolution', 'ratio', 'duration'].includes(key)) {
                        this._renderGenerationComposerParameters(nodeId);
                    }
                    this.refreshOpNode(nodeId);
                    this._syncGenerationComposerSalePrice(nodeId);
                    this.emit('change');
                }
            });
            return dropdown?.trigger || null;
        };

        const addDurationSlider = (parent, values) => {
            if (!values?.length) return null;
            const label = document.createElement('label');
            label.className = 'generation-composer-duration';
            label.title = '视频时长';
            label.setAttribute('aria-label', '视频时长');
            const range = document.createElement('input');
            range.type = 'range';
            range.min = '0';
            range.max = String(Math.max(0, values.length - 1));
            range.step = '1';
            range.setAttribute('aria-label', '视频时长');
            const output = document.createElement('output');
            output.className = 'generation-composer-duration-output';
            const formatDuration = value => Number(value) === -1 ? '智能' : `${value}s`;
            const selectedValue = String(data.config.duration ?? values[0]);
            const selectedIndex = Math.max(0, values.findIndex(value => String(value) === selectedValue));
            range.value = String(selectedIndex);
            const syncDuration = index => {
                const value = values[Math.max(0, Math.min(values.length - 1, Number(index) || 0))];
                const currentIndex = values.indexOf(value);
                output.textContent = formatDuration(value);
                output.title = `视频时长：${formatDuration(value)}`;
                range.style.setProperty('--range-progress', `${values.length > 1 ? currentIndex / (values.length - 1) * 100 : 100}%`);
                range.setAttribute('aria-valuetext', formatDuration(value));
            };
            range.addEventListener('input', () => {
                const value = values[Number(range.value)] ?? values[0];
                data.config.duration = Number(value);
                active.changed = true;
                syncDuration(range.value);
                this.refreshOpNode(nodeId);
                this.emit('change');
            });
            range.addEventListener('change', () => this._renderGenerationComposerParameters(nodeId));
            label.append(range, output);
            parent.appendChild(label);
            syncDuration(range.value);
            if (values.length === 1) {
                range.disabled = true;
                label.classList.add('is-disabled');
            }
            return range;
        };

        if (data.nodeType === 'image') {
            const width = Math.max(64, Number(data.config.width) || 1024);
            const height = Math.max(64, Number(data.config.height) || 1024);
            const midjourney = this._normalizeMidjourneyImageConfig(data);
            const allowedResolutionTiers = midjourney ? MIDJOURNEY_RESOLUTION_TIERS : IMAGE_RESOLUTION_TIERS;
            data.config.resolutionTier = allowedResolutionTiers.includes(data.config.resolutionTier)
                ? data.config.resolutionTier
                : inferImageResolutionTier(width, height);
            const profile = this.options.getImageModelProfile?.(data.config) || null;
            const supportedRatios = profile?.ratios?.length ? profile.ratios : IMAGE_ASPECT_RATIOS;
            data.config.ratio = supportedRatios.includes(data.config.ratio)
                ? data.config.ratio
                : profile?.defaultRatio || inferImageAspectRatio(width, height);
            if (profile?.supportsWebSearch === false) data.config.webSearch = false;
            const availableTiers = midjourney
                ? MIDJOURNEY_RESOLUTION_TIERS.filter(tier => !profile?.resolutionTiers?.length || profile.resolutionTiers.includes(tier))
                : (profile?.resolutionTiers || []);
            if (availableTiers.length && !availableTiers.includes(data.config.resolutionTier)) {
                data.config.resolutionTier = availableTiers.includes(profile.defaultResolutionTier)
                    ? profile.defaultResolutionTier
                    : availableTiers[0];
                const reference = this._opReferenceEntries(data)[0]?.source;
                Object.assign(data.config, resolveImageDimensions(
                    data.config.resolutionTier,
                    data.config.ratio,
                    { width: reference?.width || data.config.width, height: reference?.height || data.config.height }
                ));
                active.changed = true;
            }
            const settings = document.createElement('button');
            settings.type = 'button';
            settings.className = 'generation-composer-trigger generation-composer-parameter-trigger';
            settings.dataset.imageSettings = '';
            settings.title = midjourney ? 'MJ 画质、比例与模型参数'
                : isNanoBananaModel(data.config.model) ? 'Nano Banana 分辨率与画面比例' : '画质、比例和联网搜索';
            settings.setAttribute('aria-label', '图片生成参数');
            settings.setAttribute('aria-haspopup', 'dialog');
            settings.innerHTML = `
                <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-fit"></use></svg>
                <span data-image-settings-label></span>
            `;
            settings.addEventListener('click', () => this._showGenerationComposerImageSettings(nodeId, settings));
            const promptLibrary = document.createElement('button');
            promptLibrary.type = 'button';
            promptLibrary.className = 'generation-composer-trigger generation-composer-prompt-library';
            promptLibrary.dataset.promptLibrary = '';
            promptLibrary.title = '打开提示词模板库';
            promptLibrary.setAttribute('aria-label', '打开提示词模板库');
            promptLibrary.setAttribute('aria-haspopup', 'dialog');
            promptLibrary.innerHTML = `
                <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-sparkles"></use></svg>
                <span>模板</span>
            `;
            const selectedPromptTemplate = getPromptPack(DEFAULT_IMAGE_PROMPT_PACK_ID)?.templates
                .find(template => template.id === data.config.promptTemplate?.templateId);
            promptLibrary.classList.toggle('has-template', Boolean(selectedPromptTemplate));
            if (selectedPromptTemplate) promptLibrary.title = `当前模板：${selectedPromptTemplate.name}`;
            promptLibrary.addEventListener('click', () => this._showGenerationComposerPromptLibrary(nodeId, promptLibrary));
            const camera = document.createElement('button');
            camera.type = 'button';
            camera.className = 'generation-composer-trigger generation-composer-camera-trigger';
            camera.title = '摄影机控制';
            camera.setAttribute('aria-label', '摄影机控制');
            camera.setAttribute('aria-haspopup', 'dialog');
            camera.innerHTML = `
                <span class="generation-composer-camera-icon" aria-hidden="true"></span>
                <span data-image-camera-label></span>
            `;
            camera.addEventListener('click', () => this._showGenerationComposerImageCamera(nodeId, camera));
            host.append(settings, promptLibrary, camera);
            this._syncGenerationComposerImageButtons(nodeId);
        } else {
            const profile = this._normalizeVideoConfigForProfile(data.config);
            const promptPreset = document.createElement('button');
            promptPreset.type = 'button';
            promptPreset.className = 'generation-composer-trigger generation-composer-prompt-preset';
            promptPreset.title = '视频提示词预设';
            promptPreset.setAttribute('aria-label', '视频提示词预设');
            promptPreset.setAttribute('aria-haspopup', 'dialog');
            promptPreset.innerHTML = `
                <svg class="flow-icon" aria-hidden="true"><use href="./icons/flow-icons.svg#icon-sparkles"></use></svg>
                <span>预设</span>
            `;
            promptPreset.addEventListener('click', () => this._showGenerationComposerPromptPresets(nodeId, promptPreset));
            host.appendChild(promptPreset);
            if (profile) {
                addSelect(
                    host,
                    'ratio',
                    profile.ratios || [],
                    value => value === 'adaptive' ? '自适应' : value,
                    '画面比例'
                );
                addSelect(host, 'resolution', profile.resolutions || [], null, '输出分辨率');
                addDurationSlider(host, profile.durations || []);
            }
            const toggles = [
                ['cameraFixed', '固定镜头', Boolean(profile) && profile.supportsCameraFixed !== false],
                ['generateAudio', '生成音频', Boolean(profile) && profile.supportsGeneratedAudio !== false],
                ['webSearch', '联网搜索', Boolean(profile) && profile.supportsWebSearch === true],
                ['watermark', '水印', Boolean(profile) && profile.supportsWatermark !== false]
            ];
            toggles.filter(([, , visible]) => visible).forEach(([key, labelText]) => {
                const label = document.createElement('label');
                label.className = 'generation-composer-toggle';
                const input = document.createElement('input');
                input.type = 'checkbox';
                input.checked = Boolean(data.config[key]);
                input.addEventListener('change', () => {
                    data.config[key] = input.checked;
                    active.changed = true;
                    this.emit('change');
                });
                const text = document.createElement('span');
                text.textContent = labelText;
                label.append(input, text);
                optionRow.appendChild(label);
            });
        }
        optionRow.hidden = !optionRow.childElementCount;
        if (data.nodeType === 'video') active.parameterProfileSignature = JSON.stringify(this.options.getVideoModelProfile?.(data.config),
            (key, value) => (key === 'generationHealth' || key === 'modelPlazaRate') ? undefined : value);
        this._syncGenerationComposerCount(nodeId);
        this._syncGenerationComposerSalePrice(nodeId);
        this._positionGenerationComposer();
    }

    async _runGeneratorFromComposer(nodeId) {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const message = active.element.querySelector('[data-message]');
        if (this._generationComposerCitationState(data).occurrences.some(entry => entry.missing)) {
            message.textContent = '引用素材已失联，请重新连接素材或移除失联胶囊';
            message.dataset.state = 'error';
            return;
        }
        const hasUpstreamPrompt = this._hasUpstreamPrompt(data);
        if (!String(data.config?.prompt || '').trim() && !hasUpstreamPrompt) {
            message.textContent = '请先填写提示词，或连接一个文本节点';
            message.dataset.state = 'error';
            active.element.querySelector('[data-prompt]')?.focus();
            return;
        }
        if (!data.config?.providerId && !data.config?.model) {
            message.textContent = '请先选择一个可用模型';
            message.dataset.state = 'error';
            active.element.querySelector('[data-model]')?.focus();
            return;
        }
        if (this._getVideoReferenceOverflow(data).length) {
            message.textContent = '参考素材超出当前模型限制，请调整标记的素材或切换模型；原连线已保留';
            message.dataset.state = 'error';
            this._renderGenerationComposerReferences(nodeId);
            return;
        }
        if (data.composerDraft && !this._materializeMediaComposerDraft(nodeId)) return;

        // CONFIG 前置校验：模型能力表判定「一定不行」的参数在提交前拦下，
        // 避免把请求打到上游才失败（例如线路固定 30 秒、比例不在白名单、提示词超长）。
        const guard = this._guardNodeModelConfig(data);
        if (guard.errors.length) {
            message.textContent = `当前模型参数不被支持：${guard.errors.map(item => item.message).join('；')}`;
            message.dataset.state = 'error';
            return;
        }
        if (guard.matched && guard.warnings.length) {
            this._showCanvasStatus(guard.warnings.map(item => item.message).join('；'), 2600);
        }

        if (data.nodeType === 'image'
            && this.options.getImageIntentPipelineMode?.() !== 'off'
            && typeof this.options.generateImageThroughAgent === 'function') {
            active.changed = false;
            this._rememberImageGenerationPreferences(data);
            this.emit('change');
            this._syncGenerationComposerStatus(nodeId, 'Agent 正在整理提示词和素材…');
            const result = await this.options.generateImageThroughAgent(this.getAgentGenerationContext(nodeId));
            if (result?.ok === false) {
                message.textContent = result.reason || 'Agent 生图失败';
                message.dataset.state = 'error';
            } else {
                this._syncGenerationComposerStatus(nodeId);
            }
            return;
        }

        data.runError = '';
        clearGeneratorResults(data);
        this._rememberImageGenerationPreferences(data);
        active.changed = false;
        this.emit('change');
        this._syncGenerationComposerStatus(nodeId, '正在提交生成任务…');
        await this.runFromNode(nodeId);
        this._syncGenerationComposerStatus(nodeId);
    }

    // CONFIG 前置校验：把模型能力表里「一定不行」的节点参数挑出来。
    // 只报错误用于拦截；未收录模型 / 边界未知只作为提示，绝不阻止生成。
    _guardNodeModelConfig(data) {
        const config = data?.config || {};
        const kind = data?.nodeType === 'video' ? 'video' : 'image';
        const provider = (kind === 'video'
            ? this.options.getVideoProvider?.(config)
            : this.options.getImageProvider?.(config)) || {
            model: config.model,
            endpoint: config.endpoint,
            name: config.providerName
        };
        const fields = kind === 'video'
            ? { resolutionTier: config.resolution, ratio: config.ratio, duration: config.duration }
            : {
                resolutionTier: config.resolutionTier
                    || (config.width && config.height ? `${config.width}x${config.height}` : undefined),
                quality: config.quality
            };
        const features = kind === 'video'
            ? {
                cameraFixed: config.cameraFixed === true,
                generateAudio: config.generateAudio === true,
                webSearch: config.webSearch === true,
                watermark: config.watermark === true
            }
            : {};
        return checkModelRequest({
            provider: { ...provider, kind },
            kind,
            fields,
            features,
            prompt: config.prompt || '',
            promptResolved: !this._hasUpstreamPrompt(data)
        });
    }

    _syncGenerationComposerStatus(nodeId, pendingMessage = '') {
        const active = this._generationComposer;
        const data = this.items.get(nodeId)?.data;
        if (active?.nodeId !== nodeId || !data) return;
        const submit = active.element.querySelector('[data-submit]');
        const message = active.element.querySelector('[data-message]');
        const transferLabel = generationTransferLabel(this.generationTaskStates?.get(nodeId));
        const isBusy = data.runStatus === STATUS.QUEUED || data.runStatus === STATUS.RUNNING;
        submit?.classList.toggle('is-running', isBusy);
        submit?.setAttribute('aria-label', isBusy ? transferLabel || '生成中' : '开始生成');
        if (pendingMessage) {
            message.textContent = pendingMessage;
            message.dataset.state = 'pending';
        } else if (data.runStatus === STATUS.ERROR) {
            message.textContent = data.runError || '生成失败';
            message.dataset.state = 'error';
        } else if (data.runStatus === STATUS.CANCELED) {
            message.textContent = '生成任务已中断';
            message.dataset.state = 'pending';
        } else if (data.runStatus === STATUS.DONE) {
            message.textContent = '';
            delete message.dataset.state;
        } else if (isBusy) {
            message.textContent = transferLabel || (data.runStatus === STATUS.QUEUED ? '任务排队中…' : '正在生成…');
            message.dataset.state = 'pending';
        } else {
            message.textContent = '';
            delete message.dataset.state;
        }
    }

    _bindGenerationComposerResize(active) {
        const composer = active.element;
        const handle = document.createElement('button');
        handle.className = 'op-text-node-resize-handle generation-composer-resize';
        handle.type = 'button';
        handle.title = '调整面板宽度和高度';
        handle.setAttribute('aria-label', '调整面板宽度和高度');
        document.body.appendChild(handle);
        active.resizeHandle = handle;
        const storageKey = 'flow-canvas:composer-size';
        if (!this._generationComposerSize) {
            try {
                const saved = JSON.parse(localStorage.getItem(storageKey));
                if (Number.isFinite(saved?.width) && Number.isFinite(saved?.height)) {
                    this._generationComposerSize = saved;
                }
            } catch { /* Keep the default size when local preferences are unavailable. */ }
        }
        let drag = null;
        const finish = () => {
            if (!drag) return;
            const pointerId = drag.pointerId;
            drag = null;
            active.resizeOrigin = null;
            composer.classList.remove('is-resizing');
            if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
            if (this._generationComposerSize) {
                const rect = composer.getBoundingClientRect();
                this._generationComposerSize = { width: rect.width, height: rect.height };
            }
            try { localStorage.setItem(storageKey, JSON.stringify(this._generationComposerSize)); } catch { /* Session preference still works. */ }
        };
        handle.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            this._closeGenerationComposerPopover(active);
            const rect = composer.getBoundingClientRect();
            drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
                width: rect.width, height: rect.height };
            active.resizeOrigin = { left: rect.left, top: rect.top };
            composer.classList.add('is-resizing');
            handle.setPointerCapture(event.pointerId);
        });
        handle.addEventListener('pointermove', event => {
            if (!drag || event.pointerId !== drag.pointerId) return;
            this._generationComposerSize = { width: drag.width + event.clientX - drag.x,
                height: drag.height + event.clientY - drag.y };
            this._positionGenerationComposer();
        });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => handle.addEventListener(type, finish));
        handle.addEventListener('keydown', event => {
            const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            if (!direction) return;
            event.preventDefault();
            event.stopPropagation();
            const rect = composer.getBoundingClientRect();
            const step = event.shiftKey ? 40 : 16;
            active.resizeOrigin = { left: rect.left, top: rect.top };
            this._generationComposerSize = { width: rect.width + direction[0] * step,
                height: rect.height + direction[1] * step };
            this._positionGenerationComposer();
            active.resizeOrigin = null;
            try { localStorage.setItem(storageKey, JSON.stringify(this._generationComposerSize)); } catch { /* Session preference still works. */ }
        });
        handle.addEventListener('dblclick', event => {
            event.preventDefault();
            this._generationComposerSize = null;
            active.positionOffset = null;
            try { localStorage.removeItem(storageKey); } catch { /* Local preferences may be unavailable. */ }
            this._positionGenerationComposer();
        });
        active.finishResize = finish;
        composer.addEventListener('animationend', event => {
            if (event.target === composer && this._generationComposer === active) this._positionGenerationComposer();
        });
    }

    _positionGenerationComposer() {
        const active = this._generationComposer;
        const entry = active ? this.items.get(active.anchorNodeId || active.nodeId) : null;
        if (!active?.element?.isConnected || !entry?.group) return;
        const containerRect = this.container.getBoundingClientRect();
        const bounds = {
            left: Math.max(0, containerRect.left),
            top: Math.max(0, containerRect.top),
            right: Math.min(window.innerWidth, containerRect.right),
            bottom: Math.min(window.innerHeight, containerRect.bottom)
        };
        // Reserve the outer corner for the same resize handle used by text nodes.
        const availableWidth = Math.max(1, bounds.right - bounds.left - 40);
        const availableHeight = Math.max(1, bounds.bottom - bounds.top - 40);
        const composer = active.element;
        // Measure the unwrapped toolbar before constraining it to the visible canvas.
        composer.classList.add('is-measuring');
        const footer = composer.querySelector('.generation-composer-footer');
        const style = getComputedStyle(composer);
        const frameWidth = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
            .reduce((width, key) => width + (parseFloat(style[key]) || 0), 0);
        const toolbarWidth = Math.ceil((footer?.offsetWidth || 0) + frameWidth + 2);
        composer.classList.remove('is-measuring');
        const preferredSize = this._generationComposerSize;
        const width = Math.min(Math.max(360, preferredSize?.width ?? Math.max(680, toolbarWidth)), availableWidth);
        composer.style.width = `${width}px`;
        composer.style.minHeight = `${Math.min(184, availableHeight)}px`;
        composer.style.maxHeight = `${availableHeight}px`;
        composer.classList.toggle('is-compact', width < toolbarWidth);
        const shell = composer.querySelector('.generation-composer-prompt-shell');
        if (shell) {
            const otherRows = [...composer.children].filter(child => child !== shell && getComputedStyle(child).display !== 'none');
            const frameHeight = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
                .reduce((height, key) => height + (parseFloat(style[key]) || 0), 0);
            const chromeHeight = frameHeight + otherRows.reduce((height, child) => height + child.offsetHeight, 0)
                + otherRows.length * (parseFloat(style.rowGap) || 0);
            const maxPromptHeight = Math.max(24, availableHeight - chromeHeight);
            shell.style.minHeight = `${Math.min(68, maxPromptHeight)}px`;
            shell.style.maxHeight = `${preferredSize ? maxPromptHeight : Math.min(150, maxPromptHeight)}px`;
            shell.style.height = preferredSize ? `${Math.min(maxPromptHeight, Math.max(68, preferredSize.height - chromeHeight))}px` : '';
        }
        const scale = this.stage.scaleX() || 1;
        const left = containerRect.left + this.stage.x() + entry.group.x() * scale;
        const top = containerRect.top + this.stage.y() + entry.group.y() * scale;
        const anchor = {
            left,
            top,
            right: left + Number(entry.data.width || 1) * scale,
            bottom: top + Number(entry.data.height || 1) * scale,
            width: Number(entry.data.width || 1) * scale,
            height: Number(entry.data.height || 1) * scale
        };
        const rect = active.element.getBoundingClientRect();
        const position = getGeneratorComposerPosition(
            anchor,
            { width: rect.width, height: rect.height },
            { width: window.innerWidth, height: window.innerHeight },
            { bounds }
        );
        const origin = active.resizeOrigin || {
            left: position.left + (active.positionOffset?.left || 0),
            top: position.top + (active.positionOffset?.top || 0)
        };
        const positionedLeft = Math.max(bounds.left + 12, Math.min(origin.left, bounds.right - rect.width - 28));
        const positionedTop = Math.max(bounds.top + 12, Math.min(origin.top, bounds.bottom - rect.height - 28));
        if (active.resizeOrigin) {
            active.positionOffset = { left: positionedLeft - position.left, top: positionedTop - position.top };
        }
        position.left = positionedLeft;
        position.top = positionedTop;
        active.element.style.left = `${position.left}px`;
        active.element.style.top = `${position.top}px`;
        active.element.dataset.placement = position.placement;
        if (active.resizeHandle) {
            active.resizeHandle.style.left = `${position.left + rect.width - 8}px`;
            active.resizeHandle.style.top = `${position.top + rect.height - 8}px`;
        }
        this._positionGenerationComposerPopover(active);
    }

    _closeGenerationComposer({ commit = true, keepReferencePick = false } = {}) {
        const active = this._generationComposer;
        if (!active) return;
        active.finishResize?.();
        // 以 items 里的当前对象为准：activeData 是打开时刻捕获的引用，
        // 撤销/重做或切换文件夹组之后可能已经游离，往它上面写会丢输入。
        const activeData = this.items.get(active.nodeId)?.data || active.data;
        if (commit) this._cacheMediaGenerationPromptDraft(activeData);
        if (commit && active.changed && activeData?.nodeType === 'image') {
            this._rememberImageGenerationPreferences(activeData);
        }
        this._closeGenerationComposerPopover(active);
        this._generationComposer = null;
        clearTimeout(active.closeOutsideTimer);
        active.closeOutsideTimer = null;
        document.removeEventListener('pointerdown', active.closeOutside, true);
        document.removeEventListener('keydown', active.closeOnKey, true);
        active.resizeHandle?.remove();
        active.element?.remove();
        const draftEntry = this.items.get(active.nodeId);
        if (draftEntry?.data?.composerDraft) {
            draftEntry.group?.destroy();
            this.items.delete(active.nodeId);
        }
        if (!keepReferencePick && this._activeNodeReferenceTargetId === active.nodeId) {
            this.endMediaReferencePick({ silent: true });
        }
        if (active.mediaSourceId) this._syncGenerationReferenceBadge(active.mediaSourceId);
        if (commit && active.changed) this.emit('change');
    }

    /** 双击 op 节点时打开配置编辑器，允许输入文本/数值 */
    openOpNodeEditor(nodeId) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.kind !== 'op') return;
        const { data } = entry;
        if (data.nodeType === 'image' || data.nodeType === 'video') {
            this.openGenerationComposer(nodeId);
            return;
        }
        const def = NODE_TYPES[data.nodeType] || {};
        data.config = data.config || {};
        const fields = this._opConfigFields(data, def);
        if (!fields.length) return;

        this._removeOpNodeEditor();

        const overlay = document.createElement('div');
        overlay.className = 'plan-editor-overlay op-node-editor-overlay';
        overlay.innerHTML = `
            <div class="plan-editor op-node-editor" role="dialog" aria-modal="true">
                <div class="plan-editor-header">
                    <input class="plan-editor-title" value="${escapeHtml(data.title || def.title || data.nodeType)}" aria-label="节点标题">
                    <button class="plan-editor-close" type="button" title="关闭">×</button>
                </div>
                <div class="plan-editor-table-wrap op-node-editor-body"></div>
                <div class="plan-editor-footer">
                    <div></div>
                    <div class="plan-editor-footer-actions">
                        <button class="plan-editor-cancel" type="button">取消</button>
                        <button class="plan-editor-save" type="button">保存</button>
                    </div>
                </div>
            </div>
        `;

        const body = overlay.querySelector('.op-node-editor-body');
        const draft = { ...data.config };
        const inputs = [];
        let applyVideoProfile = () => {};

        if (['text', 'image', 'video'].includes(data.nodeType)) {
            const providerOptions = this.options.getGenerationProviders?.(data.nodeType) || [];
            const wrap = document.createElement('label');
            wrap.className = 'op-node-field';
            const label = document.createElement('span');
            label.className = 'op-node-field-label';
            label.textContent = 'API / 模型';
            const select = document.createElement('select');
            select.className = 'plan-cell-input';
            const empty = document.createElement('option');
            empty.value = '';
            empty.textContent = providerOptions.length ? '请选择模型' : '请先在设置中添加 API';
            select.appendChild(empty);
            providerOptions.forEach(provider => {
                const option = document.createElement('option');
                option.value = provider.id;
                option.textContent = `${provider.name} (${provider.model})`;
                option.dataset.sourceProviderId = provider.sourceProviderId;
                option.dataset.model = provider.model;
                select.appendChild(option);
            });
            select.value = draft.providerId || '';
            select.addEventListener('change', () => {
                const option = select.selectedOptions[0];
                draft.providerId = select.value || null;
                draft.sourceProviderId = option?.dataset.sourceProviderId || null;
                draft.model = option?.dataset.model || '';
                applyVideoProfile();
            });
            wrap.append(label, select);
            body.appendChild(wrap);
        }

        fields.forEach(field => {
            const wrap = document.createElement('label');
            wrap.className = 'op-node-field';
            const label = document.createElement('span');
            label.className = 'op-node-field-label';
            label.textContent = field.label || field.key;
            wrap.appendChild(label);

            const current = draft[field.key] ?? field.default ?? '';
            let control;
            if (field.type === 'textarea') {
                control = document.createElement('textarea');
                control.className = 'plan-cell-input';
                control.rows = 4;
                control.value = String(current);
            } else if (field.type === 'checkbox') {
                wrap.classList.add('is-checkbox');
                control = document.createElement('input');
                control.className = 'op-node-checkbox';
                control.type = 'checkbox';
                control.checked = Boolean(current);
            } else if (field.type === 'select') {
                control = document.createElement('select');
                control.className = 'plan-cell-input';
                (field.options || []).forEach(value => {
                    const option = document.createElement('option');
                    option.value = String(value);
                    option.textContent = String(value);
                    control.appendChild(option);
                });
                control.value = String(current);
            } else {
                control = document.createElement('input');
                control.className = 'plan-cell-input';
                control.type = field.type === 'number' ? 'number' : 'text';
                control.value = String(current);
            }
            const readValue = () => field.type === 'checkbox'
                ? control.checked
                : field.type === 'number'
                    ? (control.value === '' ? '' : Number(control.value))
                    : control.value;
            control.addEventListener('input', () => { draft[field.key] = readValue(); });
            inputs.push({ field, control, wrap });
            wrap.appendChild(control);
            body.appendChild(wrap);
        });

        if (data.nodeType === 'video') {
            applyVideoProfile = () => {
                const nextFields = new Map(
                    this._opConfigFields(data, def, draft).map(field => [field.key, field])
                );
                inputs.forEach(input => {
                    const nextField = nextFields.get(input.field.key);
                    input.wrap.hidden = !nextField;
                    if (!nextField) {
                        if (input.field.type === 'checkbox') {
                            input.control.checked = false;
                            draft[input.field.key] = false;
                        }
                        return;
                    }
                    if (input.field.type !== 'select') return;
                    const previousValue = String(draft[input.field.key] ?? input.control.value ?? '');
                    const options = (nextField.options || []).map(String);
                    input.control.replaceChildren(...options.map(value => {
                        const option = document.createElement('option');
                        option.value = value;
                        option.textContent = value;
                        return option;
                    }));
                    const fallback = String(nextField.default ?? options[0] ?? '');
                    input.control.value = options.includes(previousValue) ? previousValue : fallback;
                    draft[input.field.key] = input.control.value;
                });
            };
            applyVideoProfile();
        }

        document.body.appendChild(overlay);
        const titleInput = overlay.querySelector('.plan-editor-title');
        (inputs[0]?.control || titleInput)?.focus();

        const close = () => this._removeOpNodeEditor();
        const save = () => {
            inputs.forEach(({ field, control }) => {
                data.config[field.key] = field.type === 'checkbox'
                    ? control.checked
                    : field.type === 'number'
                        ? (control.value === '' ? '' : Number(control.value))
                        : control.value;
            });
            Object.assign(data.config, draft);
            data.model = data.config.model || '';
            const title = titleInput.value.trim();
            if (title) data.title = title;
            this.refreshOpNode(nodeId);
            this.emit('change');
            close();
        };

        overlay.querySelector('.plan-editor-close')?.addEventListener('click', close);
        overlay.querySelector('.plan-editor-cancel')?.addEventListener('click', close);
        overlay.querySelector('.plan-editor-save')?.addEventListener('click', save);
        overlay.addEventListener('mousedown', event => {
            if (event.target === overlay) close();
        });
        overlay.addEventListener('keydown', event => {
            if (event.key === 'Escape') { close(); return; }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) save();
        });
    }

    _removeOpNodeEditor() {
        document.querySelectorAll('.op-node-editor-overlay').forEach(node => node.remove());
    }

    /** 状态变化后只重绘该节点，避免整层刷新 */
    refreshOpNode(nodeId) {
        const entry = this.items.get(nodeId);
        if (!entry?.data || entry.data.kind !== 'op') return;
        const { group, data } = entry;
        if ((data.nodeType === 'image' || data.nodeType === 'video') && getGeneratorResultEntries(data).length === 0) {
            const reference = this._opReferenceEntries(data)[0]?.source;
            const size = getGeneratorPlaceholderSize(data.nodeType, data.config, reference);
            data.width = size.width;
            data.height = size.height;
        }
        if (data.composerDraft) {
            if (this._generationComposer?.nodeId === nodeId) this._renderGenerationComposerReferences(nodeId);
            this._syncGenerationComposerStatus(nodeId);
            this._positionGenerationComposer();
            return;
        }
        this._drawOpNode(group, data, data.width || OP_NODE_WIDTH, data.height || OP_NODE_HEIGHT);
        if (data.nodeType === 'text') this._ensurePersistentTextEditor(nodeId);
        this.graphView?.renderPorts(nodeId);
        if (this._generationComposer?.nodeId === nodeId) this._renderGenerationComposerReferences(nodeId);
        this._syncGenerationComposerStatus(nodeId);
        this._positionGenerationComposer();
        this.layer.batchDraw();
    }

    async _convertImageGeneratorToMedia(sourceItem, output, filePath) {
        const entry = this.items.get(sourceItem?.id);
        if (!entry?.group || !filePath) return null;

        const sourceId = sourceItem.id;
        const wasSelected = this.selectedItems.has(sourceId);
        const sourceReferences = this._opReferenceEntries(sourceItem).map(({ source }) => ({
            itemId: source.id,
            filePath: source.filePath || ''
        }));
        const generation = {
            nodeType: 'image',
            title: sourceItem.title || '图片生成',
            config: JSON.parse(JSON.stringify(sourceItem.config || {})),
            model: sourceItem.model || sourceItem.config?.model || '',
            references: sourceReferences,
            generatedAt: Date.now(),
            ...(output?._generation && typeof output._generation === 'object' ? output._generation : {}),
            replacedGenerator: true
        };
        const resultItem = output?._resultItem || {};
        const mediaType = resolveGeneratorResultMediaType(output, filePath);
        const x = entry.group.x();
        const y = entry.group.y();
        const { width, height } = resolveGenerationDisplaySize({
            referenceSize: {
                width: Math.max(1, Number(sourceItem.width) || Number(resultItem.width) || IMAGE_DEFAULT_WIDTH),
                height: Math.max(1, Number(sourceItem.height) || Number(resultItem.height) || IMAGE_DEFAULT_WIDTH)
            },
            resultSize: resultItem
        });
        const mediaData = {
            ...resultItem,
            ...(sourceItem.displayName ? { displayName: sourceItem.displayName } : {}),
            id: sourceId,
            kind: 'media',
            mediaType,
            filePath,
            x,
            y,
            width,
            height,
            addedAt: Date.now(),
            generation
        };

        if (this._generationComposer?.nodeId === sourceId) this._closeGenerationComposer();
        const originalData = JSON.parse(JSON.stringify(sourceItem));
        const originalConnections = this.graphView?.serialize?.() || [];
        // Keep the generator alive until the replacement and its connections exist.
        Object.keys(sourceItem).forEach(key => { delete sourceItem[key]; });
        Object.assign(sourceItem, mediaData);
        try {
            await this._createCard(sourceItem);
            this.graphView?.convertGeneratorOutputNode(sourceId);
        } catch (error) {
            const replacement = this.items.get(sourceId);
            if (replacement && replacement !== entry) {
                this._unloadContent(replacement);
                replacement.group.destroy();
            }
            Object.keys(sourceItem).forEach(key => { delete sourceItem[key]; });
            Object.assign(sourceItem, originalData);
            this.items.set(sourceId, entry);
            this.graphView?.load(originalConnections);
            throw error;
        }
        entry.group.getAttr('generatorAnimation')?.stop?.();
        this._disposeGeneratorPreviewMedia(entry.group);
        entry.group.destroy();
        this._scheduleCullCheck();
        if (wasSelected) this.selectItem(sourceId, true);
        this._scheduleSelectionToolbarSync();
        this.emit('change');
        return sourceItem;
    }

    /** 图片节点的首个结果替换占位节点；其余结果落成相邻素材卡片。 */
    async _landResult(sourceItem, output) {
        const rawResult = output?.image || output?.video || output?.file || '';
        const filePath = output?._resultFilePath
            || (/^https?:\/\//i.test(String(rawResult)) ? '' : resolveCanvasFilePath(rawResult));
        const resultUrl = output?._resultUrl
            || (/^https?:\/\//i.test(String(rawResult)) ? String(rawResult) : '');
        if (output?._preserveGeneratorStack) sourceItem.preserveGeneratorStack = true;
        if (sourceItem?.kind === 'op' && sourceItem.nodeType === 'image' && filePath && !output?._preserveGeneratorStack) {
            return this._convertImageGeneratorToMedia(sourceItem, output, filePath);
        }
        if (sourceItem?.kind === 'op' && ['image', 'video'].includes(sourceItem.nodeType)) {
            if (!applyGeneratorStackResult(sourceItem, { ...output,
                _resultFilePath: filePath, _resultUrl: resultUrl })) return null;
            this.refreshOpNode(sourceItem.id);
            this.emit('change');
            return sourceItem;
        }
        if (!filePath) return null;              // 纯文本产物留在缓存里，不落地
        const generatedKind = sourceItem.generation?.nodeType || sourceItem.nodeType;
        const generatedConfig = sourceItem.generation?.config || sourceItem.config || {};
        const firstReference = sourceItem.kind === 'op'
            ? this._opReferenceEntries(sourceItem)[0]?.source || null
            : sourceItem;
        const displaySize = resolveGenerationDisplaySize({
            kind: generatedKind,
            referenceSize: firstReference ? {
                width: firstReference.width,
                height: firstReference.height
            } : null,
            ratio: generatedConfig.ratio,
            size: generatedKind === 'image'
                ? `${Number(generatedConfig.width) || 1024}x${Number(generatedConfig.height) || 1024}`
                : '',
            longEdge: VIDEO_PLACEHOLDER_LONG_EDGE
        });
        const existing = this._findItemByFilePath(filePath);
        if (existing) {
            if (output?._generation && typeof output._generation === 'object') {
                existing.data.generation = JSON.parse(JSON.stringify(output._generation));
            }
            if (!existing.data.fromNodeId && Date.now() - Number(existing.data.addedAt || 0) < 10000) {
                const at = this._findResultSlot(sourceItem);
                existing.data.fromNodeId = sourceItem.id;
                existing.data.x = at.x;
                existing.data.y = at.y;
                existing.group.position(at);
                this._applyGeneratedDisplaySize(existing, displaySize.width, displaySize.height);
                this.graphView?.sync();
                this.emit('change');
            }
            this._connectResultHistory(sourceItem, output, existing.data.id);
            return existing.data;
        }

        const at = this._findResultSlot(sourceItem);
        const data = {
            ...(output?._resultItem || {}),
            id: output?._resultItem?.id || Date.now().toString() + Math.random().toString(36).substr(2, 5),
            filePath,
            x: at.x,
            y: at.y,
            width: displaySize.width,
            height: displaySize.height,
            mediaType: resolveGeneratorResultMediaType(output, filePath),
            addedAt: Date.now(),
            fromNodeId: sourceItem.id,
            generation: output?._generation && typeof output._generation === 'object'
                ? JSON.parse(JSON.stringify(output._generation))
                : undefined
        };

        // 必须 await：_createCard 是异步的（canvas.js:2638），
        // 卡片的 Konva 组建好之后端口才存在，连线才有落点。
        await this._createCard(data);
        this._scheduleCullCheck();
        this.emit('capturedFile', data);

        this._connectResultHistory(sourceItem, output, data.id);
        return data;
    }

    _connectResultHistory(sourceItem, output, resultNodeId) {
        const alreadyConnected = this.graphView?.connections?.some(connection =>
            connection.kind === 'history'
            && connection.from.nodeId === sourceItem.id
            && connection.to.nodeId === resultNodeId
        );
        if (alreadyConnected) return;
        this.graphView?.connect(
            { nodeId: sourceItem.id, port: this._resultPortName(sourceItem, output) },
            { nodeId: resultNodeId, port: 'source' },
            { kind: 'history', silent: true }
        );
    }

    /** 产物对应的输出端口名，用于连溯源边 */
    _resultPortName(sourceItem, output) {
        if (sourceItem?.kind !== 'op') return 'out';
        const def = NODE_TYPES[sourceItem.nodeType] || {};
        const outputs = def.outputs || [];
        const key = output?.image ? 'image' : output?.video ? 'video' : 'file';
        return outputs.find(p => p.dataType === key)?.name || outputs[0]?.name || 'output';
    }

    /**
     * 产物落点：源节点右侧固定偏移；该位置已被占用时向下顺延，
     * 这样连续生成不会叠在一起。只查一屏范围内的卡片，不做全局布局。
     */
    _findResultSlot(sourceItem) {
        const gap = 40;
        const baseX = (sourceItem.x || 0) + (sourceItem.width || OP_NODE_WIDTH) + gap;
        let y = sourceItem.y || 0;
        const stepY = (sourceItem.height || OP_NODE_HEIGHT) + gap;

        const occupied = (x, cy) => {
            for (const entry of this.items.values()) {
                const d = entry?.data;
                if (!d) continue;
                if (Math.abs((d.x || 0) - x) < gap && Math.abs((d.y || 0) - cy) < gap) return true;
            }
            return false;
        };

        let guard = 0;
        while (occupied(baseX, y) && guard++ < 50) y += stepY;
        return { x: Math.round(baseX), y: Math.round(y) };
    }

    _ensureRunner() {
        if (this.graphRunner) return this.graphRunner;
        this.graphRunner = new GraphRunner({
            captureRunContext: () => ({ projectId: this.storeData.activeGroupId || null,
                targetDir: this.storeData.activeGroupDefaultSaveFolder || this.storeData.defaultSaveFolder || null }),
            beforeRun: () => this.options.flushBoard?.(),
            getItems: () => {
                const map = new Map();
                this.items.forEach((entry, id) => { if (entry?.data) map.set(id, entry.data); });
                return map;
            },
            getConnections: () => this.graphView?.serialize() || [],
            onStatus: (id, item) => {
                if (this.items.get(id)?.data === item) this.refreshOpNode(id);
            },
            onResult: (item, output, context) => this._landRunResult(item, output, context),
            onSettled: (item, context) => this._persistRunStatus(item, context),
            // 复用 main.js 注入的 provider 取值器（canvas.js:5977 同一套）
            getTextProvider: (binding) => this.options.getTextProvider?.(binding) || null,
            getImageProvider: (binding) => this.options.getImageProvider?.(binding) || null,
            getVideoProvider: (binding) => this.options.getVideoProvider?.(binding) || null,
            validateGenerationRequest: assertModelRequest,
            getImageIntentPipelineMode: () => this.options.getImageIntentPipelineMode?.() || 'compiled',
            // 同 main.js：不能用 `|| []` 兜底，否则「用户取消参考图处理」
            // 会被折叠成空数组，生成静默降级为纯文生图。
            prepareImageReferences: (refs) => {
                const prepare = this.options.prepareImageReferences;
                return typeof prepare === 'function' ? prepare(refs) : null;
            },
            createGenerationTask: (details) => this.options.createGenerationTask?.(details) || null,
            updateGenerationTask: (taskId, patch) => this.options.updateGenerationTask?.(taskId, patch) || null,
            recordGenerationError: (taskId, error) => this.options.recordGenerationError?.(taskId, error) || null,
            cancelGenerationTasks: (nodeId, context) => this.options.cancelGenerationTasks?.(nodeId, context) || false
        });
        return this.graphRunner;
    }

    async _landRunResult(sourceItem, output, context) {
        if (!output?.image && !output?.video && !output?.file) return null;
        if (context.runState?.canceled) throw Object.assign(new Error('生成任务已中断'), { code: 'GENERATION_CANCELED' });
        if (context.projectId === (this.storeData.activeGroupId || null) && this.items.get(sourceItem.id)?.data === sourceItem) {
            if (generationNodeSignature(sourceItem) !== generationNodeSignature(context.expectedNode)) {
                throw new Error('生成期间节点已修改，产物已保留，请从任务记录拉取');
            }
            const landed = await this._landResult(sourceItem, output);
            if (!landed) throw new Error('产物未写入画布，请从任务记录拉取');
            return landed;
        }
        if (!context.projectId || !window.flowCanvas?.mcp?.landGenerationResult) {
            throw new Error('原项目落图服务不可用，产物已保留，请从任务记录拉取');
        }
        if (await this.options.flushBoard?.() === false) throw new Error('画板保存冲突，产物已保留，请从任务记录拉取');
        if (context.runState?.canceled) throw Object.assign(new Error('生成任务已中断'), { code: 'GENERATION_CANCELED' });
        const result = await window.flowCanvas.mcp.landGenerationResult({
            projectId: context.projectId, nodeId: sourceItem.id, expectedNode: context.expectedNode, output,
            operationId: JSON.stringify([context.projectId, sourceItem.id, output._resultFilePath || output.image || output.video || output.file])
        });
        if (!result?.success) throw new Error(result?.error || '原项目产物保存失败');
        if (result.sourceNode) {
            Object.keys(sourceItem).forEach(key => delete sourceItem[key]);
            Object.assign(sourceItem, result.sourceNode);
        }
        this.options.syncBackgroundProject?.(context.projectId);
        return result;
    }

    async _persistRunStatus(item, context) {
        if (this.storeData.activeGroupId === context.projectId && this.items.get(item.id)?.data === item) {
            this.emit('change');
            return;
        }
        if (!context.projectId || !window.flowCanvas?.mcp?.updateGenerationNodeStatus) return;
        if (await this.options.flushBoard?.() === false) throw new Error('画板保存冲突，未写回后台运行状态');
        const result = await window.flowCanvas.mcp.updateGenerationNodeStatus({
            projectId: context.projectId, nodeId: item.id, expectedNode: context.expectedNode,
            status: item.runStatus, error: item.runError, operationId: context.operationId
        });
        if (result?.success !== true) throw new Error(result?.error || '原项目状态保存失败');
        this.options.syncBackgroundProject?.(context.projectId);
    }

    /**
     * 中断生成。
     *
     * `runner.cancel()` 只对**内存中仍在跑**的运行有效；对进程被杀、渲染层重载
     * 或终端事件丢失后遗留在 board.json 里的 `running`/`queued` 节点，它返回
     * false。旧实现在这种情况下直接 `return false`，于是用户看到的是一个
     * 永远转圈、点了毫无反应的取消按钮，且没有任何解释。
     *
     * 这里补一条兜底：没有活动运行时，说明这个"正在生成"只是残留状态，
     * 就地复位为 idle 并告知用户，让节点重新可用。
     */
    async _cancelRunningGenerator(nodeId) {
        const canceled = await this._ensureRunner().cancel(nodeId);
        if (canceled) {
            this._showCanvasStatus('正在中断生成任务…', 1800);
            this.refreshOpNode(nodeId);
            this.emit('change');
            return true;
        }

        const entry = this.items.get(nodeId);
        const data = entry?.data;
        const isStaleBusy = data?.runStatus === STATUS.QUEUED || data?.runStatus === STATUS.RUNNING;
        if (!isStaleBusy) return false;

        // 没有在跑的任务，却停在忙碌状态：这是上次会话/重载留下的残影。
        data.runStatus = STATUS.IDLE;
        delete data.runStartedAt;
        data.runError = '';
        this._showCanvasStatus('该任务已不在运行，已重置节点状态', 2600);
        this.refreshOpNode(nodeId);
        this.emit('change');
        return true;
    }

    /** 执行 nodeId 及其全部上游依赖 */
    async runImageNodeWithAgentPlan({ nodeId, prompt } = {}) {
        const data = this.items.get(nodeId)?.data;
        const compiledPrompt = String(prompt || '').trim();
        if (!data || data.nodeType !== 'image') return { ok: false, reason: '图片生成节点不存在' };
        if (!compiledPrompt) return { ok: false, reason: 'Agent 没有返回可执行的生图提示词' };
        if (data.composerDraft && !this._materializeMediaComposerDraft(nodeId)) {
            return { ok: false, reason: '图片生成节点创建失败' };
        }

        data.runError = '';
        clearGeneratorResults(data);
        this._rememberImageGenerationPreferences(data);
        if (this._generationComposer?.nodeId === nodeId) this._generationComposer.changed = false;
        this.emit('change');
        this._syncGenerationComposerStatus(nodeId, 'Agent 已整理，正在提交生成任务…');
        const currentContext = this.getAgentGenerationContext(nodeId);
        const configOverrides = Object.fromEntries(
            (currentContext?.upstreamTextNodeIds || []).map(textNodeId => [textNodeId, { useAi: false }])
        );
        configOverrides[nodeId] = {
            agentCompiledPrompt: compiledPrompt,
            skipImageIntentPipeline: true
        };
        const result = await this.runFromNode(nodeId, {
            configOverrides
        });
        this._syncGenerationComposerStatus(nodeId);
        if (!result?.ok) return result;
        const completedData = this.items.get(nodeId)?.data;
        const filePaths = completedData?.kind === 'media'
            ? [completedData.filePath].filter(Boolean)
            : (Array.isArray(completedData?.resultFilePaths) ? completedData.resultFilePaths.filter(Boolean) : []);
        return { ...result, filePaths };
    }

    async runFromNode(nodeId, options = {}) {
        const data = this.items.get(nodeId)?.data;
        if (data?.nodeType === 'video' && this._getVideoReferenceOverflow(data).length) {
            const reason = '参考素材超出当前模型限制，请调整参考素材或切换模型；原连线已保留';
            this._showCanvasStatus(reason, 0, 'error');
            return { ok: false, reason };
        }
        const runner = this._ensureRunner();
        this._showCanvasStatus('开始执行…');
        const result = await runner.runFrom(nodeId, options);
        if (!result.ok) {
            this._showCanvasStatus(result.canceled ? '生成任务已中断' : (result.reason || '执行失败'), 3200, result.canceled ? 'info' : 'error');
        } else {
            this._showCanvasStatus(`执行完成，共 ${result.ran?.length || 0} 个节点`, 2400, 'success');
            this.emit('change');
        }
        return result;
    }

    addPlan() {
        if (!this.planService) return null;
        const center = this._getViewportCenter();
        const plan = this.planService.createPlan({
            title: '规划矩阵',
            node: {
                x: center.x - PLAN_NODE_WIDTH / 2,
                y: center.y - PLAN_NODE_HEIGHT / 2,
                width: PLAN_NODE_WIDTH,
                height: PLAN_NODE_HEIGHT
            }
        });
        if (!plan) {
            this._showCanvasStatus('请先选择文件夹组');
            return null;
        }

        this._createPlanNode(plan);
        this.clearSelection();
        this.selectItem(plan.id, true);
        this.emit('plansChanged');
        this.emit('change');
        return plan;
    }

    _getViewportCenter() {
        const stagePos = this.stage.position();
        const scale = this.stage.scaleX();
        const container = this.stage.container();
        return {
            x: (container.offsetWidth / 2 - stagePos.x) / scale,
            y: (container.offsetHeight / 2 - stagePos.y) / scale
        };
    }

    _createPlanNode(plan, options = {}) {
        if (!plan) return null;
        const node = plan.node || {};
        const metricPlan = { ...plan, node };
        const metrics = this._getPlanTableMetrics(metricPlan);
        const width = metrics.width;
        const height = metrics.height;
        plan.x = node.x || 0;
        plan.y = node.y || 0;
        plan.width = width;
        plan.height = height;
        plan.node = { ...node, width, height };

        const group = new Konva.Group({
            x: plan.x,
            y: plan.y,
            draggable: true,
            id: plan.id,
            name: 'nodeGroup',
            nodeKind: 'plan'
        });

        this._drawPlanPreview(group, plan, width, height);

        const getCurrentPlan = () => this.plans.get(plan.id)?.data
            || this.planService?.getPlan?.(plan.id)
            || plan;

        group.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
            if (this._hoveredPlanId !== plan.id) {
                this._hoveredPlanId = plan.id;
                this._refreshConnectionInteractionState();
            }
            this._showCanvasStatus('悬停行查看单行连接，点击规划表展开全表连接，Alt 临时总览', 2800);
        });
        group.on('mouseleave', () => {
            document.body.style.cursor = 'default';
            if (this._hoveredPlanId === plan.id) {
                this._hoveredPlanId = null;
                this._refreshConnectionInteractionState();
            }
        });
        group.on('click', (e) => {
            if (e.evt.button === 2) return;
            if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
                if (this.selectedItems.has(plan.id)) {
                    const previousSelection = new Set(this.selectedItems);
                    this.selectedItems.delete(plan.id);
                    this._refreshSelectionVisualState(previousSelection);
                } else {
                    this.selectItem(plan.id, true);
                }
                return;
            }
            if (e.target?.getAttr('isPlanHandle')) return;
            this.selectItem(plan.id, false);
            this.focusPlanInlineEditor(plan.id);
        });
        group.on('contextmenu', (e) => {
            e.cancelBubble = true;
            if (!this.selectedItems.has(plan.id)) {
                this.selectItem(plan.id, false);
            }
            this._showPlanContextMenu(e, getCurrentPlan());
        });
        this.layer.add(group);
        this.plans.set(plan.id, { kind: 'plan', group, data: plan });
        if (options.mountInlineEditor !== false) {
            this._mountPlanInlineEditor(plan);
        }
        return group;
    }

    _drawPlanPreview(group, plan, width, height) {
        group.destroyChildren();
        const hitArea = new Konva.Rect({
            name: 'planHitArea displayNode',
            x: PLAN_HANDLE_X - PLAN_HANDLE_RADIUS - 8,
            width: width - PLAN_HANDLE_X + PLAN_OUTPUT_HANDLE_X_OFFSET + PLAN_HANDLE_RADIUS + 8,
            height,
            fill: 'rgba(0,0,0,0.01)',
            stroke: 'transparent',
            strokeWidth: 0
        });
        group.add(hitArea);

        const metrics = this._getPlanTableMetrics({
            ...plan,
            node: { ...(plan.node || {}), width, height }
        });
        const rows = (plan.rows || []).slice(0, metrics.maxRows);

        rows.forEach((row, rowIndex) => {
            const y = metrics.rowTops[rowIndex] ?? (PLAN_HEADER_ROW_HEIGHT + rowIndex * PLAN_ROW_HEIGHT);
            const rowHeight = metrics.rowHeights[rowIndex] || PLAN_ROW_HEIGHT;
            const anchorY = y + rowHeight / 2;
            const sourceReferences = this._getSourcePlanRowReferences(row);
            const outputReferences = this._getOutputPlanRowReferences(row);
            const isRowActive = this._isPlanRowActive(plan.id, row.id);
            const shouldShowSourceLines = this._shouldShowPlanSourceConnections(plan.id, row.id, row);
            sourceReferences.forEach((reference, index) => {
                this._drawPlanConnectionLine(group, plan, anchorY, reference, {
                    kind: 'source',
                    rowId: row.id,
                    connectionIndex: index,
                    connectionTotal: sourceReferences.length,
                    visible: shouldShowSourceLines
                });
            });
            outputReferences.forEach((reference, index) => {
                this._drawPlanConnectionLine(group, plan, anchorY, reference, {
                    kind: 'output',
                    rowId: row.id,
                    connectionIndex: index,
                    connectionTotal: outputReferences.length,
                    visible: this._shouldShowPlanOutputConnections(plan.id, row.id, row)
                });
            });
            group.add(new Konva.Line({
                points: [PLAN_HANDLE_X + PLAN_HANDLE_RADIUS, anchorY, 0, anchorY],
                stroke: sourceReferences.length ? 'rgba(210,213,218,0.62)' : 'rgba(255,255,255,0.18)',
                strokeWidth: sourceReferences.length ? 1.6 : 1,
                dash: sourceReferences.length ? [] : [3, 4],
                listening: false
            }));
            group.add(new Konva.Circle({
                x: PLAN_HANDLE_X,
                y: anchorY,
                radius: PLAN_HANDLE_RADIUS + 6,
                fill: 'rgba(255,255,255,0.07)',
                visible: isRowActive || this.selectedItems.has(plan.id),
                listening: false
            }));
            const handle = new Konva.Circle({
                x: PLAN_HANDLE_X,
                y: anchorY,
                radius: PLAN_HANDLE_RADIUS,
                fill: sourceReferences.length ? '#0f1b2d' : '#0d121c',
                stroke: sourceReferences.length ? PLAN_SOURCE_CONNECTION_COLOR : 'rgba(210,213,218,0.68)',
                strokeWidth: sourceReferences.length ? 2.4 : 1.8,
                name: 'planRowHandle',
                draggable: true,
                isPlanHandle: true,
                planHandleKind: 'source',
                planId: plan.id,
                rowId: row.id
            });
            handle.on('mouseenter', () => {
                document.body.style.cursor = 'crosshair';
                this._setHoveredPlanRow(plan.id, row.id);
                this._showPlanConnectionHint(
                    plan.x + PLAN_HANDLE_X,
                    plan.y + anchorY,
                    sourceReferences.length
                        ? `${sourceReferences.length} 个参考 · 点击继续连接，双击清空`
                        : '点击选择素材，或拖拽到素材上连接'
                );
                this._showCanvasStatus('单击端口进入连接模式，拖拽到素材也可连接，双击清空本行参考', 2800);
                handle.radius(PLAN_HANDLE_RADIUS + 2);
                this.layer.batchDraw();
            });
            handle.on('mouseleave', () => {
                document.body.style.cursor = 'default';
                this._hidePlanConnectionHint();
                handle.radius(PLAN_HANDLE_RADIUS);
                this.layer.batchDraw();
            });
            handle.on('click tap', e => {
                e.cancelBubble = true;
                this._hidePlanConnectionHint();
                this.selectItem(plan.id, false);
                this._startPlanReferencePick(plan.id, row.id);
            });
            handle.on('dblclick dbltap', e => {
                e.cancelBubble = true;
                this._clearPlanRowReference(plan.id, row.id);
            });
            handle.on('dragstart', e => {
                e.cancelBubble = true;
                if (e.evt && e.evt.button !== 0) {
                    handle.stopDrag();
                    return;
                }
                group.draggable(false);
                this._hidePlanConnectionHint();
                handle.moveToTop();
                this._startPlanReferenceDrag(handle);
            });
            handle.on('dragmove', e => {
                e.cancelBubble = true;
                const target = this._highlightReferenceDropTarget(handle);
                this._updatePlanReferenceDragPreview(handle, target);
            });
            handle.on('dragend', e => {
                e.cancelBubble = true;
                group.draggable(true);
                this._stopPlanReferenceDrag();
                this._finishPlanReferenceDrag(handle);
            });
            group.add(handle);
            this._drawPlanConnectionBadge(group, PLAN_HANDLE_X, anchorY, sourceReferences.length, 'source');

            const outputHandleX = width + PLAN_OUTPUT_HANDLE_X_OFFSET;
            group.add(new Konva.Line({
                points: [width, anchorY, outputHandleX - PLAN_HANDLE_RADIUS, anchorY],
                stroke: outputReferences.length ? 'rgba(236,238,241,0.72)' : 'rgba(255,255,255,0.14)',
                strokeWidth: outputReferences.length ? 1.6 : 1,
                dash: outputReferences.length ? [] : [3, 4],
                listening: false
            }));
            group.add(new Konva.Circle({
                x: outputHandleX,
                y: anchorY,
                radius: PLAN_HANDLE_RADIUS + 6,
                fill: 'rgba(255,255,255,0.09)',
                visible: outputReferences.length > 0 || isRowActive || this.selectedItems.has(plan.id),
                listening: false
            }));
            group.add(new Konva.Circle({
                x: outputHandleX,
                y: anchorY,
                radius: PLAN_HANDLE_RADIUS,
                fill: outputReferences.length ? '#0d2230' : '#0d121c',
                stroke: outputReferences.length ? PLAN_OUTPUT_CONNECTION_COLOR : 'rgba(236,238,241,0.52)',
                strokeWidth: outputReferences.length ? 2.4 : 1.6,
                name: 'planOutputHandle',
                listening: false
            }));
            const outputHotspot = new Konva.Circle({
                x: outputHandleX,
                y: anchorY,
                radius: PLAN_HANDLE_RADIUS + 8,
                fill: 'rgba(255,255,255,0.001)',
                name: 'planOutputHandleHotspot',
                listening: true
            });
            outputHotspot.on('mouseenter', () => {
                document.body.style.cursor = 'help';
                this._setHoveredPlanRow(plan.id, row.id);
                this._showPlanConnectionHint(
                    plan.x + outputHandleX,
                    plan.y + anchorY,
                    outputReferences.length
                        ? `${outputReferences.length} 个输出 · 由生成结果自动连接`
                        : '输出端 · 生成结果后自动连接'
                );
            });
            outputHotspot.on('mouseleave', () => {
                document.body.style.cursor = 'default';
                this._hidePlanConnectionHint();
                this._setHoveredPlanRow(null, null);
            });
            group.add(outputHotspot);
            this._drawPlanConnectionBadge(group, outputHandleX, anchorY, outputReferences.length, 'output');

        });

        this._drawPlanConnectionModeHint(group, plan, width);

        if ((plan.rows || []).length > rows.length) {
            group.add(new Konva.Text({
                x: 0,
                y: height - 24,
                width,
                text: `还有 ${(plan.rows || []).length - rows.length} 行，单击查看完整表格`,
                fontSize: 11,
                fill: '#8a8f98'
            }));
        }
    }

    _getPlanConnectionCounts(plan) {
        return (plan?.rows || []).reduce((counts, row) => {
            counts.source += this._getSourcePlanRowReferences(row).length;
            counts.output += this._getOutputPlanRowReferences(row).length;
            return counts;
        }, { source: 0, output: 0 });
    }

    _drawPlanConnectionModeHint(group, plan, width) {
        const counts = this._getPlanConnectionCounts(plan);
        const total = counts.source + counts.output;
        if (!total) return;

        const hovered = this._hoveredPlanId === plan.id;
        const selected = this.selectedItems.has(plan.id);
        if (!hovered && !selected) return;

        const overview = selected || (hovered && this.isAltPressed);
        const title = overview
            ? (this.isAltPressed && !selected ? '临时总览' : '全表连接')
            : '行级连接';
        const suffix = selected
            ? '点空白收起'
            : (overview ? '松开 Alt 收起' : '悬停行聚焦 · Alt 总览');
        const text = `${title} · ${counts.source} 参考 / ${counts.output} 输出 · ${suffix}`;
        const labelWidth = Math.min(width - 32, Math.max(230, this._estimateTextWidth(text) + 38));
        const x = width - labelWidth - 12;
        const y = -34;
        const stroke = overview ? 'rgba(255, 209, 102, 0.5)' : 'rgba(210, 213, 218, 0.34)';
        const fill = overview ? 'rgba(42, 32, 13, 0.94)' : 'rgba(9, 18, 34, 0.94)';
        const textFill = overview ? '#ffe6a3' : '#dce9ff';
        const hint = new Konva.Group({
            x,
            y,
            name: 'planConnectionModeHint',
            listening: false
        });

        hint.add(new Konva.Rect({
            width: labelWidth,
            height: 24,
            fill,
            stroke,
            strokeWidth: 1,
            cornerRadius: 12,
            shadowColor: overview ? '#ffd166' : PLAN_SOURCE_CONNECTION_COLOR,
            shadowBlur: 14,
            shadowOpacity: overview ? 0.18 : 0.12,
            perfectDrawEnabled: false
        }));
        hint.add(new Konva.Circle({
            x: 13,
            y: 12,
            radius: 4,
            fill: overview ? '#ffd166' : PLAN_SOURCE_CONNECTION_COLOR,
            opacity: 0.9,
            perfectDrawEnabled: false
        }));
        hint.add(new Konva.Text({
            x: 24,
            y: 7,
            width: labelWidth - 34,
            text,
            fill: textFill,
            fontSize: 10,
            fontStyle: 'bold',
            ellipsis: true,
            listening: false
        }));
        group.add(hint);
    }

    _getPlanConnectionVisual(kind, emphasized = false, selected = false, dimmed = false) {
        const base = PLAN_CONNECTION_STYLES[kind] || PLAN_CONNECTION_STYLES.source;
        const mutedOpacity = dimmed ? Math.min(base.mutedOpacity, 0.16) : base.mutedOpacity;
        const mutedWidth = dimmed ? Math.max(1, base.mutedWidth - 0.4) : base.mutedWidth;
        const haloOpacity = dimmed ? 0.1 : 0.34;
        return {
            ...base,
            selected,
            dimmed,
            stroke: selected ? '#ffd166' : (emphasized ? base.activeColor : base.color),
            halo: selected ? 'rgba(255, 209, 102, 0.24)' : base.halo,
            strokeWidth: selected ? base.activeWidth + 0.8 : (emphasized ? base.activeWidth : mutedWidth),
            opacity: selected ? 1 : (emphasized ? base.activeOpacity : mutedOpacity),
            haloOpacity: selected ? 0.95 : (emphasized ? 0.72 : haloOpacity),
            endpointRadius: selected ? 6.2 : (emphasized ? 5.5 : (dimmed ? 3.4 : 4.2))
        };
    }

    _isPlanConnectionEmphasized(planId, rowId, reference = null) {
        return this._isPlanRowActive(planId, rowId)
            || this._referenceMatchesHoveredItem(reference)
            || this._isPlanConnectionSelected(planId, rowId, reference, this._getPlanReferenceKind(reference));
    }

    _hasPlanConnectionFocus() {
        return Boolean(
            this._selectedPlanConnection
            || this._hoveredPlanRowKey
            || this._hoveredReferenceItem
            || this._hoveredConnectionTargetId
            || this._activePlanReferencePick
        );
    }

    _isPlanConnectionDimmed(planId, rowId, reference, selected, emphasized) {
        if (selected || emphasized || !this._hasPlanConnectionFocus()) return false;
        if (this._activePlanReferencePick && this._isPlanReferencePickRow(planId, rowId)) return false;
        return true;
    }

    _getConnectionFanoutOffset(index = 0, total = 1) {
        if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 1) return 0;
        const centered = index - (total - 1) / 2;
        return Math.max(
            -PLAN_CONNECTION_FANOUT_MAX,
            Math.min(PLAN_CONNECTION_FANOUT_MAX, centered * PLAN_CONNECTION_FANOUT_GAP)
        );
    }

    _getConnectionCurvePoints(startX, startY, endX, endY, routeOffset = 0) {
        const direction = endX >= startX ? 1 : -1;
        const horizontal = Math.abs(endX - startX);
        const vertical = Math.abs(endY - startY);
        const dx = Math.max(56, Math.min(280, horizontal * 0.36 + vertical * 0.12));
        return [
            startX,
            startY,
            startX + dx * direction,
            startY + routeOffset,
            endX - dx * direction,
            endY + routeOffset * 0.45,
            endX,
            endY
        ];
    }

    _getBezierPoint(points, t = 0.5) {
        const [x0, y0, x1, y1, x2, y2, x3, y3] = points;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;
        return {
            x: mt2 * mt * x0 + 3 * mt2 * t * x1 + 3 * mt * t2 * x2 + t2 * t * x3,
            y: mt2 * mt * y0 + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3
        };
    }

    _getBezierTangent(points, t = 0.5) {
        const [x0, y0, x1, y1, x2, y2, x3, y3] = points;
        const mt = 1 - t;
        return {
            x: 3 * mt * mt * (x1 - x0) + 6 * mt * t * (x2 - x1) + 3 * t * t * (x3 - x2),
            y: 3 * mt * mt * (y1 - y0) + 6 * mt * t * (y2 - y1) + 3 * t * t * (y3 - y2)
        };
    }

    _truncateMiddle(value, maxLength = 24) {
        const text = String(value || '');
        if (text.length <= maxLength) return text;
        const keep = Math.max(4, Math.floor((maxLength - 1) / 2));
        return `${text.slice(0, keep)}…${text.slice(-keep)}`;
    }

    _getPlanConnectionLabel(reference, kind, target) {
        const fileName = target?.data?.filePath
            ? this._fileNameFromPath(target.data.filePath)
            : (reference?.name || this._fileNameFromPath(reference?.filePath) || '未命名素材');
        return `${kind === 'output' ? '输出' : '参考'} · ${this._truncateMiddle(fileName, 26)}`;
    }

    _getPlanRowConnectionTitle(plan, rowId) {
        const row = (plan?.rows || []).find(entry => entry.id === rowId);
        if (!row) return '未命名规划行';
        const title = row.cells?.title || row.cells?.stage || row.cells?.content || '';
        return this._truncateMiddle(title || '未命名规划行', 32);
    }

    _drawPlanConnectionBadge(group, x, y, count, kind = 'source') {
        if (!count) return;
        const text = count > 9 ? '9+' : String(count);
        const isOutput = kind === 'output';
        const width = text.length > 1 ? 22 : 18;
        const badgeX = isOutput ? x + 6 : x - width - 6;
        const badgeY = y - PLAN_HANDLE_RADIUS - PLAN_CONNECTION_BADGE_HEIGHT + 3;
        const stroke = isOutput ? 'rgba(236,238,241,0.52)' : 'rgba(210,213,218,0.5)';
        const fill = isOutput ? '#102536' : '#141a24';
        const textFill = isOutput ? '#d6f6ff' : '#c9ddff';

        group.add(new Konva.Rect({
            x: badgeX,
            y: badgeY,
            width,
            height: PLAN_CONNECTION_BADGE_HEIGHT,
            fill,
            stroke,
            strokeWidth: 1,
            cornerRadius: PLAN_CONNECTION_BADGE_HEIGHT / 2,
            shadowColor: isOutput ? PLAN_OUTPUT_CONNECTION_COLOR : PLAN_SOURCE_CONNECTION_COLOR,
            shadowBlur: 8,
            shadowOpacity: 0.16,
            listening: false,
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Text({
            x: badgeX,
            y: badgeY + 4,
            width,
            height: 10,
            text,
            fill: textFill,
            fontSize: 8,
            fontStyle: 'bold',
            align: 'center',
            listening: false
        }));
    }

    _ensurePlanConnectionHint() {
        if (this.connectionHintGroup && !this.connectionHintGroup.isDestroyed()) {
            return this.connectionHintGroup;
        }
        const group = new Konva.Group({
            name: 'planConnectionHint',
            listening: false,
            visible: false
        });
        group.add(new Konva.Rect({
            name: 'planConnectionHintBg',
            height: PLAN_CONNECTION_HINT_HEIGHT,
            fill: 'rgba(11, 19, 34, 0.95)',
            stroke: 'rgba(210, 213, 218, 0.38)',
            strokeWidth: 1,
            cornerRadius: PLAN_CONNECTION_HINT_HEIGHT / 2,
            shadowColor: PLAN_SOURCE_CONNECTION_COLOR,
            shadowBlur: 14,
            shadowOpacity: 0.18,
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Text({
            name: 'planConnectionHintText',
            x: 10,
            y: 7,
            height: 10,
            fill: '#dce9ff',
            fontSize: 10,
            fontStyle: 'bold',
            listening: false
        }));
        this.layer.add(group);
        this.connectionHintGroup = group;
        return group;
    }

    _showPlanConnectionHint(x, y, text) {
        const hint = this._ensurePlanConnectionHint();
        const width = Math.min(260, Math.max(148, this._estimateTextWidth(text) + 24));
        hint.findOne('.planConnectionHintBg')?.width(width);
        hint.findOne('.planConnectionHintText')?.width(width - 20);
        hint.findOne('.planConnectionHintText')?.text(text);
        hint.position({ x: x + 12, y: y - PLAN_CONNECTION_HINT_HEIGHT - 12 });
        hint.visible(true);
        hint.moveToTop();
        this.layer.batchDraw();
    }

    _hidePlanConnectionHint() {
        if (!this.connectionHintGroup) return;
        this.connectionHintGroup.visible(false);
        this.layer.batchDraw();
    }

    _getPlanReferenceSnapshot(reference = {}, kind = '') {
        return {
            itemId: reference.itemId || '',
            filePath: reference.filePath || '',
            name: reference.name || '',
            kind: kind || reference.kind || reference.role || ''
        };
    }

    _isPlanConnectionSelected(planId, rowId, reference, kind = 'source') {
        const selected = this._selectedPlanConnection;
        return Boolean(
            selected
            && selected.planId === planId
            && selected.rowId === rowId
            && selected.kind === kind
            && this._samePlanReference(selected.reference, reference, kind)
        );
    }

    _isPlanRowConnectionSelected(planId, rowId) {
        const selected = this._selectedPlanConnection;
        return Boolean(selected && selected.planId === planId && selected.rowId === rowId);
    }

    _selectPlanConnection(planId, rowId, reference, kind = 'source', target = null) {
        this._selectedPlanConnection = {
            planId,
            rowId,
            kind,
            reference: this._getPlanReferenceSnapshot(reference, kind)
        };
        const didRefresh = this._setHoveredConnection(planId, rowId, target);
        if (target?.data?.id) {
            this._setItemReferenceHighlight(target.data.id, true, { mode: 'connection' });
        }
        if (!didRefresh) this._refreshConnectionInteractionState();
    }

    _removeSelectedPlanConnection() {
        const selected = this._selectedPlanConnection;
        if (!selected) return false;
        return this._removePlanRowReference(selected.planId, selected.rowId, selected.reference, selected.kind);
    }

    _focusCanvasEntry(entry, { scale = null } = {}) {
        if (!entry?.group) return;
        const node = entry.group.findOne('.displayNode')
            || entry.group.findOne('.fallbackBg')
            || entry.group.findOne('.fallbackIcon')
            || entry.group.findOne('.planHitArea');
        const rect = node?.getClientRect({ relativeTo: this.layer });
        const center = rect
            ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
            : { x: entry.group.x(), y: entry.group.y() };
        const container = this.stage.container();
        const nextScale = scale || Math.max(0.28, Math.min(1.25, this.stage.scaleX()));
        this.stage.to({
            x: container.offsetWidth / 2 - center.x * nextScale,
            y: container.offsetHeight / 2 - center.y * nextScale,
            scaleX: nextScale,
            scaleY: nextScale,
            duration: 0.18,
            easing: Konva.Easings.EaseOut
        });
        this.emit('change');
    }

    _focusPlanConnectionRow(planId, rowId) {
        const planEntry = this.plans.get(planId);
        if (!planEntry) return;
        const selectedConnection = this._selectedPlanConnection;
        this.selectItem(planId, false);
        this._selectedPlanConnection = selectedConnection;
        this._setHoveredPlanRow(planId, rowId);
        this._focusCanvasEntry(planEntry);
        requestAnimationFrame(() => this.focusPlanInlineEditor(planId));
        this._refreshConnectionInteractionState();
        this._showCanvasStatus('已定位到规划行');
    }

    _focusPlanConnectionTarget(target) {
        if (!target?.data?.id) return;
        const selectedConnection = this._selectedPlanConnection;
        this.selectItem(target.data.id, false);
        this._selectedPlanConnection = selectedConnection;
        this._setHoveredReferenceItem(target.data.id, target.data.filePath);
        this._focusCanvasEntry(target);
        this._refreshConnectionInteractionState();
        this._showCanvasStatus('已定位到连接素材');
    }

    _drawPlanConnectionToolbar(group, labelWidth, visual, options = {}) {
        if (!visual.selected) return;
        const actions = [
            { label: '定位行', action: () => this._focusPlanConnectionRow(options.plan.id, options.rowId) },
            options.target ? { label: '素材', action: () => this._focusPlanConnectionTarget(options.target) } : null,
            {
                label: '断开',
                danger: true,
                action: () => this._removePlanRowReference(options.plan.id, options.rowId, options.reference, options.kind)
            }
        ].filter(Boolean);
        const gap = 4;
        const widths = actions.map(action => Math.max(36, this._estimateTextWidth(action.label) + 18));
        const toolbarWidth = Math.min(
            labelWidth,
            widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1)
        );
        const toolbarX = options.toolbarX ?? 0;
        const toolbarRight = toolbarX + labelWidth;
        let cursorX = toolbarX + Math.max(0, (labelWidth - toolbarWidth) / 2);
        const toolbarY = options.toolbarY ?? PLAN_CONNECTION_LABEL_HEIGHT + 5;

        actions.forEach((action, index) => {
            const buttonWidth = Math.min(widths[index], toolbarRight - cursorX);
            const buttonGroup = new Konva.Group({
                x: cursorX,
                y: toolbarY,
                name: 'planConnectionToolbarButton',
                listening: true
            });
            buttonGroup.add(new Konva.Rect({
                width: buttonWidth,
                height: PLAN_CONNECTION_TOOLBAR_HEIGHT,
                fill: action.danger ? 'rgba(84, 31, 37, 0.94)' : 'rgba(13, 18, 30, 0.94)',
                stroke: action.danger ? 'rgba(255, 130, 130, 0.38)' : 'rgba(255, 209, 102, 0.34)',
                strokeWidth: 1,
                cornerRadius: 7,
                shadowColor: action.danger ? '#ff8d8d' : visual.stroke,
                shadowBlur: 10,
                shadowOpacity: 0.14,
                perfectDrawEnabled: false
            }));
            buttonGroup.add(new Konva.Text({
                x: 0,
                y: 6,
                width: buttonWidth,
                text: action.label,
                fill: action.danger ? '#ffd0d0' : '#ffe6a3',
                fontSize: 10,
                fontStyle: 'bold',
                align: 'center',
                listening: false
            }));
            buttonGroup.on('mouseenter', () => {
                document.body.style.cursor = 'pointer';
                this._setHoveredConnection(options.plan.id, options.rowId, options.target);
            });
            buttonGroup.on('mouseleave', () => {
                document.body.style.cursor = 'default';
                this._clearHoveredConnection(options.target);
            });
            buttonGroup.on('click tap', e => {
                e.cancelBubble = true;
                action.action();
            });
            group.add(buttonGroup);
            cursorX += buttonWidth + gap;
        });
    }

    _drawSelectedPlanConnectionCard(group, anchor, visual, labelText, options = {}) {
        const isOutput = options.kind === 'output';
        const cardWidth = PLAN_CONNECTION_FOCUS_CARD_WIDTH;
        const cardHeight = PLAN_CONNECTION_FOCUS_CARD_HEIGHT;
        const planWidth = options.plan?.width || options.plan?.node?.width || PLAN_NODE_WIDTH;
        const planHeight = options.plan?.height || options.plan?.node?.height || PLAN_NODE_HEIGHT;
        const cardX = Math.max(PLAN_HANDLE_X - 18, Math.min(planWidth - cardWidth + 18, anchor.x - cardWidth / 2));
        const cardY = Math.max(-cardHeight - 14, Math.min(planHeight - cardHeight + 14, anchor.y - cardHeight - 16 + (options.labelOffset || 0)));
        const targetName = options.target?.data?.filePath
            ? this._fileNameFromPath(options.target.data.filePath)
            : (options.reference?.name || this._fileNameFromPath(options.reference?.filePath) || '未命名素材');
        const rowTitle = this._getPlanRowConnectionTitle(options.plan, options.rowId);
        const directionText = isOutput ? '规划行  →  输出素材' : '参考素材  →  规划行';
        const typeText = isOutput ? '输出链路' : '参考链路';
        const typeWidth = Math.max(76, this._estimateTextWidth(typeText) + 22);
        const card = new Konva.Group({
            x: cardX,
            y: cardY,
            name: 'planConnectionFocusCard',
            listening: true
        });

        card.add(new Konva.Rect({
            width: cardWidth,
            height: cardHeight,
            fill: isOutput ? 'rgba(9, 30, 42, 0.97)' : 'rgba(17, 20, 32, 0.97)',
            stroke: visual.stroke,
            strokeWidth: 1.35,
            cornerRadius: 14,
            shadowColor: visual.stroke,
            shadowBlur: 22,
            shadowOpacity: 0.24,
            perfectDrawEnabled: false
        }));
        card.add(new Konva.Rect({
            x: 10,
            y: 10,
            width: typeWidth,
            height: 20,
            fill: isOutput ? 'rgba(255, 255, 255, 0.09)' : 'rgba(255, 255, 255, 0.07)',
            stroke: isOutput ? 'rgba(236, 238, 241, 0.34)' : 'rgba(210, 213, 218, 0.3)',
            strokeWidth: 1,
            cornerRadius: 10,
            listening: false,
            perfectDrawEnabled: false
        }));
        card.add(new Konva.Text({
            x: 21,
            y: 15,
            text: typeText,
            fill: isOutput ? '#d8f8ff' : '#dce9ff',
            fontSize: 10,
            fontStyle: 'bold',
            listening: false
        }));
        card.add(new Konva.Text({
            x: 10 + typeWidth + 12,
            y: 15,
            width: cardWidth - typeWidth - 34,
            text: directionText,
            fill: '#f7d990',
            fontSize: 10,
            fontStyle: 'bold',
            ellipsis: true,
            listening: false
        }));
        card.add(new Konva.Text({
            x: 12,
            y: 38,
            width: cardWidth - 24,
            text: labelText,
            fill: '#fff2c6',
            fontSize: 12,
            fontStyle: 'bold',
            ellipsis: true,
            listening: false
        }));
        card.add(new Konva.Text({
            x: 12,
            y: 56,
            width: cardWidth - 24,
            text: `${rowTitle} · ${this._truncateMiddle(targetName, 28)}`,
            fill: 'rgba(226, 232, 240, 0.76)',
            fontSize: 10,
            ellipsis: true,
            listening: false
        }));
        this._drawPlanConnectionToolbar(card, cardWidth - 24, visual, {
            ...options,
            toolbarX: 12,
            toolbarY: 66
        });

        card.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
            this._setHoveredConnection(options.plan.id, options.rowId, options.target);
        });
        card.on('mouseleave', () => {
            document.body.style.cursor = 'default';
            this._clearHoveredConnection(options.target);
        });
        card.on('click tap', e => {
            e.cancelBubble = true;
            this.selectItem(options.plan.id, false);
            this._selectPlanConnection(options.plan.id, options.rowId, options.reference, options.kind, options.target);
        });

        group.add(card);
    }

    _drawPlanConnectionLabel(group, points, visual, labelText, options = {}) {
        const anchor = this._getBezierPoint(points, options.labelT ?? 0.52);
        if (visual.selected) {
            this._drawSelectedPlanConnectionCard(group, anchor, visual, labelText, options);
            return;
        }
        const actionText = 'Del 断开';
        const actionWidth = visual.selected ? Math.max(48, this._estimateTextWidth(actionText) + 16) : 0;
        const removeButtonWidth = 26;
        const labelPadding = visual.selected ? 52 + actionWidth : 42;
        const labelWidth = Math.min(
            visual.selected ? PLAN_CONNECTION_SELECTED_LABEL_MAX_WIDTH : PLAN_CONNECTION_LABEL_MAX_WIDTH,
            Math.max(88, this._estimateTextWidth(labelText) + labelPadding)
        );
        const labelX = anchor.x - labelWidth / 2;
        const labelY = anchor.y - PLAN_CONNECTION_LABEL_HEIGHT - 10 + (options.labelOffset || 0);
        const isOutput = options.kind === 'output';
        const actionX = labelWidth - removeButtonWidth - actionWidth - 4;
        const textWidth = visual.selected
            ? Math.max(42, actionX - 14)
            : labelWidth - 34;
        const labelGroup = new Konva.Group({
            x: labelX,
            y: labelY,
            name: 'planConnectionLabel',
            listening: true
        });

        labelGroup.add(new Konva.Rect({
            width: labelWidth,
            height: PLAN_CONNECTION_LABEL_HEIGHT,
            fill: visual.selected
                ? 'rgba(48, 37, 12, 0.96)'
                : (isOutput ? 'rgba(8, 35, 48, 0.94)' : 'rgba(11, 19, 34, 0.94)'),
            stroke: visual.stroke,
            strokeWidth: visual.selected ? 1.4 : 1,
            cornerRadius: PLAN_CONNECTION_LABEL_HEIGHT / 2,
            shadowColor: visual.stroke,
            shadowBlur: visual.selected ? 18 : 12,
            shadowOpacity: visual.selected ? 0.3 : 0.16,
            perfectDrawEnabled: false
        }));
        labelGroup.add(new Konva.Text({
            x: 10,
            y: 6,
            width: textWidth,
            text: labelText,
            fill: visual.selected ? '#fff2c6' : (isOutput ? '#e8fbff' : '#eaf2ff'),
            fontSize: 10,
            fontStyle: 'bold',
            ellipsis: true,
            listening: false
        }));

        if (visual.selected) {
            labelGroup.add(new Konva.Rect({
                x: actionX,
                y: 4,
                width: actionWidth,
                height: 16,
                fill: 'rgba(255, 209, 102, 0.14)',
                stroke: 'rgba(255, 209, 102, 0.38)',
                strokeWidth: 1,
                cornerRadius: 8,
                listening: false,
                perfectDrawEnabled: false
            }));
            labelGroup.add(new Konva.Text({
                x: actionX,
                y: 6,
                width: actionWidth,
                text: actionText,
                fill: '#ffe6a3',
                fontSize: 9,
                fontStyle: 'bold',
                align: 'center',
                listening: false
            }));
        }

        const removeGroup = new Konva.Group({
            x: labelWidth - 22,
            y: 5,
            name: 'planConnectionLabelRemove',
            listening: true
        });
        removeGroup.add(new Konva.Circle({
            x: 7,
            y: 7,
            radius: 7,
            fill: 'rgba(255, 255, 255, 0.08)',
            stroke: 'rgba(255, 255, 255, 0.12)',
            strokeWidth: 1,
            perfectDrawEnabled: false
        }));
        removeGroup.add(new Konva.Text({
            x: 3,
            y: 0,
            width: 8,
            height: 14,
            text: '×',
            fill: '#ffd6d6',
            fontSize: 11,
            align: 'center',
            listening: false
        }));
        removeGroup.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
        });
        removeGroup.on('click tap', e => {
            e.cancelBubble = true;
            this._removePlanRowReference(options.plan.id, options.rowId, options.reference, options.kind);
        });
        labelGroup.add(removeGroup);
        this._drawPlanConnectionToolbar(labelGroup, labelWidth, visual, options);

        labelGroup.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
            this._setHoveredConnection(options.plan.id, options.rowId, options.target);
        });
        labelGroup.on('mouseleave', () => {
            document.body.style.cursor = 'default';
            this._clearHoveredConnection(options.target);
        });
        labelGroup.on('click tap', e => {
            e.cancelBubble = true;
            this.selectItem(options.plan.id, false);
            this._selectPlanConnection(options.plan.id, options.rowId, options.reference, options.kind, options.target);
            this._showCanvasStatus('已选中连接线，可定位素材或按 Delete 断开');
        });

        group.add(labelGroup);
    }

    _drawConnectionEndpoint(group, x, y, visual, isOutput) {
        if (visual.selected) {
            group.add(new Konva.Circle({
                x,
                y,
                radius: visual.endpointRadius + 6,
                fill: 'rgba(255, 209, 102, 0.08)',
                stroke: 'rgba(255, 209, 102, 0.76)',
                strokeWidth: 1.4,
                listening: false,
                perfectDrawEnabled: false
            }));
        }
        group.add(new Konva.Circle({
            x,
            y,
            radius: visual.endpointRadius + 3,
            fill: visual.halo,
            opacity: visual.haloOpacity,
            listening: false,
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Circle({
            x,
            y,
            radius: visual.endpointRadius,
            fill: '#0c111b',
            stroke: visual.stroke,
            strokeWidth: isOutput ? 2 : 1.6,
            opacity: visual.dimmed ? visual.opacity : Math.min(1, visual.opacity + 0.08),
            listening: false,
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Circle({
            x,
            y,
            radius: Math.max(1.7, visual.endpointRadius - 2.4),
            fill: visual.stroke,
            opacity: visual.dimmed ? Math.min(0.2, visual.opacity + 0.02) : Math.min(1, visual.opacity + 0.12),
            listening: false,
            perfectDrawEnabled: false
        }));
    }

    _drawConnectionPortFocus(group, x, y, visual, isOutput) {
        if (visual.dimmed) return;
        group.add(new Konva.Circle({
            x,
            y,
            radius: PLAN_HANDLE_RADIUS + (visual.selected ? 8 : 6),
            fill: isOutput ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.06)',
            stroke: visual.stroke,
            strokeWidth: visual.selected ? 1.5 : 1.1,
            opacity: visual.selected ? 0.78 : 0.52,
            listening: false,
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Circle({
            x,
            y,
            radius: PLAN_HANDLE_RADIUS + 2,
            fill: '#0c111b',
            stroke: visual.stroke,
            strokeWidth: visual.selected ? 2.2 : 1.6,
            opacity: visual.selected ? 0.96 : 0.74,
            listening: false,
            perfectDrawEnabled: false
        }));
    }

    _drawConnectionArrow(group, points, visual) {
        const endX = points[6];
        const endY = points[7];
        const angle = Math.atan2(endY - points[5], endX - points[4]);
        const arrowSize = 9;
        group.add(new Konva.Line({
            points: [
                endX,
                endY,
                endX - Math.cos(angle - 0.42) * arrowSize,
                endY - Math.sin(angle - 0.42) * arrowSize,
                endX,
                endY,
                endX - Math.cos(angle + 0.42) * arrowSize,
                endY - Math.sin(angle + 0.42) * arrowSize
            ],
            stroke: visual.stroke,
            strokeWidth: Math.max(2, visual.strokeWidth - 0.4),
            opacity: visual.opacity,
            lineCap: 'round',
            lineJoin: 'round',
            listening: false,
            perfectDrawEnabled: false
        }));
    }

    _drawConnectionStartArrow(group, points, visual) {
        const startX = points[0];
        const startY = points[1];
        const controlX = points[2];
        const controlY = points[3];
        const angle = Math.atan2(startY - controlY, startX - controlX);
        const arrowSize = visual.selected ? 8.5 : 7.5;
        group.add(new Konva.Line({
            points: [
                startX,
                startY,
                startX - Math.cos(angle - 0.42) * arrowSize,
                startY - Math.sin(angle - 0.42) * arrowSize,
                startX,
                startY,
                startX - Math.cos(angle + 0.42) * arrowSize,
                startY - Math.sin(angle + 0.42) * arrowSize
            ],
            stroke: visual.stroke,
            strokeWidth: Math.max(1.8, visual.strokeWidth - 0.6),
            opacity: visual.dimmed ? visual.opacity : Math.min(1, visual.opacity + 0.08),
            lineCap: 'round',
            lineJoin: 'round',
            listening: false,
            perfectDrawEnabled: false
        }));
    }

    _drawConnectionFlowMarkers(group, points, visual, isOutput) {
        if (visual.dimmed) return;
        const markerTs = visual.selected ? [0.38, 0.58] : [0.52];
        markerTs.forEach(t => {
            const point = this._getBezierPoint(points, t);
            const tangent = this._getBezierTangent(points, t);
            const angle = Math.atan2(tangent.y, tangent.x) * 180 / Math.PI;
            const marker = new Konva.Group({
                x: point.x,
                y: point.y,
                rotation: isOutput ? angle : angle + 180,
                listening: false
            });
            marker.add(new Konva.Line({
                points: [-7, -4, 0, 0, -7, 4],
                stroke: visual.stroke,
                strokeWidth: visual.selected ? 2.2 : 1.8,
                opacity: visual.selected ? 0.95 : 0.78,
                lineCap: 'round',
                lineJoin: 'round',
                perfectDrawEnabled: false
            }));
            marker.add(new Konva.Circle({
                x: -10,
                y: 0,
                radius: visual.selected ? 2.2 : 1.7,
                fill: visual.stroke,
                opacity: visual.selected ? 0.72 : 0.45,
                perfectDrawEnabled: false
            }));
            group.add(marker);
        });
    }

    _drawPlanConnectionLine(group, plan, anchorY, reference, options = {}) {
        if (!options.visible) return;
        const target = this._findItemForReference(reference);
        if (!target) return;
        const isOutput = options.kind === 'output';
        const startX = isOutput ? (plan.width + PLAN_OUTPUT_HANDLE_X_OFFSET) : PLAN_HANDLE_X;
        const startY = anchorY;
        const targetPoint = this._getConnectionPointForItem(target, {
            x: plan.x + startX,
            y: plan.y + startY
        });
        if (!targetPoint) return;

        const endX = targetPoint.x - plan.x;
        const endY = targetPoint.y - plan.y;
        const connectionKind = options.kind || 'source';
        const selected = this._isPlanConnectionSelected(plan.id, options.rowId, reference, connectionKind);
        const emphasized = selected || this._isPlanConnectionEmphasized(plan.id, options.rowId, reference);
        const dimmed = this._isPlanConnectionDimmed(plan.id, options.rowId, reference, selected, emphasized);
        const visual = this._getPlanConnectionVisual(connectionKind, emphasized, selected, dimmed);
        const routeOffset = this._getConnectionFanoutOffset(options.connectionIndex, options.connectionTotal);
        const points = this._getConnectionCurvePoints(startX, startY, endX, endY, routeOffset);
        const labelT = 0.52 + Math.max(-0.08, Math.min(0.08, routeOffset / 180));
        const labelOffset = routeOffset * 0.45;
        const connectionLabel = this._getPlanConnectionLabel(reference, connectionKind, target);

        group.add(new Konva.Line({
            points,
            tension: 0,
            bezier: true,
            stroke: visual.halo,
            strokeWidth: visual.strokeWidth + 6,
            opacity: visual.haloOpacity,
            lineCap: 'round',
            lineJoin: 'round',
            listening: false,
            perfectDrawEnabled: false
        }));

        group.add(new Konva.Line({
            points,
            tension: 0,
            bezier: true,
            stroke: visual.stroke,
            strokeWidth: visual.strokeWidth,
            opacity: visual.opacity,
            dash: emphasized ? [] : visual.dash,
            lineCap: 'round',
            lineJoin: 'round',
            listening: false,
            perfectDrawEnabled: false
        }));

        if (emphasized) {
            this._drawConnectionPortFocus(group, startX, startY, visual, isOutput);
            this._drawConnectionFlowMarkers(group, points, visual, isOutput);
        }

        const hitLine = new Konva.Line({
            points,
            tension: 0,
            bezier: true,
            stroke: 'rgba(255,255,255,0.001)',
            strokeWidth: Math.max(16, visual.strokeWidth + 12),
            lineCap: 'round',
            lineJoin: 'round',
            name: 'planConnectionHit',
            listening: true,
            planId: plan.id,
            rowId: options.rowId
        });
        hitLine.on('mouseenter', () => {
            document.body.style.cursor = 'pointer';
            this._setHoveredConnection(plan.id, options.rowId, target);
            this._showCanvasStatus(`${connectionLabel} · 单击选中，Delete 删除，右键更多`, 2800);
        });
        hitLine.on('mouseleave', () => {
            document.body.style.cursor = 'default';
            this._clearHoveredConnection(target);
        });
        hitLine.on('click tap', e => {
            e.cancelBubble = true;
            this.selectItem(plan.id, false);
            this._selectPlanConnection(plan.id, options.rowId, reference, connectionKind, target);
            this._showCanvasStatus('已选中连接线，可定位素材或按 Delete 断开');
        });
        hitLine.on('dblclick dbltap', e => {
            e.cancelBubble = true;
            this._removePlanRowReference(plan.id, options.rowId, reference, connectionKind);
        });
        hitLine.on('contextmenu', e => {
            e.cancelBubble = true;
            e.evt.preventDefault();
            this.selectItem(plan.id, false);
            this._selectPlanConnection(plan.id, options.rowId, reference, connectionKind, target);
            this._showPlanConnectionMenu(e, {
                plan,
                rowId: options.rowId,
                reference,
                kind: connectionKind,
                target
            });
        });
        group.add(hitLine);

        this._drawConnectionEndpoint(group, endX, endY, visual, isOutput);

        if (isOutput) {
            this._drawConnectionArrow(group, points, visual);
        } else {
            this._drawConnectionStartArrow(group, points, visual);
        }

        if (emphasized) {
            this._drawPlanConnectionLabel(
                group,
                points,
                visual,
                connectionLabel,
                {
                    plan,
                    rowId: options.rowId,
                    reference,
                    kind: connectionKind,
                    target,
                    labelT,
                    labelOffset
                }
            );
        }
    }

    _showPlanContextMenu(e, plan) {
        e.evt.preventDefault();
        this._removePlanContextMenu();

        const menu = document.createElement('div');
        menu.className = 'plan-context-menu';
        const items = [
            { label: '聚焦规划表', action: () => this.focusPlanInlineEditor(plan.id) },
            { label: '复制为 Markdown', action: () => this.copyPlanAsMarkdown(plan.id) },
            { label: '删除规划表', danger: true, action: () => this._removeSelectedPlansFromContext() }
        ];

        items.forEach(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `plan-context-item ${item.danger ? 'danger' : ''}`;
            button.textContent = item.label;
            button.addEventListener('click', () => {
                this._removePlanContextMenu();
                item.action();
            });
            menu.appendChild(button);
        });

        menu.style.left = `${e.evt.clientX}px`;
        menu.style.top = `${e.evt.clientY}px`;
        document.body.appendChild(menu);

        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth) menu.style.left = `${window.innerWidth - rect.width - 10}px`;
        if (rect.bottom > window.innerHeight) menu.style.top = `${window.innerHeight - rect.height - 10}px`;

        this._bindPlanContextMenuDismiss(menu);
    }

    _showPlanConnectionMenu(e, { plan, rowId, reference, kind, target }) {
        e.evt.preventDefault();
        this._removePlanContextMenu();

        const isOutput = kind === 'output';
        const targetName = target?.data?.filePath
            ? this._fileNameFromPath(target.data.filePath)
            : (reference?.name || '连接素材');
        const menu = document.createElement('div');
        menu.className = 'plan-context-menu plan-connection-menu';
        const items = [
            {
                label: '定位规划行',
                action: () => {
                    this.selectItem(plan.id, false);
                    this._setHoveredPlanRow(plan.id, rowId);
                    this.focusPlanInlineEditor(plan.id);
                }
            },
            target ? {
                label: `选中素材：${targetName}`,
                action: () => {
                    this.selectItem(target.data.id, false);
                    this._setHoveredReferenceItem(target.data.id, target.data.filePath);
                }
            } : null,
            {
                label: isOutput ? '断开这条输出线' : '断开这条参考线',
                danger: true,
                action: () => this._removePlanRowReference(plan.id, rowId, reference, kind)
            }
        ].filter(Boolean);

        items.forEach(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `plan-context-item ${item.danger ? 'danger' : ''}`;
            button.textContent = item.label;
            button.addEventListener('click', () => {
                this._removePlanContextMenu();
                item.action();
            });
            menu.appendChild(button);
        });

        menu.style.left = `${e.evt.clientX}px`;
        menu.style.top = `${e.evt.clientY}px`;
        document.body.appendChild(menu);

        const rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth) menu.style.left = `${window.innerWidth - rect.width - 10}px`;
        if (rect.bottom > window.innerHeight) menu.style.top = `${window.innerHeight - rect.height - 10}px`;

        this._bindPlanContextMenuDismiss(menu);
    }

    _bindPlanContextMenuDismiss(menu) {
        this._planContextMenuCleanup?.();
        let active = true;
        let close = null;
        const timer = setTimeout(() => {
            if (!active || !menu.isConnected) return;
            close = (event) => {
                if (!menu.contains(event.target)) this._removePlanContextMenu();
            };
            document.addEventListener('mousedown', close);
        }, 0);
        this._planContextMenuCleanup = () => {
            active = false;
            clearTimeout(timer);
            if (close) document.removeEventListener('mousedown', close);
        };
    }

    _removePlanContextMenu() {
        this._planContextMenuCleanup?.();
        this._planContextMenuCleanup = null;
        document.querySelectorAll('.plan-context-menu').forEach(menu => menu.remove());
    }

    _removeSelectedPlansFromContext() {
        const planIds = [...this.selectedItems].filter(id => this.plans.has(id));
        if (planIds.length === 0) return;
        document.dispatchEvent(new CustomEvent('context-remove', { detail: { planIds } }));
    }

    _getPlanTableMetrics(plan) {
        const rawWidth = plan.node?.width || plan.width || PLAN_NODE_WIDTH;
        const rowCount = Math.max(1, plan.rows?.length || 1);
        const width = rawWidth;
        const columns = plan.columns || [];
        const tableX = 0;
        const tableY = 0;
        const headerHeight = PLAN_HEADER_ROW_HEIGHT;
        const availableWidth = width;
        const totalColumnWidth = columns.reduce((sum, column) => sum + (column.width || 120), 0) || availableWidth;
        const scale = availableWidth / totalColumnWidth;
        const colWidths = columns.map(column => Math.max(78, (column.width || 120) * scale));
        const rows = Array.isArray(plan.rows) && plan.rows.length > 0
            ? plan.rows
            : [{ cells: {}, references: [] }];
        const rowHeights = rows
            .slice(0, rowCount)
            .map(row => this._measurePlanRowHeight(row, columns, colWidths));
        while (rowHeights.length < rowCount) rowHeights.push(PLAN_ROW_HEIGHT);
        const rowTops = [];
        let cursorY = headerHeight;
        rowHeights.forEach(rowHeight => {
            rowTops.push(cursorY);
            cursorY += rowHeight;
        });
        const height = cursorY;
        const maxRows = rowCount;
        return { width, height, tableX, tableY, headerHeight, colWidths, rowHeights, rowTops, maxRows };
    }

    _measurePlanRowHeight(row, columns, colWidths) {
        if (!columns.length) return PLAN_ROW_HEIGHT;
        const contentHeight = columns.reduce((maxHeight, column, columnIndex) => {
            const text = column.key === 'assets'
                ? this._formatPlanAssetCell(row)
                : (row?.cells?.[column.key] || '');
            const rightInset = columnIndex === columns.length - 1 ? PLAN_LAST_CELL_TOOLBAR_SPACE : 0;
            return Math.max(
                maxHeight,
                this._measurePlanCellHeight(text, colWidths[columnIndex] || 120, rightInset)
            );
        }, PLAN_ROW_HEIGHT);
        return Math.max(
            PLAN_ROW_HEIGHT,
            Math.ceil(contentHeight + PLAN_CELL_HEIGHT_ALLOWANCE)
        );
    }

    _measurePlanCellHeight(value, columnWidth, rightInset = 0) {
        if (typeof document !== 'undefined') {
            const textarea = this._getPlanMeasureTextarea();
            if (textarea) {
                textarea.style.width = `${Math.max(40, columnWidth)}px`;
                textarea.style.padding = `8px ${8 + rightInset}px 8px 8px`;
                textarea.value = String(value ?? '') || ' ';
                textarea.style.height = '0px';
                return textarea.scrollHeight;
            }
        }
        return PLAN_CELL_VERTICAL_PADDING
            + this._measureWrappedLineCount(value, Math.max(40, columnWidth - rightInset))
            * PLAN_CELL_LINE_HEIGHT;
    }

    _getPlanMeasureTextarea() {
        if (this._planMeasureTextarea?.isConnected) return this._planMeasureTextarea;
        if (typeof document === 'undefined' || !document.body) return null;
        const textarea = document.createElement('textarea');
        textarea.tabIndex = -1;
        textarea.setAttribute('aria-hidden', 'true');
        textarea.rows = 1;
        textarea.wrap = 'soft';
        Object.assign(textarea.style, {
            position: 'fixed',
            left: '-10000px',
            top: '-10000px',
            zIndex: '-1',
            visibility: 'hidden',
            pointerEvents: 'none',
            boxSizing: 'border-box',
            border: '0',
            outline: '0',
            resize: 'none',
            overflow: 'hidden',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'break-word',
            wordBreak: 'break-word',
            background: 'transparent',
            fontSize: '11px',
            fontFamily: 'inherit',
            lineHeight: '1.35'
        });
        document.body.appendChild(textarea);
        this._planMeasureTextarea = textarea;
        return textarea;
    }

    _measureWrappedLineCount(value, columnWidth) {
        const text = String(value ?? '');
        if (!text) return 1;
        const innerWidth = Math.max(24, columnWidth - 16);
        return text.split(/\r?\n/).reduce((lineCount, segment) => {
            const visualWidth = this._estimateTextWidth(segment);
            return lineCount + Math.max(1, Math.ceil(visualWidth / innerWidth));
        }, 0);
    }

    _estimateTextWidth(text) {
        let width = 0;
        String(text || '').split('').forEach(char => {
            if (/[\u2e80-\uffff]/.test(char)) width += 11;
            else if (/\s/.test(char)) width += 4;
            else if (/[A-Z0-9]/.test(char)) width += 7;
            else width += 6;
        });
        return width;
    }

    _planRowKey(planId, rowId) {
        return `${planId}:${rowId}`;
    }

    _isPlanRowActive(planId, rowId) {
        return this._hoveredPlanRowKey === this._planRowKey(planId, rowId);
    }

    _setHoveredPlanRow(planId, rowId) {
        const key = planId && rowId ? this._planRowKey(planId, rowId) : null;
        if (this._hoveredPlanRowKey === key) return;
        this._hoveredPlanRowKey = key;
        this._refreshConnectionInteractionState();
    }

    _mountPlanInlineEditor(plan) {
        if (!this.planInlineLayer || !plan) return;
        this._removePlanInlineEditor(plan.id);

        const metrics = this._getPlanTableMetrics(plan);
        const wrapper = document.createElement('div');
        wrapper.className = 'plan-inline-editor';
        wrapper.dataset.planId = plan.id;
        wrapper.addEventListener('mouseenter', () => {
            if (this._hoveredPlanId !== plan.id) {
                this._hoveredPlanId = plan.id;
                this._refreshConnectionInteractionState();
            }
        });
        wrapper.addEventListener('mouseleave', () => {
            if (this._hoveredPlanId === plan.id) {
                this._hoveredPlanId = null;
                this._refreshConnectionInteractionState();
            }
            if (this._hoveredPlanRowKey?.startsWith(`${plan.id}:`)) {
                this._hoveredPlanRowKey = null;
                this._refreshConnectionInteractionState();
            }
        });
        wrapper.addEventListener('pointermove', event => {
            if (!this._activePlanReferencePick) return;
            event.stopPropagation();
            this._updatePlanReferencePickPreview(null, event);
        }, true);
        wrapper.addEventListener('mousedown', event => {
            if (this._activePlanReferencePick && !event.target?.closest?.('.plan-row-tool-connect')) {
                event.preventDefault();
                event.stopPropagation();
                this._cancelPlanReferencePick('已取消连接参考图');
                return;
            }
            if (event.button === 1) {
                if (this._inlineMiddlePointerHandled) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (document.activeElement?.blur) document.activeElement.blur();
                this._startCanvasPanFromClientPoint(event, { passthroughElement: wrapper });
                return;
            }
            if (this._shouldStartInlinePlanDrag(event)) {
                this._startInlinePlanDrag(plan.id, event);
                return;
            }
            event.stopPropagation();
        }, true);
        wrapper.addEventListener('click', event => event.stopPropagation());
        wrapper.addEventListener('dblclick', event => event.stopPropagation());
        wrapper.addEventListener('contextmenu', event => {
            event.preventDefault();
            event.stopPropagation();
            this.selectItem(plan.id, false);
            this._showPlanContextMenu({ evt: event, cancelBubble: false }, plan);
        });
        wrapper.addEventListener('mouseup', event => {
            if (event.button === 1) {
                event.preventDefault();
            }
        }, true);
        wrapper.addEventListener('auxclick', event => {
            if (event.button === 1) {
                event.preventDefault();
                event.stopPropagation();
                if (document.activeElement?.blur) document.activeElement.blur();
            }
        }, true);
        wrapper.addEventListener('wheel', event => {
            event.stopPropagation();
            this._zoomCanvasAtClientPoint(event);
        }, { passive: false });

        const table = document.createElement('table');
        table.className = 'plan-inline-table';

        const thead = document.createElement('thead');
        const headerRow = document.createElement('tr');
        (plan.columns || []).forEach((column, columnIndex) => {
            const th = document.createElement('th');
            th.style.width = `${metrics.colWidths[columnIndex]}px`;
            th.textContent = column.label;
            headerRow.appendChild(th);
        });
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        const actions = document.createElement('div');
        actions.className = 'plan-inline-actions';
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'plan-inline-add';
        addBtn.title = '添加行';
        addBtn.textContent = '+';
        addBtn.style.top = '2px';
        addBtn.addEventListener('click', () => this._addInlinePlanRow(plan.id));
        actions.appendChild(addBtn);
        (plan.rows || []).slice(0, metrics.maxRows).forEach((row, rowIndex) => {
            const rowHeight = metrics.rowHeights[rowIndex] || PLAN_ROW_HEIGHT;
            const sourceCount = this._getSourcePlanRowReferences(row).length;
            const outputCount = this._getOutputPlanRowReferences(row).length;
            const sourceCountLabel = sourceCount > 9 ? '9+' : String(sourceCount);
            const outputCountLabel = outputCount > 9 ? '9+' : String(outputCount);
            const tr = document.createElement('tr');
            tr.dataset.rowId = row.id;
            tr.style.height = `${rowHeight}px`;
            if (sourceCount > 0) tr.classList.add('has-source-connections');
            if (outputCount > 0) tr.classList.add('has-output-connections');
            const isPickingReferenceForRow = this._isPlanReferencePickRow(plan.id, row.id);
            if (this._isInlinePlanRowReferenceActive(plan.id, row)) {
                tr.classList.add('is-reference-active');
            }
            tr.addEventListener('mouseenter', () => this._setHoveredPlanRow(plan.id, row.id));
            (plan.columns || []).forEach((column, columnIndex) => {
                const td = document.createElement('td');
                td.style.width = `${metrics.colWidths[columnIndex]}px`;
                td.style.height = `${rowHeight}px`;
                td.dataset.columnKey = column.key;
                if (columnIndex === 0) {
                    td.classList.add('plan-row-source-cell');
                    if (sourceCount > 0) td.dataset.sourceCount = sourceCountLabel;
                }
                if (columnIndex === (plan.columns || []).length - 1) {
                    td.classList.add('plan-row-output-cell');
                    if (outputCount > 0) td.dataset.outputCount = outputCountLabel;
                }
                if (column.key === 'status') {
                    const select = document.createElement('select');
                    select.dataset.rowId = row.id;
                    select.dataset.columnKey = column.key;
                    select.style.minHeight = `${rowHeight}px`;
                    select.style.height = `${rowHeight}px`;
                    select.value = row.cells?.[column.key] || '未开始';
                    DEFAULT_STATUS_OPTIONS.forEach(status => {
                        const option = document.createElement('option');
                        option.value = status;
                        option.textContent = status;
                        select.appendChild(option);
                    });
                    select.addEventListener('change', () => {
                        this._updateInlinePlanCell(plan.id, row.id, column.key, select.value);
                    });
                    td.appendChild(select);
                } else {
                    const textarea = document.createElement('textarea');
                    textarea.dataset.rowId = row.id;
                    textarea.dataset.columnKey = column.key;
                    textarea.value = column.key === 'assets'
                        ? this._formatPlanAssetCell(row)
                        : (row.cells?.[column.key] || '');
                    textarea.rows = 1;
                    textarea.style.minHeight = `${rowHeight}px`;
                    textarea.style.height = `${rowHeight}px`;
                    textarea.spellcheck = false;
                    textarea.addEventListener('input', () => {
                        this._updateInlinePlanCell(plan.id, row.id, column.key, textarea.value);
                    });
                    textarea.addEventListener('keydown', event => {
                        if (event.key === 'Tab') {
                            event.preventDefault();
                            this._focusAdjacentPlanCell(wrapper, textarea, event.shiftKey ? -1 : 1);
                        }
                    });
                    td.appendChild(textarea);
                }
                tr.appendChild(td);
            });
            const deleteBtn = document.createElement('button');
            deleteBtn.type = 'button';
            deleteBtn.className = 'plan-inline-delete';
            deleteBtn.title = '删除行';
            deleteBtn.textContent = '×';
            deleteBtn.style.top = `${(metrics.rowTops[rowIndex] || metrics.headerHeight) + Math.max(0, (rowHeight - 24) / 2)}px`;
            deleteBtn.addEventListener('click', () => this._deleteInlinePlanRow(plan.id, row.id));
            actions.appendChild(deleteBtn);
            const toolbar = document.createElement('div');
            toolbar.className = 'plan-row-toolbar';
            tr.addEventListener('mouseleave', () => toolbar.classList.remove('is-dismissed'));
            const addTool = (className, title, text, handler) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `plan-row-tool ${className}`;
                button.title = title;
                button.textContent = text;
                button.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    toolbar.classList.add('is-dismissed');
                    handler();
                });
                toolbar.appendChild(button);
                return button;
            };
            const connectTool = addTool('plan-row-tool-connect', '点选素材作为参考图', '↙', () => this._startPlanReferencePick(plan.id, row.id));
            if (isPickingReferenceForRow) connectTool.classList.add('is-connecting');
            addTool('plan-row-tool-generate', '按本行内容生成结果图', '↗', () => this._generateOutputForPlanRow(plan.id, row.id));
            addTool('plan-row-tool-add', '添加行', '+', () => this._addInlinePlanRow(plan.id));
            addTool('plan-row-tool-delete', '删除行', 'x', () => this._deleteInlinePlanRow(plan.id, row.id));
            const lastCell = tr.lastElementChild;
            if (lastCell) {
                lastCell.classList.add('plan-inline-last-cell');
                lastCell.appendChild(toolbar);
            }
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        wrapper.appendChild(table);
        wrapper.appendChild(actions);
        this.planInlineLayer.appendChild(wrapper);
        this.planInlineEditors.set(plan.id, wrapper);
        this._positionPlanInlineEditor(plan.id);
    }

    _removePlanInlineEditor(planId) {
        const editor = this.planInlineEditors?.get(planId);
        if (editor) editor.remove();
        this.planInlineEditors?.delete(planId);
        clearTimeout(this._inlinePlanChangeTimers?.get(planId));
        this._inlinePlanChangeTimers?.delete(planId);
    }

    _removeAllPlanInlineEditors() {
        this.planInlineEditors?.forEach(editor => editor.remove());
        this.planInlineEditors?.clear();
        this._inlinePlanChangeTimers?.forEach(timer => clearTimeout(timer));
        this._inlinePlanChangeTimers?.clear();
    }

    _positionPlanInlineEditor(planId) {
        const entry = this.plans.get(planId);
        const editor = this.planInlineEditors.get(planId);
        if (!entry || !editor) return;
        const plan = entry.data;
        const metrics = this._getPlanTableMetrics(plan);
        const stageScale = this.stage.scaleX();
        const stagePos = this.stage.position();
        const x = entry.group.x() * stageScale + stagePos.x;
        const y = entry.group.y() * stageScale + stagePos.y;
        const width = metrics.colWidths.reduce((sum, colWidth) => sum + colWidth, 0);
        editor.style.transform = `translate(${x}px, ${y}px) scale(${stageScale})`;
        editor.style.width = `${width}px`;
        editor.style.height = `${metrics.height}px`;
    }

    syncPlanInlineEditors({ syncGraph = true } = {}) {
        this.planInlineEditors?.forEach((_, planId) => this._positionPlanInlineEditor(planId));
        if (syncGraph) this.graphView?.sync();
    }

    focusPlanInlineEditor(planId) {
        const editor = this.planInlineEditors.get(planId);
        if (!editor) return;
        const focusable = editor.querySelector('textarea, select');
        focusable?.focus();
        if (focusable?.select) focusable.select();
    }

    _focusAdjacentPlanCell(wrapper, current, offset) {
        const fields = Array.from(wrapper.querySelectorAll('textarea, select'));
        const index = fields.indexOf(current);
        const next = fields[index + offset];
        if (next) {
            next.focus();
            if (next.select) next.select();
        }
    }

    _getStagePointerFromClient(clientX, clientY) {
        const rect = this.stage.container().getBoundingClientRect();
        return {
            x: clientX - rect.left,
            y: clientY - rect.top
        };
    }

    _getCanvasPointFromClient(clientX, clientY) {
        const pointer = this._getStagePointerFromClient(clientX, clientY);
        return {
            x: (pointer.x - this.stage.x()) / this.stage.scaleX(),
            y: (pointer.y - this.stage.y()) / this.stage.scaleY()
        };
    }

    _zoomCanvasAtClientPoint(event) {
        event.preventDefault();
        const delta = normalizeWheelDelta(event, this.stage.height());
        if (!delta) return;

        const hasClientPoint = Number.isFinite(Number(event.clientX)) && Number.isFinite(Number(event.clientY));
        const pointer = hasClientPoint
            ? this._getStagePointerFromClient(Number(event.clientX), Number(event.clientY))
            : this.stage.getPointerPosition();
        if (!pointer) return;

        this._wheelZoomDelta += delta;
        this._wheelZoomPointer = { x: pointer.x, y: pointer.y };
        if (this._wheelZoomFrame) return;

        this._wheelZoomFrame = requestAnimationFrame(() => {
            this._wheelZoomFrame = 0;
            const accumulatedDelta = this._wheelZoomDelta;
            const zoomPointer = this._wheelZoomPointer;
            this._wheelZoomDelta = 0;
            this._wheelZoomPointer = null;
            if (!zoomPointer || !accumulatedDelta) return;

            const viewport = zoomViewportAtPoint({
                x: this.stage.x(),
                y: this.stage.y(),
                scale: this.stage.scaleX()
            }, zoomPointer, wheelZoomFactor(accumulatedDelta));
            this.stage.scale({ x: viewport.scale, y: viewport.scale });
            this.stage.position({ x: viewport.x, y: viewport.y });
            this.stage.batchDraw();
            this.emit('change');
        });
    }

    _startCanvasPanFromClientPoint(event, options = {}) {
        if (this._activeCanvasPanStop) {
            this._activeCanvasPanStop();
        }
        event.preventDefault();
        event.stopPropagation();
        const origin = this.stage.position();
        const startX = event.clientX;
        const startY = event.clientY;
        let lastX = startX;
        let lastY = startY;
        let moved = false;
        const dragThreshold = 3;
        let panFrame = 0;
        let pendingPosition = null;
        const passthroughElement = options.passthroughElement || null;
        const pointerCaptureElement = options.pointerCaptureElement || null;
        const pointerId = options.pointerId;
        if (pointerCaptureElement && pointerId != null && pointerCaptureElement.setPointerCapture) {
            try { pointerCaptureElement.setPointerCapture(pointerId); } catch (_) { }
        }
        if (passthroughElement) passthroughElement.classList.add('is-canvas-panning');
        const previousCursor = document.body.style.cursor;
        document.body.style.cursor = 'grabbing';
        const dragStates = [[this.stage, this.stage.draggable()]];
        this.stage.draggable(false);
        this._forEachNode(item => {
            dragStates.push([item.group, item.group.draggable()]);
            item.group.draggable(false);
            item.group.find?.('.planRowHandle').forEach(handle => {
                dragStates.push([handle, handle.draggable()]);
                handle.draggable(false);
            });
            clearTimeout(item.hoverTimer);
            item.hoverTimer = null;
        });
        // Panning needs no hit testing. Keep the rendered media and their load tokens intact.
        const listeningStates = this.stage.getLayers().map(layer => [layer, layer.listening()]);
        listeningStates.forEach(([layer]) => layer.listening(false));
        const flush = () => {
            if (panFrame) cancelAnimationFrame(panFrame);
            panFrame = 0;
            if (!pendingPosition) return;
            this.stage.position(pendingPosition);
            pendingPosition = null;
            this.stage.batchDraw();
        };

        const move = (moveEvent) => {
            if (this._activeCanvasPanStop !== stop) return;
            moveEvent.preventDefault();
            moveEvent.stopPropagation();
            if (!Number.isFinite(moveEvent.clientX) || !Number.isFinite(moveEvent.clientY)) return;
            if (lastX === moveEvent.clientX && lastY === moveEvent.clientY) return;
            // Pointer/mouse coordinates can differ by a fractional CSS pixel under display scaling.
            if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < dragThreshold) return;
            lastX = moveEvent.clientX;
            lastY = moveEvent.clientY;
            moved = true;
            pendingPosition = { x: origin.x + lastX - startX, y: origin.y + lastY - startY };
            if (!panFrame) panFrame = requestAnimationFrame(flush);
        };

        const stop = (stopEvent = null, { commit = true } = {}) => {
            if (this._activeCanvasPanStop !== stop) return;
            if (stopEvent?.type === 'mouseup' || stopEvent?.type === 'pointerup') {
                move(stopEvent);
                this.stage.setPointersPositions(stopEvent);
            }
            stopEvent?.preventDefault?.();
            stopEvent?.stopPropagation?.();
            flush();
            this._activeCanvasPanStop = null;
            this._suppressStageMenu = moved;
            document.body.style.cursor = previousCursor || 'default';
            if (passthroughElement) {
                passthroughElement.classList.remove('is-canvas-panning');
            }
            if (pointerCaptureElement && pointerId != null && pointerCaptureElement.releasePointerCapture) {
                try { pointerCaptureElement.releasePointerCapture(pointerId); } catch (_) { }
            }
            dragStates.forEach(([node, draggable]) => node.draggable(draggable));
            listeningStates.forEach(([layer, listening]) => {
                layer.listening(listening);
                layer.drawHit();
            });
            document.removeEventListener('mousemove', move, true);
            document.removeEventListener('pointermove', move, true);
            document.removeEventListener('mouseup', stop, true);
            document.removeEventListener('pointerup', stop, true);
            document.removeEventListener('pointercancel', stop, true);
            pointerCaptureElement?.removeEventListener?.('lostpointercapture', stop, true);
            window.removeEventListener('blur', stop);
            if (commit) {
                this._syncHoveredMediaItemAtPointer();
                const hovered = this.items.get(this._hoveredMediaItemId);
                if (hovered && !hovered.hoverFull) this._scheduleResourceSaverPromote(hovered);
                this._scheduleCullCheck(0);
                if (moved) this.emit('change');
            }
        };

        this._activeCanvasPanStop = stop;
        document.addEventListener('mousemove', move, true);
        document.addEventListener('pointermove', move, true);
        document.addEventListener('mouseup', stop, true);
        document.addEventListener('pointerup', stop, true);
        document.addEventListener('pointercancel', stop, true);
        pointerCaptureElement?.addEventListener?.('lostpointercapture', stop, true);
        window.addEventListener('blur', stop);
    }

    _shouldStartInlinePlanDrag(event) {
        if (event.button !== 0) return false;
        return !!event.target.closest('th') && !event.target.closest('button, textarea, select, input');
    }

    _startInlinePlanDrag(planId, event) {
        if (this._activeInlinePlanDragStop) {
            this._activeInlinePlanDragStop();
        }
        const entry = this.plans.get(planId);
        if (!entry) return;
        event.preventDefault();
        event.stopPropagation();
        this.selectItem(planId, false);

        const scale = this.stage.scaleX();
        const startClientX = event.clientX;
        const startClientY = event.clientY;
        const startX = entry.group.x();
        const startY = entry.group.y();
        let lastMoveStamp = null;
        document.body.style.cursor = 'grabbing';

        const move = (moveEvent) => {
            moveEvent.preventDefault();
            moveEvent.stopPropagation();
            const stamp = `${moveEvent.timeStamp}:${moveEvent.clientX}:${moveEvent.clientY}`;
            if (stamp === lastMoveStamp) return;
            lastMoveStamp = stamp;
            const nextX = startX + (moveEvent.clientX - startClientX) / scale;
            const nextY = startY + (moveEvent.clientY - startClientY) / scale;
            entry.group.position({ x: nextX, y: nextY });
            this._setEntryNodePosition(entry, nextX, nextY);
            this._scheduleDragConnectionRefresh(entry);
        };

        const stop = () => {
            if (this._activeInlinePlanDragStop !== stop) return;
            this._activeInlinePlanDragStop = null;
            document.body.style.cursor = 'default';
            document.removeEventListener('mousemove', move, true);
            document.removeEventListener('pointermove', move, true);
            document.removeEventListener('mouseup', stop, true);
            document.removeEventListener('pointerup', stop, true);
            document.removeEventListener('pointercancel', stop, true);
            window.removeEventListener('blur', stop);
            this._flushDragConnectionRefresh();
            this._refreshVisiblePlanConnections();
            this.emit('plansChanged');
            this.emit('change');
        };

        this._activeInlinePlanDragStop = stop;
        document.addEventListener('mousemove', move, true);
        document.addEventListener('pointermove', move, true);
        document.addEventListener('mouseup', stop, true);
        document.addEventListener('pointerup', stop, true);
        document.addEventListener('pointercancel', stop, true);
        window.addEventListener('blur', stop);
    }

    _updateInlinePlanCell(planId, rowId, columnKey, value) {
        const plan = this.planService?.getPlan?.(planId);
        const row = plan?.rows?.find(entry => entry.id === rowId);
        if (!plan || !row) return;

        const beforeHeight = this._getPlanTableMetrics(plan).height;
        row.cells[columnKey] = String(value ?? '');
        let shouldRefreshNode = false;
        if (columnKey === 'assets' && row.references?.length) {
            row.references = [];
            shouldRefreshNode = true;
        }
        this.planService.updatePlan(planId, { rows: plan.rows });
        const afterHeight = this._getPlanTableMetrics(plan).height;
        if (shouldRefreshNode || Math.abs(afterHeight - beforeHeight) > 0.5) {
            this.refreshPlanNode(planId, { preserveInlineFocus: true });
        }
        this.emit('plansChanged');
        this.emit('change');
        clearTimeout(this._inlinePlanChangeTimers.get(planId));
        this._inlinePlanChangeTimers.set(planId, setTimeout(() => {
            this._showCanvasStatus('规划表已保存');
        }, 500));
    }

    _addInlinePlanRow(planId) {
        const plan = this.planService?.getPlan?.(planId);
        if (!plan) return;
        const rows = [...(plan.rows || []), this.planService.createRow(plan.rows?.length || 0)];
        this.planService.updatePlan(planId, { rows });
        this.refreshPlanNode(planId);
        this.emit('plansChanged');
        this.emit('change');
        this._showCanvasStatus('已添加行');
    }

    _deleteInlinePlanRow(planId, rowId) {
        const plan = this.planService?.getPlan?.(planId);
        if (!plan) return;
        const rows = (plan.rows || []).filter(row => row.id !== rowId);
        if (rows.length === 0) rows.push(this.planService.createRow(0));
        this.planService.updatePlan(planId, { rows });
        this.refreshPlanNode(planId);
        this.emit('plansChanged');
        this.emit('change');
        this._showCanvasStatus('已删除行');
    }

    _formatPlanAssetCell(row) {
        const referenceNames = this._getSourcePlanRowReferences(row)
            .map(reference => reference.name || this._fileNameFromPath(reference.filePath))
            .filter(Boolean);
        const text = row.cells?.assets || '';
        if (referenceNames.length === 0) return text;
        const referenceText = referenceNames.map(name => `● ${name}`).join('\n');
        return text ? `${referenceText}\n${text}` : referenceText;
    }

    _fileNameFromPath(filePath) {
        return String(filePath || '').split(/[/\\]/).pop() || '';
    }

    _isInternalProcessFile(filePath) {
        const name = this._fileNameFromPath(filePath).toLowerCase();
        return INTERNAL_PROCESS_FILE_PREFIXES.some(prefix => name.startsWith(prefix));
    }

    _isInternalProcessReference(reference) {
        return this._isInternalProcessFile(reference?.filePath || reference?.name || '');
    }

    _getPlanReferenceKind(reference) {
        if (reference?.kind === 'output' || reference?.role === 'output' || reference?.generated === true) return 'output';
        if (reference?.kind === 'source' || reference?.role === 'source') return 'source';
        if (this._isInternalProcessReference(reference)) return 'process';
        const name = this._fileNameFromPath(reference?.filePath || reference?.name || '').toLowerCase();
        if (name.startsWith('flow_imagegen_') || name.startsWith('ai_')) return 'output';
        return 'source';
    }

    _getVisiblePlanRowReferences(row) {
        return (row?.references || []).filter(reference => this._getPlanReferenceKind(reference) !== 'process');
    }

    _getSourcePlanRowReferences(row) {
        return this._getVisiblePlanRowReferences(row)
            .filter(reference => this._getPlanReferenceKind(reference) !== 'output');
    }

    _getOutputPlanRowReferences(row) {
        return this._getVisiblePlanRowReferences(row)
            .filter(reference => this._getPlanReferenceKind(reference) === 'output');
    }

    _referenceMatchesItem(reference, itemId, filePath) {
        if (!reference) return false;
        if (reference.itemId) return Boolean(itemId && reference.itemId === itemId);
        return Boolean(filePath && normalizePathForCompare(reference.filePath) === normalizePathForCompare(filePath));
    }

    _isHoveredReferenceItem(itemId, filePath) {
        const hovered = this._hoveredReferenceItem;
        if (!hovered) return false;
        return (itemId && hovered.itemId === itemId)
            || (filePath && hovered.filePath === filePath);
    }

    _referenceMatchesHoveredItem(reference) {
        const hovered = this._hoveredReferenceItem;
        if (!hovered) return false;
        return this._referenceMatchesItem(reference, hovered.itemId, hovered.filePath);
    }

    _rowReferencesHoveredItem(row) {
        return this._getVisiblePlanRowReferences(row)
            .some(reference => this._referenceMatchesHoveredItem(reference));
    }

    _isInlinePlanRowReferenceActive(planId, row) {
        return this._isPlanRowActive(planId, row?.id)
            || this._isPlanRowConnectionSelected(planId, row?.id)
            || this._rowReferencesHoveredItem(row)
            || this._isPlanReferencePickRow(planId, row?.id);
    }

    _syncPlanInlineActiveRows() {
        this.planInlineEditors?.forEach((wrapper, planId) => {
            const plan = this.planService?.getPlan?.(planId);
            if (!plan || !wrapper?.isConnected) return;
            (plan.rows || []).forEach(row => {
                const tr = wrapper.querySelector(`tr[data-row-id="${CSS.escape(row.id)}"]`);
                tr?.classList.toggle('is-reference-active', this._isInlinePlanRowReferenceActive(planId, row));
            });
        });
    }

    _countPlanReferencesToItem(itemId, filePath) {
        let count = 0;
        this.planService?.listPlans?.().forEach(plan => {
            (plan.rows || []).forEach(row => {
                this._getVisiblePlanRowReferences(row).forEach(reference => {
                    if (this._referenceMatchesItem(reference, itemId, filePath)) count += 1;
                });
            });
        });
        return count;
    }

    _setHoveredReferenceItem(itemId, filePath) {
        const next = itemId || filePath ? { itemId, filePath } : null;
        const current = this._hoveredReferenceItem;
        if (
            (!next && !current)
            || (next && current && next.itemId === current.itemId && next.filePath === current.filePath)
        ) {
            return;
        }
        this._hoveredReferenceItem = next;
        this._refreshConnectionInteractionState();
    }

    _setHoveredConnection(planId, rowId, target = null) {
        const rowKey = planId && rowId ? this._planRowKey(planId, rowId) : null;
        const targetId = target?.data?.id || null;
        if (this._hoveredConnectionTargetId && this._hoveredConnectionTargetId !== targetId) {
            this._setItemReferenceHighlight(this._hoveredConnectionTargetId, false);
        }
        const nextReferenceItem = target?.data
            ? { itemId: target.data.id, filePath: target.data.filePath }
            : null;
        const current = this._hoveredReferenceItem;
        const sameReferenceItem = (!nextReferenceItem && !current)
            || (
                nextReferenceItem
                && current
                && nextReferenceItem.itemId === current.itemId
                && nextReferenceItem.filePath === current.filePath
            );
        const changed = this._hoveredPlanRowKey !== rowKey || !sameReferenceItem;
        this._hoveredPlanRowKey = rowKey;
        this._hoveredReferenceItem = nextReferenceItem;
        if (changed) this._refreshConnectionInteractionState();
        this._hoveredConnectionTargetId = targetId;
        if (targetId) {
            this._setItemReferenceHighlight(targetId, true, { mode: 'connection' });
        }
        return changed;
    }

    _clearHoveredConnection(target = null) {
        const targetId = target?.data?.id || this._hoveredConnectionTargetId;
        const selected = this._selectedPlanConnection;
        const targetBelongsToSelected = Boolean(
            selected
            && target?.data
            && this._samePlanReference(selected.reference, {
                itemId: target.data.id,
                filePath: target.data.filePath,
                name: target.data.name
            }, selected.kind)
        );
        if (targetId && !this._activePlanReferencePick && !targetBelongsToSelected) {
            this._setItemReferenceHighlight(targetId, false);
        }
        if (targetBelongsToSelected && selected) {
            this._hoveredConnectionTargetId = targetId;
            this._hoveredReferenceItem = target?.data
                ? { itemId: target.data.id, filePath: target.data.filePath }
                : this._hoveredReferenceItem;
            this._hoveredPlanRowKey = this._planRowKey(selected.planId, selected.rowId);
            this._refreshConnectionInteractionState();
            return;
        }
        this._hoveredConnectionTargetId = null;
        this._hoveredReferenceItem = null;
        this._setHoveredPlanRow(null, null);
    }

    _shouldShowPlanSourceConnections(planId, rowId, row = null) {
        if (this.referenceDropTargetId) return true;
        if (row && this._rowReferencesHoveredItem(row)) return true;
        return this._isPlanRowActive(planId, rowId)
            || this._isPlanRowConnectionSelected(planId, rowId)
            || (this._hoveredPlanId === planId && this.isAltPressed)
            || this.selectedItems.has(planId);
    }

    _shouldShowPlanOutputConnections(planId, rowId, row = null) {
        if (row && this._rowReferencesHoveredItem(row)) return true;
        return this._isPlanRowActive(planId, rowId)
            || this._isPlanRowConnectionSelected(planId, rowId)
            || (this._hoveredPlanId === planId && this.isAltPressed)
            || this.selectedItems.has(planId);
    }

    _findItemAtStagePoint(point, excludeIds = new Set()) {
        if (!point) return null;
        let matched = null;
        this.items.forEach((entry, id) => {
            if (matched || excludeIds.has(id) || !entry.group?.isVisible()) return;
            const rect = this._getEntryContentRect(entry);
            if (!rect) return;
            if (
                point.x >= rect.x &&
                point.x <= rect.x + rect.width &&
                point.y >= rect.y &&
                point.y <= rect.y + rect.height
            ) {
                matched = entry;
            }
        });
        return matched;
    }

    _findItemForReference(reference) {
        if (!reference) return null;
        if (reference.itemId && this.items.has(reference.itemId)) {
            return this.items.get(reference.itemId);
        }
        for (const item of this.items.values()) {
            if (this._copyableFilePath(item.data) === reference.filePath) return item;
        }
        return null;
    }

    _getEntryContentRect(entry) {
        const node = entry?.group?.findOne('.displayNode') || entry?.group?.findOne('.fallbackBg');
        if (!node) return null;
        return node.getClientRect({
            relativeTo: this.layer,
            skipStroke: true,
            skipShadow: true
        });
    }

    _getItemCenter(entry) {
        const rect = this._getEntryContentRect(entry);
        if (!rect) return null;
        return {
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2
        };
    }

    _getConnectionPointForItem(entry, fromPoint) {
        const rect = this._getEntryContentRect(entry);
        if (!rect || !fromPoint) return this._getItemCenter(entry);
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const dx = fromPoint.x - cx;
        const dy = fromPoint.y - cy;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        if (absDx === 0 && absDy === 0) return { x: cx, y: cy };
        const halfW = rect.width / 2;
        const halfH = rect.height / 2;
        const scale = Math.min(
            absDx > 0 ? halfW / absDx : Infinity,
            absDy > 0 ? halfH / absDy : Infinity
        );
        return {
            x: cx + dx * scale,
            y: cy + dy * scale
        };
    }

    _refreshVisiblePlanConnections() {
        if (this.plans.size === 0) return;
        const selected = new Set(this.selectedItems);
        const focusSnapshots = Array.from(this.plans.keys())
            .map(planId => this._capturePlanInlineFocus(planId))
            .filter(Boolean);
        this.renderPlans();
        this.selectedItems = selected;
        this._updateSelectionVisuals();
        focusSnapshots.forEach(snapshot => {
            requestAnimationFrame(() => this._restorePlanInlineFocus(snapshot));
        });
    }

    _refreshPlanConnectionGraphicsOnly() {
        if (this.plans.size === 0) return;
        const selected = new Set(this.selectedItems);
        const plans = this.planService?.listPlans?.() || [];
        plans.forEach(plan => {
            const entry = this.plans.get(plan.id);
            if (!entry?.group) {
                this._createPlanNode(plan, { mountInlineEditor: false });
                return;
            }
            const node = plan.node || {};
            const metrics = this._getPlanTableMetrics({ ...plan, node });
            const width = metrics.width;
            const height = metrics.height;
            plan.x = node.x || 0;
            plan.y = node.y || 0;
            plan.width = width;
            plan.height = height;
            plan.node = { ...node, width, height };
            entry.data = plan;
            entry.group.position({ x: plan.x, y: plan.y });
            this._drawPlanPreview(entry.group, plan, width, height);
        });
        this.plans.forEach((entry, planId) => {
            if (!plans.some(plan => plan.id === planId)) {
                entry.group?.destroy();
                this.plans.delete(planId);
            }
        });
        this.selectedItems = selected;
        this._applyPlanFilterVisibility();
        this._updateSelectionVisuals();
        this.layer.batchDraw();
    }

    _refreshConnectionInteractionState() {
        if (this._isDraggingPlanReference) {
            this._syncPlanInlineActiveRows();
            return;
        }
        this._refreshPlanConnectionGraphicsOnly();
        this._syncPlanInlineActiveRows();
    }

    _canRefreshConnectionsDuringDrag(movingEntry) {
        return Boolean(movingEntry && this.plans.size > 0);
    }

    _scheduleDragConnectionRefresh(movingEntry) {
        if (!this._canRefreshConnectionsDuringDrag(movingEntry)) return;
        if (this._dragConnectionRefreshTimer) return;
        this._dragConnectionRefreshTimer = requestAnimationFrame(() => {
            this._dragConnectionRefreshTimer = null;
            this._lastDragConnectionRefreshAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
            this._refreshPlanConnectionGraphicsOnly();
        });
    }

    _flushDragConnectionRefresh() {
        if (this._dragConnectionRefreshTimer) {
            cancelAnimationFrame(this._dragConnectionRefreshTimer);
            this._dragConnectionRefreshTimer = null;
        }
    }

    _isPlanReferencePickRow(planId, rowId) {
        const pick = this._activePlanReferencePick;
        return Boolean(pick && pick.planId === planId && pick.rowId === rowId);
    }

    _getPlanRowConnectionAnchor(planId, rowId) {
        const plan = this.planService?.getPlan?.(planId);
        if (!plan) return null;
        const rowIndex = (plan.rows || []).findIndex(row => row.id === rowId);
        if (rowIndex < 0) return null;
        const metrics = this._getPlanTableMetrics(plan);
        const rowTop = metrics.rowTops[rowIndex] ?? (PLAN_HEADER_ROW_HEIGHT + rowIndex * PLAN_ROW_HEIGHT);
        const rowHeight = metrics.rowHeights[rowIndex] || PLAN_ROW_HEIGHT;
        return {
            x: (plan.x || 0) + PLAN_HANDLE_X,
            y: (plan.y || 0) + rowTop + rowHeight / 2
        };
    }

    _startPlanReferencePick(planId, rowId) {
        if (this._isPlanReferencePickRow(planId, rowId)) {
            this._cancelPlanReferencePick('已取消连接参考图');
            return;
        }
        const anchor = this._getPlanRowConnectionAnchor(planId, rowId);
        if (!anchor) return;
        this._clearReferenceDropHighlights();
        this._activePlanReferencePick = { planId, rowId };
        this._hoveredPlanRowKey = this._planRowKey(planId, rowId);
        this._refreshConnectionInteractionState();
        this._updatePlanReferencePickPreview(null);
        document.body.style.cursor = 'crosshair';
        this._showCanvasStatus('连接模式：移动到素材预览，点击素材建立/取消参考，Esc 取消', 3600);
    }

    _updatePlanReferencePickPreview(target = null, event = null) {
        const pick = this._activePlanReferencePick;
        if (!pick) return;
        const anchor = this._getPlanRowConnectionAnchor(pick.planId, pick.rowId);
        if (!anchor) return;

        const pointer = this.stage.getPointerPosition();
        const pointerAtCanvas = event?.clientX != null
            ? this._getCanvasPointFromClient(event.clientX, event.clientY)
            : pointer
            ? {
                x: (pointer.x - this.stage.x()) / this.stage.scaleX(),
                y: (pointer.y - this.stage.y()) / this.stage.scaleY()
            }
            : anchor;
        const end = target
            ? this._getConnectionPointForItem(target, anchor)
            : pointerAtCanvas;
        if (!end) return;

        const points = this._getConnectionCurvePoints(anchor.x, anchor.y, end.x, end.y);
        const preview = this._ensurePlanReferencePreview();
        preview.findOne('.previewHalo')?.points(points);
        preview.findOne('.previewLine')?.points(points);
        const dot = preview.findOne('.previewDot');
        if (dot) {
            dot.position({ x: end.x, y: end.y });
            dot.radius(target ? 6.5 : 4.5);
            dot.stroke(target ? '#5ff1b3' : PLAN_CONNECTION_PREVIEW_COLOR);
        }
        this._updatePlanReferencePreviewLabel(preview, end, target);
        preview.moveToTop();
        this.layer.batchDraw();
    }

    _clearReferenceDropHighlights() {
        Array.from(this._referenceHighlightIds || []).forEach(itemId => this._setItemReferenceHighlight(itemId, false));
        this.referenceDropTargetId = null;
    }

    _clearPlanConnectionFocusState({ clearHighlights = true } = {}) {
        this._hoveredConnectionTargetId = null;
        this._hoveredReferenceItem = null;
        this._hoveredPlanRowKey = null;
        if (clearHighlights) this._clearReferenceDropHighlights();
    }

    _cancelPlanReferencePick(message = '', options = {}) {
        if (!this._activePlanReferencePick) return;
        this._activePlanReferencePick = null;
        this._planReferencePickTargetId = null;
        this._hidePlanConnectionHint();
        this._clearReferenceDropHighlights();
        this._stopPlanReferenceDrag();
        if (options.refresh === false) {
            this._hoveredPlanRowKey = null;
        } else {
            this._setHoveredPlanRow(null, null);
        }
        document.body.style.cursor = 'default';
        if (message) this._showCanvasStatus(message);
    }

    _finishPlanReferencePick(itemEntry) {
        const pick = this._activePlanReferencePick;
        if (!pick || !itemEntry) return;
        this._activePlanReferencePick = null;
        this._planReferencePickTargetId = null;
        this._clearReferenceDropHighlights();
        this._stopPlanReferenceDrag();
        this._togglePlanRowReference(pick.planId, pick.rowId, itemEntry);
        this._setHoveredReferenceItem(itemEntry.data.id, this._copyableFilePath(itemEntry.data));
        document.body.style.cursor = 'default';
    }

    _startPlanReferenceDrag(handle) {
        this._isDraggingPlanReference = true;
        const origin = handle.getAbsolutePosition(this.layer);
        handle.setAttr('dragOriginX', origin.x);
        handle.setAttr('dragOriginY', origin.y);
        this._showCanvasStatus('拖到素材卡片上松开，即可建立或取消参考连接');
        this._updatePlanReferenceDragPreview(handle, null);
    }

    _getPlanReferencePreviewText(target = null) {
        const filePath = this._copyableFilePath(target?.data);
        if (!filePath) return '选择素材 · Esc 取消';
        return `点击连接：${this._truncateMiddle(this._fileNameFromPath(filePath), 24)}`;
    }

    _updatePlanReferencePreviewLabel(preview, end, target = null) {
        const labelGroup = preview?.findOne('.previewLabel');
        const labelBg = preview?.findOne('.previewLabelBg');
        const labelText = preview?.findOne('.previewLabelText');
        if (!labelGroup || !labelBg || !labelText || !end) return;

        const text = this._getPlanReferencePreviewText(target);
        const width = Math.min(
            PLAN_CONNECTION_PREVIEW_LABEL_MAX_WIDTH,
            Math.max(112, this._estimateTextWidth(text) + 28)
        );
        const x = end.x + 12;
        const y = end.y - PLAN_CONNECTION_PREVIEW_LABEL_HEIGHT - 14;

        labelGroup.position({ x, y });
        labelBg.width(width);
        labelText.width(width - 18);
        labelText.text(text);
        labelBg.fill(target ? 'rgba(8, 39, 30, 0.94)' : 'rgba(12, 17, 27, 0.92)');
        labelBg.stroke(target ? '#5ff1b3' : 'rgba(52, 211, 153, 0.42)');
        labelText.fill(target ? '#ddfff2' : '#b8f7d9');
        labelGroup.visible(true);
    }

    _ensurePlanReferencePreview() {
        if (this.connectionPreviewGroup && !this.connectionPreviewGroup.isDestroyed()) {
            return this.connectionPreviewGroup;
        }

        const group = new Konva.Group({
            name: 'connectionPreview',
            listening: false
        });
        group.add(new Konva.Line({
            name: 'previewHalo',
            points: [],
            tension: 0,
            bezier: true,
            stroke: 'rgba(52, 211, 153, 0.2)',
            strokeWidth: 11,
            lineCap: 'round',
            lineJoin: 'round',
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Line({
            name: 'previewLine',
            points: [],
            tension: 0,
            bezier: true,
            stroke: PLAN_CONNECTION_PREVIEW_COLOR,
            strokeWidth: 2.8,
            dash: [10, 8],
            lineCap: 'round',
            lineJoin: 'round',
            perfectDrawEnabled: false
        }));
        group.add(new Konva.Circle({
            name: 'previewDot',
            x: 0,
            y: 0,
            radius: 5,
            fill: '#0c111b',
            stroke: PLAN_CONNECTION_PREVIEW_COLOR,
            strokeWidth: 2,
            perfectDrawEnabled: false
        }));
        const labelGroup = new Konva.Group({
            name: 'previewLabel',
            visible: false,
            listening: false
        });
        labelGroup.add(new Konva.Rect({
            name: 'previewLabelBg',
            width: 112,
            height: PLAN_CONNECTION_PREVIEW_LABEL_HEIGHT,
            fill: 'rgba(12, 17, 27, 0.92)',
            stroke: 'rgba(52, 211, 153, 0.42)',
            strokeWidth: 1,
            cornerRadius: PLAN_CONNECTION_PREVIEW_LABEL_HEIGHT / 2,
            shadowColor: PLAN_CONNECTION_PREVIEW_COLOR,
            shadowBlur: 12,
            shadowOpacity: 0.18,
            perfectDrawEnabled: false
        }));
        labelGroup.add(new Konva.Text({
            name: 'previewLabelText',
            x: 9,
            y: 7,
            width: 94,
            text: '选择素材 · Esc 取消',
            fill: '#b8f7d9',
            fontSize: 10,
            fontStyle: 'bold',
            listening: false
        }));
        group.add(labelGroup);

        this.layer.add(group);
        this.connectionPreviewGroup = group;
        return group;
    }

    _updatePlanReferenceDragPreview(handle, target = null) {
        const originX = handle.getAttr('dragOriginX');
        const originY = handle.getAttr('dragOriginY');
        if (!Number.isFinite(originX) || !Number.isFinite(originY)) return;

        const pointer = handle.getAbsolutePosition(this.layer);
        const end = target
            ? this._getConnectionPointForItem(target, { x: originX, y: originY })
            : pointer;
        if (!end) return;

        const points = this._getConnectionCurvePoints(originX, originY, end.x, end.y);
        const preview = this._ensurePlanReferencePreview();
        preview.findOne('.previewHalo')?.points(points);
        preview.findOne('.previewLine')?.points(points);
        const dot = preview.findOne('.previewDot');
        if (dot) {
            dot.position({ x: end.x, y: end.y });
            dot.radius(target ? 6.5 : 4.5);
            dot.stroke(target ? '#5ff1b3' : PLAN_CONNECTION_PREVIEW_COLOR);
        }
        this._updatePlanReferencePreviewLabel(preview, end, target);
        preview.moveToTop();
        this.layer.batchDraw();
    }

    _stopPlanReferenceDrag() {
        this._isDraggingPlanReference = false;
        this._hidePlanConnectionHint();
        if (this.connectionPreviewGroup) {
            this.connectionPreviewGroup.destroy();
            this.connectionPreviewGroup = null;
        }
        this.layer.batchDraw();
    }

    _highlightReferenceDropTarget(handle) {
        const point = handle.getAbsolutePosition(this.layer);
        const target = this._findItemAtStagePoint(point);
        if (this.referenceDropTargetId && this.referenceDropTargetId !== target?.data?.id) {
            this._setItemReferenceHighlight(this.referenceDropTargetId, false);
        }
        this.referenceDropTargetId = target?.data?.id || null;
        if (this.referenceDropTargetId) {
            this._setItemReferenceHighlight(this.referenceDropTargetId, true);
        }
        return target;
    }

    _setItemReferenceHighlight(itemId, active, options = {}) {
        const item = this.items.get(itemId);
        const node = item?.group?.findOne('.displayNode') || item?.group?.findOne('.fallbackBg');
        if (!node) {
            if (!active) this._referenceHighlightIds?.delete(itemId);
            return;
        }
        let halo = item.group.findOne('.referenceDropHalo');
        let label = item.group.findOne('.referenceDropLabel');
        if (active) {
            this._referenceHighlightIds?.add(itemId);
            const rect = node.getClientRect({ relativeTo: item.group });
            const mode = options.mode || 'drop';
            const isConnection = mode === 'connection';
            const isMedia = mode === 'media';
            const stroke = isConnection ? PLAN_OUTPUT_CONNECTION_COLOR : isMedia ? '#fbbf24' : PLAN_CONNECTION_PREVIEW_COLOR;
            const fill = isConnection ? 'rgba(255, 255, 255, 0.06)' : isMedia ? 'rgba(251, 191, 36, 0.08)' : 'rgba(52, 211, 153, 0.08)';
            const mediaTone = Number(options.referenceIndex) % 2 === 0
                ? {
                    fill: 'rgba(62, 65, 71, 0.96)',
                    stroke: 'rgba(183, 187, 195, 0.5)',
                    text: '#e1e3e6'
                }
                : {
                    fill: 'rgba(190, 193, 199, 0.96)',
                    stroke: 'rgba(235, 236, 239, 0.72)',
                    text: '#25272b'
                };
            const referenceCount = isConnection
                ? this._countPlanReferencesToItem(item.data.id, item.data.filePath)
                : 0;
            const labelText = options.labelText || (isConnection
                ? `连接目标 · ${referenceCount || 1} 条关联`
                : '可连接');
            const labelWidth = Math.max(54, this._estimateTextWidth(labelText) + 18);
            if (isMedia) {
                halo?.destroy();
                halo = null;
            } else {
                if (!halo) {
                    halo = new Konva.Rect({
                        name: 'referenceDropHalo',
                        listening: false,
                        cornerRadius: 12,
                        perfectDrawEnabled: false
                    });
                    item.group.add(halo);
                }
                halo.stroke(stroke);
                halo.strokeWidth(isConnection ? 2.4 : 3);
                halo.dash(isConnection ? [] : [12, 7]);
                halo.fill(fill);
                halo.shadowColor(stroke);
                halo.shadowBlur(isConnection ? 22 : 18);
                halo.shadowOpacity(isConnection ? 0.42 : 0.35);
                halo.position({ x: rect.x - 7, y: rect.y - 7 });
                halo.size({ width: rect.width + 14, height: rect.height + 14 });
                halo.moveToTop();
            }
            if (!label) {
                label = new Konva.Group({
                    name: 'referenceDropLabel',
                    listening: false
                });
                label.add(new Konva.Rect({
                    name: 'referenceDropLabelBg',
                    height: 20,
                    cornerRadius: 10,
                    perfectDrawEnabled: false
                }));
                label.add(new Konva.Text({
                    name: 'referenceDropLabelText',
                    y: 5,
                    height: 10,
                    fontSize: 10,
                    fontStyle: 'bold',
                    align: 'center',
                    listening: false
                }));
                item.group.add(label);
            }
            label.position({
                x: rect.x + rect.width - labelWidth - 2,
                y: rect.y - 18
            });
            label.findOne('.referenceDropLabelBg')?.setAttrs({
                width: labelWidth,
                fill: isMedia ? mediaTone.fill : (isConnection ? 'rgba(8, 35, 48, 0.96)' : 'rgba(8, 45, 34, 0.96)'),
                stroke: isMedia ? mediaTone.stroke : (isConnection ? 'rgba(236, 238, 241, 0.38)' : 'rgba(52, 211, 153, 0.48)'),
                strokeWidth: 1,
                shadowColor: isMedia ? '#000000' : stroke,
                shadowBlur: isMedia ? 6 : 10,
                shadowOpacity: isMedia ? 0.18 : 0.2
            });
            label.findOne('.referenceDropLabelText')?.setAttrs({
                width: labelWidth,
                text: labelText,
                fill: isMedia ? mediaTone.text : (isConnection ? '#d6f6ff' : '#d5ffe9')
            });
            label.moveToTop();
        } else {
            this._referenceHighlightIds?.delete(itemId);
            halo?.destroy();
            label?.destroy();
        }
        this.layer.batchDraw();
    }

    _finishPlanReferenceDrag(handle) {
        const planId = handle.getAttr('planId');
        const rowId = handle.getAttr('rowId');
        const point = handle.getAbsolutePosition(this.layer);
        const target = this._findItemAtStagePoint(point);
        const previousTargetId = this.referenceDropTargetId;
        this.referenceDropTargetId = null;
        if (previousTargetId) this._setItemReferenceHighlight(previousTargetId, false);
        if (target) {
            this._togglePlanRowReference(planId, rowId, target);
        } else {
            this.refreshPlanNode(planId);
        }
    }

    _samePlanReference(reference, targetReference, kind = null) {
        if (!reference || !targetReference) return false;
        if (kind && this._getPlanReferenceKind(reference) !== kind) return false;
        if (reference === targetReference) return true;
        if (reference.itemId && targetReference.itemId && reference.itemId === targetReference.itemId) return true;
        if (reference.filePath && targetReference.filePath && reference.filePath === targetReference.filePath) return true;
        return Boolean(
            reference.name
            && targetReference.name
            && reference.name === targetReference.name
            && this._getPlanReferenceKind(reference) === this._getPlanReferenceKind(targetReference)
        );
    }

    _removePlanRowReference(planId, rowId, reference, kind = null) {
        const plan = this.planService?.getPlan?.(planId);
        const row = plan?.rows?.find(entry => entry.id === rowId);
        if (!plan || !row || !row.references?.length) return false;

        const before = row.references.length;
        row.references = row.references.filter(existing => !this._samePlanReference(existing, reference, kind));
        if (row.references.length === before) return false;
        if (
            this._selectedPlanConnection
            && this._selectedPlanConnection.planId === planId
            && this._selectedPlanConnection.rowId === rowId
            && this._samePlanReference(this._selectedPlanConnection.reference, reference, kind)
        ) {
            this._selectedPlanConnection = null;
            this._clearPlanConnectionFocusState();
        }

        this._syncRowAssetCell(row);
        this.planService.updatePlan(planId, { rows: plan.rows });
        this.refreshPlanNode(planId);
        this.emit('plansChanged');
        this.emit('change');
        this._showCanvasStatus(kind === 'output' ? '已断开这条输出线' : '已断开这条参考线');
        return true;
    }

    _togglePlanRowReference(planId, rowId, itemEntry) {
        const plan = this.planService?.getPlan?.(planId);
        const row = plan?.rows?.find(entry => entry.id === rowId);
        const filePath = this._copyableFilePath(itemEntry?.data);
        if (!plan || !row || !filePath) return;

        const sourceReferences = this._getSourcePlanRowReferences(row);
        const outputReferences = this._getOutputPlanRowReferences(row);
        const existingIndex = sourceReferences.findIndex(reference =>
            reference.itemId === itemEntry.data.id || reference.filePath === filePath
        );
        if (existingIndex >= 0) {
            sourceReferences.splice(existingIndex, 1);
            this._showCanvasStatus('已取消该行参考图片');
        } else {
            sourceReferences.push({
                itemId: itemEntry.data.id,
                filePath,
                name: this._fileNameFromPath(filePath),
                kind: 'source'
            });
            this._showCanvasStatus('已连接参考图片');
        }
        row.references = [...sourceReferences, ...outputReferences];
        this._syncRowAssetCell(row);
        this.planService.updatePlan(planId, { rows: plan.rows });
        this.refreshPlanNode(planId);
        this.emit('plansChanged');
        this.emit('change');
    }

    _clearPlanRowReference(planId, rowId) {
        const plan = this.planService?.getPlan?.(planId);
        const row = plan?.rows?.find(entry => entry.id === rowId);
        if (!row || !row.references?.length) return;
        row.references = this._getOutputPlanRowReferences(row);
        this._syncRowAssetCell(row);
        this.planService.updatePlan(planId, { rows: plan.rows });
        this.refreshPlanNode(planId);
        this.emit('plansChanged');
        this.emit('change');
        this._showCanvasStatus('已取消该行参考图片');
    }

    _syncRowAssetCell(row) {
        if (!row?.cells) return;
        row.cells.assets = this._getSourcePlanRowReferences(row)
            .map(reference => reference.name || this._fileNameFromPath(reference.filePath))
            .filter(Boolean)
            .join('\n');
    }

    _getPlanRowPrompt(plan, row) {
        if (!plan || !row) return '';
        const cells = row.cells || {};
        return [
            cells.title,
            cells.role,
            cells.content,
            cells.output ? `输出类型：${cells.output}` : '',
            cells.notes ? `风格约束：${cells.notes}` : ''
        ].map(value => String(value || '').trim()).filter(Boolean).join('\n');
    }

    async _generateOutputForPlanRow(planId, rowId) {
        if (this._isGeneratingPlanRow) return;
        const plan = this.planService?.getPlan?.(planId);
        const row = plan?.rows?.find(entry => entry.id === rowId);
        if (!plan || !row) return;
        const prompt = this._getPlanRowPrompt(plan, row);
        const wantsVideo = /(\u89c6\u9891|\u77ed\u7247|\u5f71\u7247|video)/i.test(String(row.cells?.output || ''));
        if (!prompt) {
            this._showCanvasStatus('请先填写这一行的标题或内容');
            return;
        }
        if (!window.flowCanvas?.mcp?.[wantsVideo ? 'generateVideo' : 'generateImage']) {
            this._showCanvasStatus('本地生图接口不可用，请重启应用后再试');
            return;
        }
        const imageProvider = this.options.getImageProvider?.();
        const videoProvider = this.options.getVideoProvider?.();
        const provider = wantsVideo ? videoProvider : imageProvider;
        if (wantsVideo && (!videoProvider?.apiKey || !videoProvider?.model || !videoProvider?.endpoint)) {
            this._showCanvasStatus('\u8bf7\u5148\u5728 Agent \u8bbe\u7f6e\u4e2d\u9009\u62e9\u53ef\u7528\u7684\u89c6\u9891 API');
            return;
        }
        if (!wantsVideo && (!imageProvider?.apiKey || !imageProvider?.model || !imageProvider?.endpoint)) {
            this._showCanvasStatus('请先在 Agent 设置中选择可用的生图 API');
            return;
        }

        this._isGeneratingPlanRow = true;
        this._setHoveredPlanRow(planId, rowId);
        // 用 provider 而不是 imageProvider：视频分支下 imageProvider 可能为 null
        // （上面的守卫只校验了对应分支的 provider），而这一行在 try 之外，
        // 一旦抛错 finally 就不会执行，_isGeneratingPlanRow 会永久为 true，
        // 此后该规划行的生图入口会静默失效，直到重启应用。
        this._showCanvasStatus(`正在使用 ${provider?.model || ''} 生成结果图...`);
        try {
            const rowIndex = Math.max(0, (plan.rows || []).findIndex(entry => entry.id === rowId));
            const outputX = plan.x + (plan.width || PLAN_NODE_WIDTH) + 80;
            const metrics = this._getPlanTableMetrics(plan);
            const rowTop = metrics.rowTops[rowIndex] ?? (PLAN_HEADER_ROW_HEIGHT + rowIndex * PLAN_ROW_HEIGHT);
            const rowHeight = metrics.rowHeights[rowIndex] || PLAN_ROW_HEIGHT;
            const outputY = plan.y + rowTop + rowHeight / 2 - IMAGE_DEFAULT_WIDTH / 2;
            if (wantsVideo) {
                this._showCanvasStatus('\u6b63\u5728\u4f7f\u7528 ' + provider.model + ' \u751f\u6210\u89c6\u9891...');
            }
            const result = await window.flowCanvas.mcp[wantsVideo ? 'generateVideo' : 'generateImage']({
                provider: wantsVideo ? 'openai-video' : 'openai',
                providerConfig: provider,
                planId,
                rowId,
                prompt,
                title: row.cells?.title || plan.title || (wantsVideo ? 'Corvas video' : 'Corvas image'),
                x: outputX,
                y: outputY,
                width: wantsVideo ? 1280 : 1024,
                height: wantsVideo ? 720 : 1024,
                resolution: wantsVideo ? '720p' : undefined,
                ratio: wantsVideo ? '16:9' : undefined,
                duration: wantsVideo ? 5 : undefined,
                addToCanvas: true,
                includePlanAssets: false
            });
            if (!result?.success && result?.error) throw generationFailureError(result);
            this._showCanvasStatus(result?.item ? '已生成并连接结果图' : '已生成图片');
        } catch (error) {
            console.error('[Canvas] plan row image generation failed:', error);
            this._showCanvasStatus(error, 0, 'error');
        } finally {
            this._isGeneratingPlanRow = false;
        }
    }

    openPlanEditor(planId) {
        const plan = this.planService?.getPlan?.(planId);
        if (!plan) return;
        this._removePlanEditor();

        const overlay = document.createElement('div');
        overlay.className = 'plan-editor-overlay';
        overlay.innerHTML = `
            <div class="plan-editor" role="dialog" aria-modal="true">
                <div class="plan-editor-header">
                    <input class="plan-editor-title" value="${escapeHtml(plan.title)}" aria-label="规划表标题">
                    <button class="plan-editor-close" type="button" title="关闭">×</button>
                </div>
                <div class="plan-editor-table-wrap">
                    <table class="plan-editor-table">
                        <thead>
                            <tr>${plan.columns.map(column => `<th style="min-width:${Math.max(40, Math.min(2000, Number(column.width) || 120))}px">${escapeHtml(column.label)}</th>`).join('')}<th class="plan-row-actions"></th></tr>
                        </thead>
                        <tbody></tbody>
                    </table>
                </div>
                <div class="plan-editor-footer">
                    <button class="plan-editor-add" type="button">添加行</button>
                    <div class="plan-editor-footer-actions">
                        <button class="plan-editor-cancel" type="button">取消</button>
                        <button class="plan-editor-save" type="button">保存</button>
                    </div>
                </div>
            </div>
        `;

        const tbody = overlay.querySelector('tbody');
        const draftRows = plan.rows.map(row => ({
            id: row.id,
            cells: { ...row.cells },
            references: [...(row.references || [])]
        }));

        const renderRows = () => {
            tbody.innerHTML = '';
            draftRows.forEach((row, rowIndex) => {
                const tr = document.createElement('tr');
                plan.columns.forEach(column => {
                    const td = document.createElement('td');
                    if (column.key === 'status') {
                        const select = document.createElement('select');
                        select.className = 'plan-cell-input';
                        DEFAULT_STATUS_OPTIONS.forEach(status => {
                            const option = document.createElement('option');
                            option.value = status;
                            option.textContent = status;
                            option.selected = (row.cells[column.key] || '未开始') === status;
                            select.appendChild(option);
                        });
                        select.addEventListener('change', () => {
                            row.cells[column.key] = select.value;
                        });
                        td.appendChild(select);
                    } else {
                        const textarea = document.createElement('textarea');
                        textarea.className = 'plan-cell-input';
                        textarea.value = row.cells[column.key] || '';
                        textarea.rows = column.key === 'content' || column.key === 'assets' ? 3 : 2;
                        textarea.addEventListener('input', () => {
                            row.cells[column.key] = textarea.value;
                        });
                        td.appendChild(textarea);
                    }
                    tr.appendChild(td);
                });

                const actionTd = document.createElement('td');
                actionTd.className = 'plan-row-actions';
                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'plan-row-delete';
                deleteBtn.textContent = '删除';
                deleteBtn.addEventListener('click', () => {
                    draftRows.splice(rowIndex, 1);
                    renderRows();
                });
                actionTd.appendChild(deleteBtn);
                tr.appendChild(actionTd);
                tbody.appendChild(tr);
            });
        };

        renderRows();
        document.body.appendChild(overlay);
        overlay.querySelector('.plan-editor-title')?.focus();

        const close = () => this._removePlanEditor();
        overlay.querySelector('.plan-editor-close')?.addEventListener('click', close);
        overlay.querySelector('.plan-editor-cancel')?.addEventListener('click', close);
        overlay.addEventListener('mousedown', event => {
            if (event.target === overlay) close();
        });
        overlay.querySelector('.plan-editor-add')?.addEventListener('click', () => {
            draftRows.push(this.planService.createRow(draftRows.length));
            renderRows();
        });
        overlay.querySelector('.plan-editor-save')?.addEventListener('click', () => {
            const title = overlay.querySelector('.plan-editor-title')?.value || plan.title;
            this.planService.updatePlan(planId, { title, rows: draftRows });
            this.renderPlans();
            this._removePlanEditor();
            this.emit('plansChanged');
            this.emit('change');
            this._showCanvasStatus('规划表已保存');
        });
    }

    _removePlanEditor() {
        document.querySelectorAll('.plan-editor-overlay').forEach(node => node.remove());
    }

    async copyPlanAsMarkdown(planId) {
        const plan = this.planService?.getPlan?.(planId);
        if (!plan) return;
        const markdown = formatPlanMarkdown(plan);
        const res = await window.flowCanvas?.clipboard?.writeText?.(markdown);
        this._showCanvasStatus(res?.success ? '已复制规划表 Markdown' : '复制失败', 2200, res?.success ? 'success' : 'error');
    }

    removePlanById(id) {
        const entry = this.plans.get(id);
        if (!entry) return false;
        this.selectedItems.delete(id);
        entry.group?.destroy();
        this._removePlanInlineEditor(id);
        this.plans.delete(id);
        this.planService?.deletePlan(id);
        this.layer.batchDraw();
        return true;
    }

    getSelectedFilePaths() {
        const selectedEntries = [];
        this.selectedItems.forEach(id => {
            const item = this.items.get(id);
            if (item?.data?.filePath && item.group.isVisible()) {
                selectedEntries.push({
                    filePath: item.data.filePath,
                    x: item.group.x(),
                    y: item.group.y()
                });
            }
        });
        selectedEntries.sort((a, b) => (a.y - b.y) || (a.x - b.x));
        return selectedEntries.map(item => item.filePath);
    }

    _showCanvasStatus(text, timeoutMs = 1800, kind = 'info', local = false) {
        showStatusNotification(kind === 'error' && !local ? formatClientGenerationError(text) : formatClientStatusMessage(text), { kind, duration: timeoutMs });
    }

    _capturePlanInlineFocus(planId) {
        const editor = this.planInlineEditors?.get(planId);
        const active = document.activeElement;
        if (!editor || !active || !editor.contains(active)) return null;
        return {
            planId,
            rowId: active.dataset?.rowId || active.closest('tr')?.dataset?.rowId || '',
            columnKey: active.dataset?.columnKey || active.closest('td')?.dataset?.columnKey || '',
            selectionStart: Number.isFinite(active.selectionStart) ? active.selectionStart : null,
            selectionEnd: Number.isFinite(active.selectionEnd) ? active.selectionEnd : null
        };
    }

    _restorePlanInlineFocus(snapshot) {
        if (!snapshot?.planId) return;
        const editor = this.planInlineEditors?.get(snapshot.planId);
        if (!editor) return;
        const fields = Array.from(editor.querySelectorAll('input, textarea, select'));
        const target = fields.find(field =>
            field.dataset.rowId === snapshot.rowId &&
            field.dataset.columnKey === snapshot.columnKey
        ) || fields[0];
        if (!target) return;
        target.focus();
        if (
            typeof target.setSelectionRange === 'function' &&
            snapshot.selectionStart != null &&
            snapshot.selectionEnd != null
        ) {
            target.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
        }
    }

    refreshPlanNode(planId, options = {}) {
        const focusSnapshot = options.preserveInlineFocus
            ? this._capturePlanInlineFocus(planId)
            : null;
        const entry = this.plans.get(planId);
        const plan = this.planService?.getPlan?.(planId);
        if (!entry || !plan) return;
        entry.group?.destroy();
        this.plans.delete(planId);
        this._createPlanNode(plan);
        this._updateSelectionVisuals();
        this.layer.batchDraw();
        if (focusSnapshot) {
            requestAnimationFrame(() => this._restorePlanInlineFocus(focusSnapshot));
        }
    }

    // ══════════════════════════════════════════════════════════
    // ── 全量内容加载 ─────────────────────────────────────
    // ══════════════════════════════════════════════════════════

    /**
     * 延迟补加载（用于新增卡片或异步创建完成后）
     */
    _scheduleCullCheck(delay = this._CULL_THROTTLE_MS) {
        clearTimeout(this._cullTimer);
        this._cullPending = true;
        this._cullTimer = setTimeout(() => {
            this._cullPending = false;
            this._loadAllContent();
        }, delay);
    }

    setResourceSaverMode(enabled) {
        this.resourceSaverMode = !!enabled;
        this.storeData.resourceSaver = this.resourceSaverMode;
        this._contentLoadQueue = [];
        this._activeContentLoads = 0;

        this.items.forEach(item => {
            // Generated previews own their media lifecycle and are not reloaded by _loadAllContent.
            if (item.data?.kind === 'op') return;
            clearTimeout(item.hoverTimer);
            item.hoverTimer = null;
            item.hoverFull = false;
            item.autoPlayVideo = false;
            item.loadQueued = false;
            if (item.loaded || item.loading) {
                this._prepareQualityReload(item, this.resourceSaverMode);
            }
        });

        this._loadAllContent();
    }

    _scheduleResourceSaverPromote(item) {
        if (this._activeCanvasPanStop || !this.resourceSaverMode || item.isResizing || !item.group.getLayer()) return;
        // Audio and video decode only when playback is requested, not on hover.
        if (['video', 'audio'].includes(this._getItemMediaType(item.data))) return;
        clearTimeout(item.hoverTimer);
        item.hoverTimer = setTimeout(() => {
            item.hoverTimer = null;
            if (this._activeCanvasPanStop || !this.resourceSaverMode || item.isResizing || !item.group.getLayer() || item.hoverFull) return;
            item.hoverFull = true;
            if (item.loaded || item.loading || item.loadQueued) {
                this._prepareQualityReload(item, false);
            }
            this._queueContentLoad(item, false, true);
            this._drainContentLoadQueue();
        }, this._RESOURCE_HOVER_DELAY_MS);
    }

    _demoteResourceSaverItem(item) {
        clearTimeout(item.hoverTimer);
        item.hoverTimer = null;
        if (this._activeCanvasPanStop || !this.resourceSaverMode || item.isResizing || !item.hoverFull || !item.group.getLayer()) return;
        if (item.autoPlayVideo || (item.videoElement && !item.videoElement.paused)) return;

        item.hoverFull = false;
        item.autoPlayVideo = false;
        if (item.loaded || item.loading || item.loadQueued) {
            this._prepareQualityReload(item, true);
        }
        this._queueContentLoad(item, true, true);
        this._drainContentLoadQueue();
    }

    _loadAllContent() {
        const useThumbnail = this.resourceSaverMode;
        this.items.forEach(item => {
            if (item.data?.kind === 'op') return;
            if (!item.loaded && !item.loading) {
                this._queueContentLoad(item, useThumbnail);
            } else if ((item.loaded || item.loading) && item.isThumbnail !== useThumbnail && !item.hoverFull) {
                this._prepareQualityReload(item, useThumbnail);
                this._queueContentLoad(item, useThumbnail);
            }
        });
        this._drainContentLoadQueue();
    }

    _queueContentLoad(item, useThumbnail, priority = false) {
        if (item.loaded || item.loading || item.loadQueued || !item.group.getLayer()) return;
        item.loadQueued = true;
        item.queuedUseThumbnail = useThumbnail;
        if (priority) {
            this._contentLoadQueue.unshift(item);
        } else {
            this._contentLoadQueue.push(item);
        }
    }

    _drainContentLoadQueue() {
        if (this._activeCanvasPanStop) return;
        while (this._activeContentLoads < this._MAX_CONTENT_LOADS && this._contentLoadQueue.length > 0) {
            const item = this._contentLoadQueue.shift();
            if (!item || item.loaded || item.loading || !item.group.getLayer()) {
                if (item) item.loadQueued = false;
                continue;
            }

            const useThumbnail = !!item.queuedUseThumbnail;
            item.loadQueued = false;
            item.queuedUseThumbnail = false;
            item.loadActive = true;
            this._activeContentLoads += 1;
            this._loadContent(item, useThumbnail);
        }
    }

    _completeContentLoad(item) {
        if (!item.loadActive) return;
        item.loadActive = false;
        this._activeContentLoads = Math.max(0, this._activeContentLoads - 1);
        requestAnimationFrame(() => this._drainContentLoadQueue());
    }

    getResourceUsageStats() {
        let loaded = 0;
        let loading = 0;
        let queued = this._contentLoadQueue.length;
        let thumbnails = 0;
        let videos = 0;
        let gifs = 0;

        this.items.forEach(item => {
            if (item.loaded) loaded += 1;
            if (item.loading) loading += 1;
            if (item.loadQueued) queued += 1;
            if (item.isThumbnail) thumbnails += 1;
            if (item.videoElement) videos += 1;
            if (item.gifDomElement) gifs += 1;
        });

        return {
            total: this.items.size,
            loaded,
            loading,
            queued,
            thumbnails,
            videos,
            gifs,
            graphPortNodes: this.graphView?.portShapes?.size || 0,
            graphPortShapes: [...(this.graphView?.portShapes?.values?.() || [])]
                .reduce((total, entries) => total + entries.length, 0),
            graphEdges: this.graphView?.connections?.length || 0,
            resourceSaver: this.resourceSaverMode
        };
    }

    /**
     * 按需加载节点内容（完整图或缩略图）
     */
    _loadContent(item, useThumbnail) {
        if (item.data?.kind === 'op') return;
        for (const task of item.importTasks || []) task.update('正在加载预览');
        const fileType = this._getItemMediaType(item.data);
        if (!item.data.filePath) {
            item.loading = false;
            item.loaded = true;
            item.loadError = false;
            this._completeContentLoad(item);
            this._finishFileImports(item);
            return;
        }
        const isGif = String(item.data.filePath || '').toLowerCase().endsWith('.gif');
        const token = (item.loadToken || 0) + 1;

        item.loadToken = token;
        item.loading = true;
        item.loaded = false;
        item.isThumbnail = useThumbnail;

        if (fileType === 'image' || isGif) {
            if (useThumbnail) {
                this._loadLowRes(item, token);
            } else {
                this._loadThumbnail(item, token);
            }
        } else if (fileType === 'video') {
            if (!useThumbnail) {
                this._loadVideo(item, token);
            } else {
                this._loadVideoCover(item, token);
            }
        } else {
            if (fileType === 'audio') this._ensureAudioPlayer(item);
            this._finishLoad(item, token);
        }
    }

    _captureVideoTransitionFrame(item, displayNode) {
        let transitionNode = displayNode;
        const source = displayNode?.image?.();
        if (source?.tagName === 'VIDEO') {
            const naturalWidth = Number(source.videoWidth) || Math.round(displayNode.width()) || 1;
            const naturalHeight = Number(source.videoHeight) || Math.round(displayNode.height()) || 1;
            const captureWidth = Math.max(1, Math.min(960, naturalWidth));
            const captureHeight = Math.max(1, Math.round(captureWidth * naturalHeight / naturalWidth));
            const canvas = document.createElement('canvas');
            canvas.width = captureWidth;
            canvas.height = captureHeight;
            const context = canvas.getContext('2d');
            try {
                context?.drawImage(source, 0, 0, captureWidth, captureHeight);
            } catch (_) {
                if (context) {
                    context.fillStyle = '#2b2b2b';
                    context.fillRect(0, 0, captureWidth, captureHeight);
                }
            }

            transitionNode = new Konva.Image({
                name: 'displayNode',
                x: displayNode.x(),
                y: displayNode.y(),
                image: canvas,
                width: displayNode.width(),
                height: displayNode.height()
            });
            transitionNode.setAttr('videoFrameSnapshot', true);
            item.group.add(transitionNode);
            transitionNode.zIndex(displayNode.zIndex());
            displayNode.image(null);
            displayNode.destroy();
        }

        if (item.videoAnimation) {
            item.videoAnimation.stop();
            item.videoAnimation = null;
        }
        if (item.videoElement) {
            this._disposeVideoElement(item.videoElement);
            item.videoElement = null;
        }
        item.group.findOne('.videoControls')?.destroy();
        item.group.findOne('.videoCoverControls')?.destroy();
        item.group.off('mouseenter.video mouseleave.video');
        return transitionNode;
    }

    _prepareQualityReload(item, targetUseThumbnail = null) {
        const filePath = String(item?.data?.filePath || '').toLowerCase();
        const fileType = this._getFileType(filePath);
        const isStaticImage = fileType === 'image' && !filePath.endsWith('.gif');
        const isVideo = fileType === 'video';
        if (!isStaticImage && !isVideo) {
            this._unloadContent(item);
            return false;
        }

        if (item.loadQueued) {
            this._contentLoadQueue = this._contentLoadQueue.filter(queuedItem => queuedItem !== item);
            item.loadQueued = false;
        }

        // A quick pointer reversal can make the quality currently being loaded unnecessary.
        // Restore the still-visible previous image instead of exposing the fallback.
        if (item.loading && item.transitionOldNode?.getLayer()) {
            const oldNode = item.transitionOldNode;
            const previousIsThumbnail = item.transitionPreviousIsThumbnail;
            this._completeContentLoad(item);
            item.loadToken = (item.loadToken || 0) + 1;
            if (isVideo) {
                if (item.videoAnimation) {
                    item.videoAnimation.stop();
                    item.videoAnimation = null;
                }
                if (item.videoElement) {
                    this._disposeVideoElement(item.videoElement);
                    item.videoElement = null;
                }
            }
            item.loading = false;
            item.loaded = true;
            item.isThumbnail = previousIsThumbnail;
            item.transitionOldNode = null;
            item.transitionPreviousIsThumbnail = null;
            oldNode.name('displayNode');
            oldNode.listening(true);
            oldNode.opacity(1);
            oldNode.filters([]);
            oldNode.clearCache();

            const requiresLiveVideo = isVideo
                && targetUseThumbnail === false
                && oldNode.getAttr('videoFrameSnapshot');
            if (targetUseThumbnail === previousIsThumbnail && !requiresLiveVideo) {
                item.group.getLayer()?.batchDraw();
                return false;
            }
        }

        // If the previous fade is interrupted, settle its new image before using it as
        // the source for another transition. This avoids retaining a half-transparent blur.
        if (item.qualityTransition) {
            item.qualityTransition.destroy();
            item.qualityTransition = null;
        }
        let currentNode = item.group.findOne('.displayNode');
        if (currentNode) {
            currentNode.opacity(1);
            currentNode.filters([]);
            currentNode.clearCache();
        }
        if (item.transitionOldNode && item.transitionOldNode !== currentNode) {
            item.transitionOldNode.image?.(null);
            item.transitionOldNode.destroy();
            item.transitionOldNode = null;
            item.transitionPreviousIsThumbnail = null;
        }

        const requiresLiveVideo = isVideo
            && targetUseThumbnail === false
            && currentNode?.getAttr('videoFrameSnapshot');
        if (targetUseThumbnail === item.isThumbnail && item.loaded && currentNode && !requiresLiveVideo) {
            item.group.getLayer()?.batchDraw();
            return false;
        }

        if (isVideo && currentNode) {
            currentNode = this._captureVideoTransitionFrame(item, currentNode);
        }

        const canPreserveImage = item.loaded && !item.loading && currentNode;
        const displayNode = canPreserveImage ? currentNode : null;
        if (!displayNode) {
            this._unloadContent(item);
            return false;
        }

        this._completeContentLoad(item);
        item.loadToken = (item.loadToken || 0) + 1;
        item.loading = false;
        item.loaded = false;
        item.loadQueued = false;
        item.transitionPreviousIsThumbnail = item.isThumbnail;
        item.transitionOldNode = displayNode;
        displayNode.name('transitionOldDisplay');
        displayNode.listening(false);
        return true;
    }

    _placeLoadedDisplayNode(item, node, token) {
        this._styleMediaDisplayNode(item, node);
        const oldNode = item.transitionOldNode;
        if (!oldNode || !oldNode.getLayer() || oldNode.getParent() !== node.getParent()) {
            node.moveToBottom();
            item.group.findOne('.externalNodeTitle')?.moveToTop();
            return;
        }

        node.opacity(0);
        node.zIndex(oldNode.zIndex() + 1);
        let blurEnabled = false;
        try {
            node.cache({ pixelRatio: 1 });
            node.filters([Konva.Filters.Blur]);
            node.blurRadius(7);
            blurEnabled = true;
        } catch (error) {
            node.filters([]);
            node.clearCache();
        }

        const finishTransition = () => {
            if (item.qualityTransition !== tween) return;
            item.qualityTransition = null;
            node.opacity(1);
            if (blurEnabled) {
                node.filters([]);
                node.clearCache();
            }
            if (item.transitionOldNode === oldNode) {
                oldNode.image?.(null);
                oldNode.destroy();
                item.transitionOldNode = null;
                item.transitionPreviousIsThumbnail = null;
            }
            item.group.getLayer()?.batchDraw();
        };
        const tween = new Konva.Tween({
            node,
            duration: 0.32,
            opacity: 1,
            ...(blurEnabled ? { blurRadius: 0 } : {}),
            easing: Konva.Easings.EaseOut,
            onFinish: finishTransition
        });
        item.qualityTransition = tween;
        tween.play();
    }

    /**
     * 卸载节点内容 — 释放图片纹理和视频资源
     */
    _unloadContent(item) {
        item.audioPlayer?.dispose();
        item.audioPlayer = null;
        // Operation nodes use vector shapes instead of media textures. Treat them as
        // already unloaded so the shared deletion path never calls Image-only APIs.
        if (item?.data?.kind === 'op') {
            this._disposeGeneratorPreviewMedia(item.group);
            return;
        }

        this._completeContentLoad(item);
        const transformerNode = this.imageTransformer?.nodes?.()[0];
        if (transformerNode?.getParent?.() === item.group) {
            this.imageTransformer.nodes([]);
        }
        if (item.qualityTransition) {
            item.qualityTransition.destroy();
            item.qualityTransition = null;
        }
        if (item.transitionOldNode) {
            item.transitionOldNode.image?.(null);
            item.transitionOldNode.destroy();
            item.transitionOldNode = null;
            item.transitionPreviousIsThumbnail = null;
        }
        item.loadToken = (item.loadToken || 0) + 1;
        item.loading = false;
        item.loaded = false;
        item.loadQueued = false;

        item.group.off('dragmove.gif mouseenter.gif mouseleave.gif');
        item.group.off('mouseenter.video mouseleave.video');

        // 销毁 Konva 显示节点
        const displayNode = item.group.findOne('.displayNode');
        if (displayNode) {
            displayNode.image(null); // 断开 Image 引用
            displayNode.destroy();
        }

        // 销毁视频控制组（进度条等）
        const children = item.group.getChildren();
        children.forEach(child => {
            if (
                child.getClassName() === 'Group'
                && child.name() !== 'fallbackIcon'
                && child.name() !== 'externalNodeTitle'
            ) {
                child.destroy();
            }
        });

        // 释放视频资源
        if (item.videoElement) {
            this._disposeVideoElement(item.videoElement);
            item.videoElement = null;
        }
        if (item.videoAnimation) {
            item.videoAnimation.stop();
            item.videoAnimation = null;
        }

        // 移除 GIF DOM 叠加层
        if (item.gifDomElement) {
            item.gifDomElement.remove();
            item.gifDomElement = null;
        }

        // 恢复占位框（保留尺寸信息）
        if (!item.group.findOne('.fallbackBg')) {
            const fileType = this._getItemMediaType(item.data);
            const { width: w, height: h } = this._mediaPlaceholderSize(fileType, item.data);
            item.group.add(this._createFallbackGroup(fileType, w, h, item.data.filePath));
        }
        this._syncExternalNodeTitle(item.group, item.data, this._getItemMediaType(item.data));

        item.isThumbnail = false;
        item.group.getLayer()?.batchDraw();
    }

    _isLoadCurrent(item, token) {
        return item.loadToken === token && item.loading && item.group.getLayer();
    }

    _finishLoad(item, token) {
        if (!this._isLoadCurrent(item, token)) {
            this._completeContentLoad(item);
            return false;
        }
        item.loading = false;
        item.loaded = true;
        item.loadError = false;
        item.loadErrorMessage = '';
        this._completeContentLoad(item);
        this._finishFileImports(item);
        return true;
    }

    _failLoad(item, token, message = '加载失败') {
        if (!this._isLoadCurrent(item, token)) {
            this._completeContentLoad(item);
            return false;
        }
        item.loading = false;
        const oldNode = item.transitionOldNode;
        if (oldNode?.getLayer()) {
            oldNode.name('displayNode');
            oldNode.listening(true);
            item.transitionOldNode = null;
            item.loaded = true;
            item.isThumbnail = item.transitionPreviousIsThumbnail;
            item.transitionPreviousIsThumbnail = null;
            item.loadError = false;
            item.loadErrorMessage = '';
            this._completeContentLoad(item);
            this._finishFileImports(item);
            item.group.getLayer()?.batchDraw();
            return false;
        }
        item.loaded = false;
        item.loadError = true;
        this._markFallbackLoadError(item, message);
        this._completeContentLoad(item);
        this._finishFileImports(item, message);
        item.group.getLayer()?.batchDraw();
        return true;
    }

    async _inspectMediaFileExists(filePath) {
        try {
            const inspection = await window.flowCanvas?.file?.inspect?.(filePath);
            if (inspection?.exists === true && inspection?.isFile !== false) return true;
            if (inspection?.exists === false || inspection?.isFile === false) return false;
        } catch (_) {
            // Keep the generic load error when the native inspection bridge is unavailable.
        }
        return null;
    }

    async _failImageLoad(item, token, fallbackMessage = '图片加载失败') {
        const fileExists = await this._inspectMediaFileExists(item?.data?.filePath || '');
        if (!this._isLoadCurrent(item, token)) {
            this._completeContentLoad(item);
            return false;
        }
        return this._failLoad(
            item,
            token,
            fileExists === false ? '文件失联' : fallbackMessage
        );
    }

    async _handleVideoLoadError(item, token, video, label = '视频') {
        if (video?.__flowCanvasHandlingError) return;
        if (video) video.__flowCanvasHandlingError = true;
        const mediaErrorCode = video?.error?.code || 0;
        const filePath = item?.data?.filePath || '';
        this._disposeVideoElement(video);
        if (item.videoElement === video) item.videoElement = null;

        let fileExists = null;
        try {
            fileExists = await this._inspectMediaFileExists(filePath);
        } catch (_) {
            fileExists = null;
        }
        if (!this._isLoadCurrent(item, token)) {
            this._completeContentLoad(item);
            return;
        }

        const badge = fileExists === false ? '文件失联' : fileExists === true ? '无法解码' : '加载失败';
        this._failLoad(item, token, badge);
        console.error(`[Canvas] ${label}加载失败:`, filePath, {
            mediaErrorCode,
            fileExists
        });
    }

    _disposeVideoElement(video) {
        try {
            video.pause();
            video.removeAttribute('src');
            video.load();
            video.remove();
        } catch (err) {
            console.warn('[Canvas] 释放视频资源失败:', err);
        }
    }

    _resolveMediaDisplaySize(data, naturalWidth, naturalHeight, defaultWidth = IMAGE_DEFAULT_WIDTH) {
        const aspect = naturalWidth > 0 && naturalHeight > 0 ? naturalWidth / naturalHeight : 1;
        const savedW = Number(data.width) || 0;
        const savedH = Number(data.height) || 0;
        const targetW = savedW || defaultWidth;
        const targetH = savedH > 0 ? savedH : (targetW / aspect);
        return data.generation?.nodeType === 'image'
            ? resolveGenerationDisplaySize({ referenceSize: { width: targetW, height: targetH }, resultSize: { width: naturalWidth, height: naturalHeight } })
            : { width: targetW, height: targetH };
    }

    _storeResolvedMediaSize(item, width, height) {
        if (!item?.data || !Number.isFinite(width) || !Number.isFinite(height)) return;
        const changed = Math.abs((Number(item.data.width) || 0) - width) > 0.01
            || Math.abs((Number(item.data.height) || 0) - height) > 0.01;
        item.data.width = width;
        item.data.height = height;
        if (changed) this._scheduleSelectionToolbarSync();
        if (changed) {
            this.emit('mediaDimensionsResolved', { id: item.data.id, width, height });
        }
    }

    _createVideoControlGlyph(name, states) {
        const glyph = new Konva.Group({
            name: `videoControlGlyph ${name}`,
            x: VIDEO_CONTROL_BUTTON_WIDTH / 2,
            y: VIDEO_CONTROL_HEIGHT / 2,
            offsetX: 12,
            offsetY: 12,
            listening: false
        });
        states.forEach(({ icon, name: stateName, visible }) => glyph.add(new Konva.Path({
            name: stateName,
            data: ICONAMOON_GLYPHS[icon],
            stroke: '#c9cdd3',
            strokeWidth: 2,
            lineCap: 'round',
            lineJoin: 'round',
            shadowColor: '#000000',
            shadowBlur: 2,
            shadowOpacity: 0.65,
            shadowOffsetY: 1,
            listening: false,
            visible
        })));
        return glyph;
    }

    _createVideoPlayPauseGlyph(playing = false) {
        return this._createVideoControlGlyph('videoPlayPauseGlyph', [
            { icon: 'play', name: 'videoPlayGlyph', visible: !playing },
            { icon: 'pause', name: 'videoPauseGlyph', visible: playing }
        ]);
    }

    _setVideoPlayPauseGlyph(glyph, playing) {
        glyph?.find('.videoPlayGlyph').forEach(node => node.visible(!playing));
        glyph?.find('.videoPauseGlyph').forEach(node => node.visible(playing));
    }

    _createVideoVolumeGlyph(muted = true) {
        return this._createVideoControlGlyph('videoVolumeGlyph', [
            { icon: 'volume', name: 'videoVolumeWave', visible: !muted },
            { icon: 'muted', name: 'videoVolumeSlash', visible: muted }
        ]);
    }

    _setVideoVolumeGlyph(glyph, muted) {
        glyph?.find('.videoVolumeWave').forEach(node => node.visible(!muted));
        glyph?.find('.videoVolumeSlash').forEach(node => node.visible(muted));
    }

    _layoutVideoControlGroup(controls, width, height, stageScale) {
        if (!controls) return;
        // Keep optional calls out of default arguments: the release transpiler mis-scopes their temporaries.
        if (stageScale === undefined) stageScale = this.stage?.scaleX?.();
        const layout = getVideoControlLayout(stageScale, width, height, this.uiScaleLimit);
        controls.visible(layout.visible);
        const progressBg = controls.findOne('.videoProgressBg');
        const progressFg = controls.findOne('.videoProgressFg');
        const previousProgressWidth = Number(progressBg?.width?.()) || 0;
        const progressRatio = previousProgressWidth > 0
            ? Math.max(0, Math.min(1, (Number(progressFg?.width?.()) || 0) / previousProgressWidth))
            : 0;

        controls.y(layout.groupY);
        controls.findOne('.videoControlBg')?.setAttrs({
            x: 0,
            y: layout.backgroundY,
            width,
            height: layout.backgroundHeight
        });
        controls.find('.videoControlGlyph').forEach(glyph => {
            glyph.scale({ x: layout.glyphScale, y: layout.glyphScale });
            glyph.position({
                x: glyph.hasName('videoVolumeGlyph') ? layout.volumeCenterX : layout.playCenterX,
                y: layout.glyphCenterY
            });
        });
        controls.find('.videoControlHotspot').forEach(hotspot => {
            hotspot.scale({ x: 1, y: 1 });
            hotspot.setAttrs({
                x: hotspot.hasName('videoVolumeHotspot') ? layout.buttonWidth : 0,
                y: 0,
                width: layout.buttonWidth,
                height: layout.controlHeight
            });
        });
        progressBg?.setAttrs({
            x: layout.progressX,
            y: layout.progressY,
            width: layout.progressWidth,
            height: layout.progressHeight,
            cornerRadius: layout.progressCornerRadius
        });
        progressFg?.setAttrs({
            x: layout.progressX,
            y: layout.progressY,
            width: layout.progressWidth * progressRatio,
            height: layout.progressHeight,
            cornerRadius: layout.progressCornerRadius
        });
        controls.findOne('.videoProgressHotspot')?.setAttrs({
            x: layout.progressX,
            y: 0,
            width: layout.progressWidth,
            height: layout.controlHeight
        });
    }

    _syncVideoControlLayout() {
        this.items.forEach(item => {
            const displayNode = item.group?.findOne('.displayNode') || item.group?.findOne('.fallbackBg');
            const width = Number(displayNode?.width?.()) || Number(item.data?.width) || 0;
            const height = Number(displayNode?.height?.()) || Number(item.data?.height) || 0;
            this._layoutVideoControlGroup(item.group?.findOne('.videoControls'), width, height);
            this._layoutVideoControlGroup(item.group?.findOne('.videoCoverControls'), width, height);
            item.audioPlayer?.layout(width, height);
        });
    }

    _syncViewportFixedControls() {
        this._syncVideoControlLayout();
        this._syncAllGenerationReferenceBadges();
        this.graphView?.syncViewportControlScale(this.stage?.scaleX?.());
        this.layer.batchDraw();
    }

    _setVideoControlsVisible(item, visible) {
        if (!item?.group?.getLayer()) return;
        const controls = [
            item.group.findOne('.videoControls'),
            item.group.findOne('.videoCoverControls')
        ].filter(Boolean);
        controls.forEach(control => {
            control.listening(visible);
            control.to({
                opacity: visible ? 1 : 0,
                duration: visible ? 0.1 : 0.18,
                easing: Konva.Easings.EaseOut
            });
        });
    }

    _createVideoCoverControls(item, width, height) {
        item.videoMuted = item.videoMuted !== false;
        const controls = new Konva.Group({
            name: 'videoCoverControls',
            x: 0,
            y: height - VIDEO_CONTROL_HEIGHT,
            opacity: 1,
            listening: true
        });
        const playIcon = this._createVideoPlayPauseGlyph(false);
        const volumeIcon = this._createVideoVolumeGlyph(item.videoMuted);
        volumeIcon.x(VIDEO_CONTROL_BUTTON_WIDTH * 1.5);
        const hotspot = new Konva.Rect({
            name: 'videoControlHotspot videoPlayPauseHotspot',
            width: VIDEO_CONTROL_BUTTON_WIDTH,
            height: VIDEO_CONTROL_HEIGHT,
            fill: 'transparent'
        });
        const volumeHotspot = new Konva.Rect({
            name: 'videoControlHotspot videoVolumeHotspot',
            x: VIDEO_CONTROL_BUTTON_WIDTH,
            width: VIDEO_CONTROL_BUTTON_WIDTH,
            height: VIDEO_CONTROL_HEIGHT,
            fill: 'transparent'
        });
        hotspot.on('mousedown', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            if (this._pickMediaReferenceFromControl(item, event)) return;
            event.cancelBubble = true;
            event.evt.stopPropagation();
            this._promoteVideoForPlayback(item);
        });
        volumeHotspot.on('mousedown', event => {
            if (event.evt?.button != null && event.evt.button !== 0) return;
            if (this._pickMediaReferenceFromControl(item, event)) return;
            event.cancelBubble = true;
            event.evt.stopPropagation();
            item.videoMuted = !item.videoMuted;
            this._setVideoVolumeGlyph(volumeIcon, item.videoMuted);
            controls.getLayer()?.batchDraw();
        });
        controls.add(playIcon, volumeIcon, hotspot, volumeHotspot);
        this._layoutVideoControlGroup(controls, width, height);
        return controls;
    }

    _promoteVideoForPlayback(item) {
        if (!item?.group?.getLayer()) return;
        clearTimeout(item.hoverTimer);
        item.hoverTimer = null;
        item.hoverFull = true;
        item.autoPlayVideo = true;
        if (item.loaded || item.loading || item.loadQueued) {
            this._prepareQualityReload(item, false);
        }
        this._queueContentLoad(item, false, true);
        this._drainContentLoadQueue();
    }

    _loadVideoCover(item, token) {
        const group = item.group;
        const data = item.data;
        const video = document.createElement('video');
        video.src = 'local-res://' + encodeURIComponent(data.filePath);
        video.muted = true;
        video.playsInline = true;
        video.preload = 'metadata';
        video.style.display = 'none';
        item.videoElement = video;
        document.body.appendChild(video);

        let captured = false;
        const captureFrame = () => {
            if (captured || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
            captured = true;
            if (!this._isLoadCurrent(item, token)) {
                this._disposeVideoElement(video);
                if (item.videoElement === video) item.videoElement = null;
                this._completeContentLoad(item);
                return;
            }

            const { width: displayWidth, height: displayHeight } = this._resolveMediaDisplaySize(
                data,
                video.videoWidth,
                video.videoHeight
            );
            const coverWidth = Math.max(1, Math.min(320, video.videoWidth));
            const coverHeight = Math.max(1, Math.round(coverWidth * video.videoHeight / video.videoWidth));
            const canvas = document.createElement('canvas');
            canvas.width = coverWidth;
            canvas.height = coverHeight;
            canvas.getContext('2d')?.drawImage(video, 0, 0, coverWidth, coverHeight);

            this._storeResolvedMediaSize(item, displayWidth, displayHeight);
            group.findOne('.fallbackIcon')?.destroy();
            const cover = new Konva.Image({
                name: 'displayNode videoCover',
                image: canvas,
                width: displayWidth,
                height: displayHeight
            });
            group.add(cover);
            this._placeLoadedDisplayNode(item, cover, token);
            group.add(this._createVideoCoverControls(item, displayWidth, displayHeight));

            this._disposeVideoElement(video);
            if (item.videoElement === video) item.videoElement = null;
            this._finishLoad(item, token);
            if (this.selectedItems.has(data.id)) this._updateSelectionVisuals();
            group.getLayer()?.batchDraw();
        };

        video.addEventListener('loadedmetadata', () => {
            if (!this._isLoadCurrent(item, token)) return;
            video.preload = 'auto';
            const seekTime = Number.isFinite(video.duration) && video.duration > 0
                ? Math.min(0.08, video.duration / 2)
                : 0;
            try {
                video.currentTime = seekTime;
            } catch (_) {
                // loadeddata below still captures the first available frame.
            }
        });
        video.addEventListener('loadeddata', captureFrame);
        video.addEventListener('seeked', captureFrame);
        video.addEventListener('error', () => {
            this._handleVideoLoadError(item, token, video, '视频封面');
        });
    }

    /**
     * 加载低分辨率缩略图（LOD 模式）— 通过 IPC 获取 thumbnail dataURL
     */
    _loadLowRes(item, token) {
        return this._loadThumbnail(item, token, { useThumbnail: true });
    }

    async _loadThumbnail(item, token, { retryCount = 0, forcePreview = false, useThumbnail = false } = {}) {
        const MAX_RETRIES = 5;
        const RETRY_DELAY = 1500; // ms
        const group = item.group;
        const data = item.data;
        const filePath = data.filePath;
        const failOrRetry = (message, retryable = true) => {
            if (!this._isLoadCurrent(item, token)) return;
            if (!retryable || retryCount >= MAX_RETRIES) {
                this._failLoad(item, token, message);
                return;
            }
            console.warn(`[Canvas] 图片读取暂未成功，${RETRY_DELAY}ms 后重试 (${retryCount + 1}/${MAX_RETRIES}):`, filePath, message);
            setTimeout(() => {
                if (this._isLoadCurrent(item, token)) {
                    // Recheck the original file: it may have finished writing since the failed preview.
                    void this._loadThumbnail(item, token, { retryCount: retryCount + 1, useThumbnail });
                }
            }, RETRY_DELAY);
        };

        try {
            const imgUrl = 'local-res://' + encodeURIComponent(filePath);
            const maxDim = useThumbnail ? 200 : 4096;
            const preview = window.flowCanvas?.thumb?.preview
                ? await window.flowCanvas.thumb.preview(filePath, maxDim, !useThumbnail && !forcePreview)
                : useThumbnail && window.flowCanvas?.thumb?.get
                    ? { success: true, dataUrl: await window.flowCanvas.thumb.get(filePath, maxDim) }
                    : null;
            if (!this._isLoadCurrent(item, token)) return;
            if (preview && !preview.success && (forcePreview || preview.error?.code !== 'IMAGE_DECODE_FAILED')) {
                failOrRetry(preview.error?.message || '图片加载失败',
                    !['FILE_MISSING', 'NOT_IMAGE_HTML', 'IMAGE_TOO_LARGE'].includes(preview.error?.code));
                return;
            }

            const imgObj = new window.Image();
            const releaseImage = () => {
                imgObj.onload = null;
                imgObj.onerror = null;
                imgObj.removeAttribute('src');
            };
            imgObj.onload = () => {
                if (!this._isLoadCurrent(item, token)) {
                    releaseImage();
                    return;
                }

                const { width: targetW, height: targetH } = this._resolveMediaDisplaySize(data, preview?.width || imgObj.width, preview?.height || imgObj.height);
                let displayImage = imgObj;
                if (useThumbnail && Math.max(imgObj.naturalWidth, imgObj.naturalHeight) > maxDim) {
                    try {
                        // Chromium can decode formats Sharp cannot (such as BMP); retain only a small bitmap.
                        const bitmap = document.createElement('canvas');
                        const scale = Math.min(1, maxDim / Math.max(imgObj.naturalWidth, imgObj.naturalHeight));
                        bitmap.width = Math.max(1, Math.round(imgObj.naturalWidth * scale));
                        bitmap.height = Math.max(1, Math.round(imgObj.naturalHeight * scale));
                        const context = bitmap.getContext('2d');
                        if (!context) throw new Error('无法创建图片预览');
                        context.drawImage(imgObj, 0, 0, bitmap.width, bitmap.height);
                        displayImage = bitmap;
                        releaseImage();
                    } catch (error) {
                        releaseImage();
                        failOrRetry(error?.message || '图片预览失败');
                        return;
                    }
                }

                this._storeResolvedMediaSize(item, targetW, targetH);

                const imageNode = new Konva.Image({
                    name: 'displayNode',
                    x: 0, y: 0,
                    image: displayImage,
                    width: targetW,
                    height: targetH
                });

                const fallback = group.findOne('.fallbackIcon');
                if (fallback) fallback.destroy();

                group.add(imageNode);
                this._placeLoadedDisplayNode(item, imageNode, token);

                if (this.selectedItems.has(group.attrs.id)) {
                    this._updateSelectionVisuals();
                }

                // 如果是 GIF，DOM 叠加层默认隐藏，hover 时才显示动画
                if (!useThumbnail && filePath.toLowerCase().endsWith('.gif') && (!preview || preview.useOriginal)) {
                    const gifImg = document.createElement('img');
                    gifImg.src = imgUrl;
                    gifImg.style.position = 'absolute';
                    gifImg.style.top = '0';
                    gifImg.style.left = '0';
                    gifImg.style.width = `${targetW}px`;
                    gifImg.style.height = `${targetH}px`;
                    gifImg.style.pointerEvents = 'none';
                    gifImg.style.transformOrigin = 'top left';
                    gifImg.style.display = 'none'; // 默认隐藏，鼠标移入才显示

                    this.gifOverlay.appendChild(gifImg);
                    item.gifDomElement = gifImg;
                    group.on('dragmove.gif', () => this.syncGifs());

                    // 鼠标移入 -> 显示 GIF 动画层, 移出 -> 隐藏(只显示 Konva 静态首帧)
                    group.on('mouseenter.gif', () => {
                        if (!item.loaded) return;
                        this.syncGifs();
                        gifImg.style.display = 'block';
                    });
                    group.on('mouseleave.gif', () => {
                        gifImg.style.display = 'none';
                    });

                    this.syncGifs();
                }

                this._finishLoad(item, token);
                group.getLayer()?.batchDraw();
            };
            imgObj.onerror = async () => {
                releaseImage();
                if (!this._isLoadCurrent(item, token)) return;
                const fileExists = await this._inspectMediaFileExists(filePath);
                if (!this._isLoadCurrent(item, token)) return;
                if (fileExists === false) {
                    failOrRetry('文件失联', false);
                    return;
                }
                if (!useThumbnail && !forcePreview && window.flowCanvas?.thumb?.preview) {
                    void this._loadThumbnail(item, token, { retryCount, forcePreview: true, useThumbnail });
                    return;
                }
                failOrRetry(preview?.error?.message || '图片加载失败');
            };
            imgObj.src = preview?.dataUrl || imgUrl;
        } catch (err) {
            const fileExists = await this._inspectMediaFileExists(filePath);
            failOrRetry(fileExists === false ? '文件失联' : '图片加载失败', fileExists !== false);
            console.error('[Canvas] 图片异常:', filePath, err);
        }
    }

    // ── 视频内嵌播放 ──────────────────────────────────────
    _loadVideo(item, token) {
        const group = item.group;
        const data = item.data;
        // 注意：VIDEO_W 在下方 loadeddata 回调里被引用（闭包），
        // 静态分析可能看不到，不要误删。
        const VIDEO_W = IMAGE_DEFAULT_WIDTH;

        // 创建一个隐藏的 HTML video 元素
        const video = document.createElement('video');
        video.src = 'local-res://' + encodeURIComponent(data.filePath);
        item.videoMuted = item.videoMuted !== false;
        video.muted = item.videoMuted;
        video.loop = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.style.display = 'none';
        item.videoElement = video;
        document.body.appendChild(video);

        video.addEventListener('loadeddata', () => {
            if (!this._isLoadCurrent(item, token)) {
                this._disposeVideoElement(video);
                if (item.videoElement === video) item.videoElement = null;
                this._completeContentLoad(item);
                return;
            }

            const aspect = video.videoWidth / video.videoHeight;
            const savedW = Number(data.width) || 0;
            const savedH = Number(data.height) || 0;
            const hasSavedSize = savedW > 0 && savedH > 0;
            const looksLikePlaceholder = hasSavedSize
                && Math.abs(savedW - savedH) < 1
                && Math.abs(savedW - DOC_DEFAULT_SIZE) < 1;
            const w = looksLikePlaceholder ? VIDEO_W : (savedW || VIDEO_W);
            const h = w / aspect;

            data.width = w;
            data.height = h;

            // 用 Konva.Image 从 video 元素创建可交互的画布节点
            const videoImage = new Konva.Image({
                name: 'displayNode',
                x: 0, y: 0,
                image: video,
                width: w, height: h
            });

            const fallback = group.findOne('.fallbackIcon');
            if (fallback) fallback.destroy();

            group.add(videoImage);
            this._placeLoadedDisplayNode(item, videoImage, token);

            // -- 进度条和控制按钮 --
            const controlsGroup = new Konva.Group({
                name: 'videoControls',
                x: 0,
                y: h - VIDEO_CONTROL_HEIGHT,
                opacity: 1,
                listening: true
            });

            const ctrlBg = new Konva.Rect({
                name: 'videoControlBg',
                width: w,
                height: VIDEO_CONTROL_HEIGHT,
                fill: 'rgba(0,0,0,0.52)',
                visible: false
            });

            const playPauseIcon = this._createVideoPlayPauseGlyph(false);
            const volumeIcon = this._createVideoVolumeGlyph(video.muted);
            volumeIcon.x(VIDEO_CONTROL_BUTTON_WIDTH * 1.5);

            // 增大按钮的热区
            const playPauseHotspot = new Konva.Rect({
                name: 'videoControlHotspot videoPlayPauseHotspot',
                width: VIDEO_CONTROL_BUTTON_WIDTH, height: VIDEO_CONTROL_HEIGHT, x: 0, y: 0,
                fill: 'transparent'
            });
            const volumeHotspot = new Konva.Rect({
                name: 'videoControlHotspot videoVolumeHotspot',
                width: VIDEO_CONTROL_BUTTON_WIDTH,
                height: VIDEO_CONTROL_HEIGHT,
                x: VIDEO_CONTROL_BUTTON_WIDTH,
                y: 0,
                fill: 'transparent'
            });

            // 进度条背景
            const progressBg = new Konva.Rect({
                name: 'videoProgressBg',
                x: VIDEO_CONTROL_PROGRESS_X,
                y: 12,
                width: Math.max(0, w - VIDEO_CONTROL_PROGRESS_X - VIDEO_CONTROL_PROGRESS_RIGHT_PADDING),
                height: 4,
                fill: '#555',
                cornerRadius: 2,
                visible: false
            });

            // 进度条前景
            const progressFg = new Konva.Rect({
                name: 'videoProgressFg',
                x: VIDEO_CONTROL_PROGRESS_X, y: 12, width: 0, height: 4, fill: '#b9bcc2', cornerRadius: 2, visible: false
            });

            // 进度条热区，方便点击
            const progressHotspot = new Konva.Rect({
                name: 'videoProgressHotspot',
                x: VIDEO_CONTROL_PROGRESS_X,
                y: 0,
                width: Math.max(0, w - VIDEO_CONTROL_PROGRESS_X - VIDEO_CONTROL_PROGRESS_RIGHT_PADDING),
                height: VIDEO_CONTROL_HEIGHT,
                fill: 'transparent', visible: false
            });

            controlsGroup.add(
                ctrlBg,
                progressBg,
                progressFg,
                playPauseIcon,
                volumeIcon,
                playPauseHotspot,
                volumeHotspot,
                progressHotspot
            );
            group.add(controlsGroup);
            this._layoutVideoControlGroup(controlsGroup, w, h);

            // 控制逻辑 —— 用 mousedown 替代 click，避免 Konva 动画层干扰点击检测
            const revealTimeline = () => {
                ctrlBg.visible(true);
                progressBg.visible(true);
                progressFg.visible(true);
                progressHotspot.visible(true);
            };
            const playVideo = () => {
                revealTimeline();
                return video.play().then(() => {
                    anim.start();
                    this._setVideoPlayPauseGlyph(playPauseIcon, true);
                    group.getLayer()?.batchDraw();
                }).catch(() => { });
            };
            playPauseHotspot.on('mousedown', (e) => {
                if (e.evt?.button != null && e.evt.button !== 0) return;
                if (this._pickMediaReferenceFromControl(item, e)) return;
                e.cancelBubble = true;
                e.evt.stopPropagation();
                if (video.paused) {
                    playVideo();
                } else {
                    video.pause();
                    anim.stop();
                    this._setVideoPlayPauseGlyph(playPauseIcon, false);
                    group.getLayer()?.batchDraw();
                }
            });
            volumeHotspot.on('mousedown', (e) => {
                if (e.evt?.button != null && e.evt.button !== 0) return;
                if (this._pickMediaReferenceFromControl(item, e)) return;
                e.cancelBubble = true;
                e.evt.stopPropagation();
                video.muted = !video.muted;
                item.videoMuted = video.muted;
                this._setVideoVolumeGlyph(volumeIcon, video.muted);
                group.getLayer()?.batchDraw();
            });

            // 进度跳转逻辑
            progressHotspot.on('mousedown', (e) => {
                if (e.evt?.button != null && e.evt.button !== 0) return;
                if (this._pickMediaReferenceFromControl(item, e)) return;
                e.cancelBubble = true;
                e.evt.stopPropagation();
                const ptrX = group.getRelativePointerPosition().x;
                let percent = (ptrX - progressHotspot.x()) / Math.max(1, progressHotspot.width());
                percent = Math.max(0, Math.min(1, percent));
                video.currentTime = video.duration * percent;
            });

            // 播放视频动画帧刷新
            const anim = new Konva.Animation(() => {
                if (!video.paused && video.duration) {
                    progressFg.width((video.currentTime / video.duration) * progressBg.width());
                }
            }, group.getLayer());
            // 不立即启动，视频播放时才 start

            // 存储引用到 item entry，方便 clearAll/removeItemById 释放
            item.videoElement = video;
            item.videoAnimation = anim;

            this._finishLoad(item, token);
            if (item.autoPlayVideo) {
                item.autoPlayVideo = false;
                playVideo();
            }
            group.getLayer().batchDraw();
        }, { once: true });

        video.addEventListener('error', () => {
            this._handleVideoLoadError(item, token, video);
        });
    }

    addFile(filePath) {
        if (!mediaPolicy.isBoardMediaFile(filePath)) return null;
        if (this._isInternalProcessFile(filePath)) return null;
        if (this._hasFilePath(filePath)) return null;

        // 计算当前视口中心（画布坐标）
        const stagePos = this.stage.position();
        const scale = this.stage.scaleX();
        const container = this.stage.container();
        const centerX = (container.offsetWidth / 2 - stagePos.x) / scale;
        const centerY = (container.offsetHeight / 2 - stagePos.y) / scale;

        // 随机错开偏移（±30px），产生堆叠散开效果
        const offsetX = (Math.random() - 0.5) * 60;
        const offsetY = (Math.random() - 0.5) * 60;

        const x = centerX - IMAGE_DEFAULT_WIDTH / 2 + offsetX;
        const y = centerY - IMAGE_DEFAULT_WIDTH / 2 + offsetY;

        const data = {
            id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            filePath, x, y, addedAt: Date.now()
        };

        this._createCard(data);
        this._scheduleCullCheck(); // 新卡片创建后补加载内容
        this._refreshCanvasBoundary();
        return data;
    }

    removeFile(filePath) {
        // 移除所有与此 filePath 关联的条目（可能有复制产生的副本）
        const idsToRemove = [];
        const targetPath = normalizePathForCompare(resolveCanvasFilePath(filePath));
        if (!targetPath) return;
        this.items.forEach((item, id) => {
            if (normalizePathForCompare(resolveCanvasFilePath(item.data.filePath)) === targetPath) idsToRemove.push(id);
        });
        this._removeGeneratorResultsForFilePath(filePath);
        idsToRemove.forEach(id => this.removeItemById(id));
    }

    _removeGeneratorResultsForFilePath(filePath, excludeNodeId = '') {
        let changed = false;
        this.items.forEach(({ data }, id) => {
            if (id === excludeNodeId || data?.kind !== 'op' || !['image', 'video'].includes(data.nodeType)) return;
            const removed = removeGeneratorResultByFilePath(data, filePath);
            if (!removed.changed) return;
            changed = true;
            if (removed.entries.length === 0 && data.runStatus !== STATUS.RUNNING && data.runStatus !== STATUS.QUEUED) {
                data.runStatus = STATUS.IDLE;
                data.runError = '';
            }
            this.refreshOpNode(id);
        });
        return changed;
    }

    removeItemById(id) {
        const item = this.items.get(id);
        if (item) {
            this._finishFileImports(item, '', '已移除');
            // Deleting a node must not invalidate other nodes sharing its source file.
            this._removePersistentTextEditor(id);
            if (this._activeImageCrop?.itemId === id) this._closeImageCrop({ silent: true });
            if (this._hoveredMediaItemId === id) this._setHoveredMediaItem(null);
            if (this._activeOpPromptEditor?.nodeId === id) {
                this._closeInlineOpPromptEditor({ commit: false });
            }
            if (this._activeMediaTitleEditor?.nodeId === id) {
                this._closeMediaTitleEditor({ commit: false });
            }
            if (this._generationComposer?.nodeId === id) {
                this._closeGenerationComposer({ commit: false });
            }
            if (this._activeNodeReferenceTargetId === id) {
                this.endMediaReferencePick({ silent: true, clearHighlights: true });
            }
            if (this._planReferencePickTargetId === id) {
                this._planReferencePickTargetId = null;
            }
            if (
                this._selectedPlanConnection
                && this._referenceMatchesItem(this._selectedPlanConnection.reference, id, item.data.filePath)
            ) {
                this._selectedPlanConnection = null;
                this._clearPlanConnectionFocusState();
            }
            this._removeItemFromPlanReferences(id, item.data.filePath);
            this.graphView?.removeNode(id);
            this.selectedItems.delete(id);
            clearTimeout(item.hoverTimer);
            item.hoverTimer = null;
            this._unloadContent(item);
            item.group.destroy();
            this.items.delete(id);
            this._refreshCanvasBoundary();
        }
    }

    updateItemFilePath(id, filePath, options = {}) {
        const item = this.items.get(id);
        const samePath = item && normalizePathForCompare(item.data.filePath) === normalizePathForCompare(filePath);
        if (!item || !filePath || (samePath && !options.forceReload)) return false;

        const oldPath = item.data.filePath;
        const keepWidth = Number(item.data.width) || null;
        this._unloadContent(item);
        item.data.filePath = filePath;
        item.data.mediaType = this._getFileType(filePath);
        if (options.reflowToNewAspect) {
            item.data.width = keepWidth || IMAGE_DEFAULT_WIDTH;
            delete item.data.height;
        }
        item.loadError = false;
        item.loadErrorMessage = '';
        item.group.setAttr('filePath', filePath);
        item.group.findOne('.fallbackIcon')?.destroy();
        const fallbackSize = this._mediaPlaceholderSize(item.data.mediaType, item.data);
        item.group.add(this._createFallbackGroup(
            item.data.mediaType,
            fallbackSize.width,
            fallbackSize.height,
            item.data.filePath
        ));
        this._syncExternalNodeTitle(item.group, item.data, item.data.mediaType);
        this.graphView?.renderPorts(id);
        this.graphView?.scheduleSync(id);
        this._updatePlanReferencesForMovedItem(id, oldPath, filePath);
        this._scheduleCullCheck();
        this.emit('change');
        return true;
    }

    updateGeneratorResultFilePath(id, oldFilePath, newFilePath) {
        const item = this.items.get(id);
        if (!item || item.data?.kind !== 'op' || !['image', 'video'].includes(item.data.nodeType)) return false;
        const replaced = replaceGeneratorResultFilePath(item.data, oldFilePath, newFilePath);
        if (!replaced.changed) return false;
        this.refreshOpNode(id);
        this.emit('change');
        return true;
    }

    _removeItemFromPlanReferences(itemId, filePath) {
        let changed = false;
        const normalizedPath = normalizePathForCompare(filePath);
        const hasOtherOwner = normalizedPath && [...this.items.values()].some(item =>
            item.data.id !== itemId && normalizePathForCompare(item.data.filePath) === normalizedPath
        );
        this.planService?.listPlans?.().forEach(plan => {
            (plan.rows || []).forEach(row => {
                const before = row.references?.length || 0;
                row.references = (row.references || []).filter(reference => reference.itemId
                    ? reference.itemId !== itemId
                    : hasOtherOwner || !normalizedPath || normalizePathForCompare(reference.filePath) !== normalizedPath
                );
                if ((row.references?.length || 0) !== before) {
                    this._syncRowAssetCell(row);
                    changed = true;
                }
            });
        });
        if (changed) {
            this.emit('plansChanged');
        }
    }

    _updatePlanReferencesForMovedItem(itemId, oldPath, newPath) {
        let changed = false;
        this.planService?.listPlans?.().forEach(plan => {
            (plan.rows || []).forEach(row => {
                (row.references || []).forEach(reference => {
                    if (reference.itemId === itemId || reference.filePath === oldPath) {
                        reference.itemId = itemId;
                        reference.filePath = newPath;
                        reference.name = this._fileNameFromPath(newPath);
                        changed = true;
                    }
                });
                if (changed) this._syncRowAssetCell(row);
            });
        });
        if (changed) {
            this.renderPlans();
            this.emit('plansChanged');
        }
    }

    _hasFilePath(filePath) {
        return Boolean(this._findItemByFilePath(filePath));
    }

    _findItemByFilePath(filePath) {
        const targetPath = normalizePathForCompare(resolveCanvasFilePath(filePath));
        if (!targetPath) return null;
        for (const item of this.items.values()) {
            if (normalizePathForCompare(resolveCanvasFilePath(item.data.filePath)) === targetPath) return item;
            if (item.data.kind === 'op' && getGeneratorResultEntries(item.data).some(result =>
                normalizePathForCompare(resolveCanvasFilePath(result.filePath)) === targetPath
            )) return item;
        }
        return null;
    }

    _applyPlanFilterVisibility() {
        const types = Array.isArray(this.currentFilter) ? this.currentFilter : [this.currentFilter];
        const showPlans = types.includes('all') || types.length === 0 || types.includes('other');
        const previousSelection = new Set(this.selectedItems);
        let removedSelectedPlan = false;
        this.plans.forEach((plan, id) => {
            if (showPlans) {
                plan.group.show();
            } else {
                plan.group.hide();
                if (this.selectedItems.has(id)) removedSelectedPlan = true;
                this.selectedItems.delete(id);
            }
            const editor = this.planInlineEditors?.get(id);
            if (editor) editor.style.display = showPlans ? '' : 'none';
        });
        if (removedSelectedPlan) {
            this._refreshSelectionVisualState(previousSelection);
        }
    }

    setFilter(types) {
        this.currentFilter = types; // 现在是数组
        this.items.forEach((item, id) => {
            if (item.data?.kind === 'op') {
                item.group.show();
                return;
            }
            const filePath = item.data.filePath;
            if (this._isInternalProcessFile(filePath)) {
                item.group.hide();
                if (item.gifDomElement) item.gifDomElement.style.display = 'none';
                return;
            }
            if (types.includes('all') || types.length === 0 || types.includes(this._getItemMediaType(item.data))) {
                item.group.show();
                if (item.gifDomElement) item.gifDomElement.style.display = '';
            } else {
                item.group.hide();
                if (item.gifDomElement) item.gifDomElement.style.display = 'none';
            }
        });
        this._applyPlanFilterVisibility();
        this.layer.batchDraw();
        this._updateSelectionVisuals();
        this.syncGifs();
        this.syncPlanInlineEditors();
        this._scheduleMinimapDraw();
    }

    /**
     * 获取目标 items：有框选则返回框选的，否则返回全部可见的
     */
    _getTargetItems() {
        const targetItems = [];
        if (this.selectedItems.size > 0) {
            // 有框选内容，只操作框选的 items
            this._forEachNode(item => {
                if (this.selectedItems.has(item.data.id) && item.group.isVisible()) {
                    targetItems.push(item);
                }
            });
        } else {
            // 没有框选，操作全部可见内容
            this._forEachNode(item => {
                if (item.group.isVisible()) {
                    targetItems.push(item);
                }
            });
        }
        return targetItems;
    }
    exportAsMd() {
        if (this.items.size === 0 && this.plans.size === 0) return;

        // 按照视觉上的排列顺序导出（从上到下，从左到右）
        const sortedItems = Array.from(this.items.values()).sort((a, b) => {
            const rowDiff = Math.abs(a.group.y() - b.group.y());
            if (rowDiff < 50) return a.group.x() - b.group.x();
            return a.group.y() - b.group.y();
        });
        const sortedPlans = Array.from(this.plans.values()).sort((a, b) => {
            const rowDiff = Math.abs(a.group.y() - b.group.y());
            if (rowDiff < 50) return a.group.x() - b.group.x();
            return a.group.y() - b.group.y();
        });

        const escapeMarkdownLabel = (text) => String(text || '').replace(/([\\[\]])/g, '\\$1');
        const escapeMarkdownDestination = (text) => String(text || '').replace(/>/g, '\\>');
        const isImageFile = (filePath) => /\.(jpg|jpeg|png|gif|webp|bmp|tiff|tif|svg|ico)$/i.test(filePath);
        const toFileUri = (filePath) => {
            const normalized = String(filePath || '').replace(/\\/g, '/');
            if (normalized.startsWith('//')) {
                const parts = normalized.slice(2).split('/');
                const host = encodeURIComponent(parts.shift() || '');
                return `file://${host}/${parts.map(part => encodeURIComponent(part)).join('/')}`;
            }

            return 'file:///' + normalized.split('/').map((part, index) => {
                if (index === 0 && /^[A-Za-z]:$/.test(part)) return part;
                return encodeURIComponent(part);
            }).join('/');
        };
        const toMarkdownReference = (filePath) => {
            const name = filePath.split(/[/\\]/).pop() || filePath;
            const label = escapeMarkdownLabel(name);
            const destination = escapeMarkdownDestination(filePath);
            return isImageFile(filePath)
                ? `![${label}](<${destination}>)`
                : `[${label}](<${destination}>)`;
        };
        const stringifyAsciiJson = (value) => JSON.stringify(value, null, 2)
            .replace(/[^\x00-\x7F]/g, char => char.split('')
                .map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
                .join(''));

        const exportedItems = [];
        sortedItems.forEach(item => {
            const filePath = item.data.filePath;
            if (filePath) {
                const fileName = filePath.split(/[/\\]/).pop();
                const type = this._getFileType(filePath);
                exportedItems.push({
                    index: exportedItems.length + 1,
                    id: item.data.id,
                    name: fileName,
                    type,
                    path: filePath,
                    fileUri: toFileUri(filePath),
                    markdown: toMarkdownReference(filePath),
                    canvas: {
                        x: item.group.x(),
                        y: item.group.y(),
                        width: item.data.width || DOC_DEFAULT_SIZE,
                        height: item.data.height || DOC_DEFAULT_SIZE
                    }
                });
            }
        });

        const exportedPlans = sortedPlans.map((entry, index) => {
            const plan = entry.data;
            const columns = plan.columns || [];
            const rows = plan.rows || [];
            return {
                index: index + 1,
                id: plan.id,
                title: plan.title,
                schemaVersion: plan.schemaVersion || 1,
                columns: columns.map(column => ({ key: column.key, label: column.label })),
                rows: rows.map(row => ({ id: row.id, cells: { ...(row.cells || {}) } })),
                references: rows.map(row => ({
                    rowId: row.id,
                    files: [...(row.references || [])]
                })),
                canvas: {
                    x: entry.group.x(),
                    y: entry.group.y(),
                    width: plan.node?.width || plan.width || PLAN_NODE_WIDTH,
                    height: plan.node?.height || plan.height || PLAN_NODE_HEIGHT
                }
            };
        });

        const payload = {
            schema: 'flow-canvas.references.v1',
            encoding: 'utf-8',
            itemCount: exportedItems.length,
            planCount: exportedPlans.length,
            items: exportedItems,
            plans: exportedPlans
        };

        const markdownSections = [
            '# Corvas References',
            '',
            'This file is exported for AI IDEs and scripts. Prefer the JSON block for parsing.',
            'The JSON block is ASCII escaped, so paths remain machine-readable even if a viewer misdetects text encoding.',
            '',
            '## Machine Readable JSON',
            '',
            '```json',
            stringifyAsciiJson(payload),
            '```',
            ''
        ];

        if (exportedItems.length > 0) {
            markdownSections.push(
                '## Plain Paths',
                '',
                '```text',
                ...exportedItems.map(item => item.path),
                '```',
                '',
                '## Markdown References',
                '',
                ...exportedItems.map(item => `${item.index}. ${item.markdown}`),
                ''
            );
        }

        if (exportedPlans.length > 0) {
            markdownSections.push(
                '## Planning Matrices',
                '',
                ...sortedPlans.flatMap(entry => [formatPlanMarkdown(entry.data, 3), ''])
            );
        }

        const markdownContent = markdownSections.join('\n');

        const blob = new Blob(['\ufeff', markdownContent], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `corvas-references.md`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    fitAll() {
        if (this.items.size === 0 && this.plans.size === 0) return;
        const targetItems = this._getTargetItems();
        if (targetItems.length === 0) return;

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        targetItems.forEach(item => {
            const g = item.group;
            const node = g.findOne('.displayNode') || g.findOne('.fallbackIcon') || g.findOne('.planHitArea');
            const w = node ? (node.width() || DOC_DEFAULT_SIZE) : DOC_DEFAULT_SIZE;
            const h = node ? (node.height() || DOC_DEFAULT_SIZE) : DOC_DEFAULT_SIZE;
            const titleY = Number(g.findOne('.externalNodeTitle')?.y?.()) || 0;
            minX = Math.min(minX, g.x()); minY = Math.min(minY, g.y() + Math.min(0, titleY));
            maxX = Math.max(maxX, g.x() + w); maxY = Math.max(maxY, g.y() + h);
        });
        if (minX === Infinity) return;
        const container = this.stage.container();
        const floatingToolsVisible = document.body.classList.contains('sidebar-closed');
        const inset = {
            left: floatingToolsVisible ? 250 : 32,
            top: floatingToolsVisible ? 82 : 42,
            right: 32,
            bottom: 76
        };
        const contentWidth = Math.max(1, maxX - minX);
        const contentHeight = Math.max(1, maxY - minY);
        const availableWidth = Math.max(1, container.offsetWidth - inset.left - inset.right);
        const availableHeight = Math.max(1, container.offsetHeight - inset.top - inset.bottom);
        const scaleX = availableWidth / contentWidth;
        const scaleY = availableHeight / contentHeight;
        const scale = Math.min(scaleX, scaleY, 1);
        this.stage.scale({ x: scale, y: scale });
        this.stage.position({
            x: inset.left + (availableWidth - contentWidth * scale) / 2 - minX * scale,
            y: inset.top + (availableHeight - contentHeight * scale) / 2 - minY * scale
        });
        this.stage.batchDraw();
        this.syncBackground();
        this.syncGifs();
        this.syncPlanInlineEditors();
        this.graphView?.sync();
        this._syncCanvasViewDock();
        this.emit('change');
    }

    packLayout() {
        // Shelf packing algorithm (紧凑瀑布流排列)
        const padding = 15;
        this._shelfLayout(padding);
    }

    seamlessLayout() {
        // 零间距无缝拼接
        this._shelfLayout(0);
    }

    _shelfLayout(padding) {
        const targetItems = this._getTargetItems();
        if (targetItems.length === 0) return;

        const layoutItems = [];
        targetItems.forEach(item => {
            const node = item.group.findOne('.displayNode') || item.group.findOne('.fallbackIcon') || item.group.findOne('.planHitArea');
            const w = node ? Math.max(1, node.width()) : DOC_DEFAULT_SIZE;
            const h = node ? Math.max(1, node.height()) : DOC_DEFAULT_SIZE;
            layoutItems.push({ item, w, h });
        });

        // 按高度降序排列，以便同行放置
        layoutItems.sort((a, b) => b.h - a.h);

        const maxWidth = this.stage.width() * 0.8 || 1000;
        let currentX = 0;
        let currentY = 0;
        let rowHeight = 0;

        // 如果只操作选中项，以第一个选中项的位置为起点
        if (this.selectedItems.size > 0 && layoutItems.length > 0) {
            let originX = Infinity, originY = Infinity;
            layoutItems.forEach(obj => {
                originX = Math.min(originX, obj.item.group.x());
                originY = Math.min(originY, obj.item.group.y());
            });
            currentX = originX;
            currentY = originY;
            const startX = currentX;

            layoutItems.forEach(obj => {
                if (currentX - startX + obj.w > maxWidth && currentX > startX) {
                    currentX = startX;
                    currentY += rowHeight + padding;
                    rowHeight = 0;
                }
                obj.item.group.to({ x: currentX, y: currentY, duration: 0.3, easing: Konva.Easings.EaseInOut });
                this._setEntryNodePosition(obj.item, currentX, currentY);

                currentX += obj.w + padding;
                rowHeight = Math.max(rowHeight, obj.h);
            });
        } else {
            layoutItems.forEach(obj => {
                if (currentX + obj.w > maxWidth && currentX > 0) {
                    currentX = 0;
                    currentY += rowHeight + padding;
                    rowHeight = 0;
                }
                obj.item.group.to({ x: currentX, y: currentY, duration: 0.3, easing: Konva.Easings.EaseInOut });
                this._setEntryNodePosition(obj.item, currentX, currentY);

                currentX += obj.w + padding;
                rowHeight = Math.max(rowHeight, obj.h);
            });
        }

        setTimeout(() => { this.emit('change'); this.syncGifs(); }, 300);
    }
}

function resolveCanvasFilePath(filePath) {
    const raw = String(filePath || '');
    if (!raw.toLowerCase().startsWith('local-res://')) return raw;
    try {
        return decodeURIComponent(raw.slice('local-res://'.length));
    } catch (_) {
        return raw.slice('local-res://'.length);
    }
}

function normalizePathForCompare(filePath) {
    const raw = String(filePath || '');
    if (!raw) return '';
    const normalized = raw
        .normalize('NFC')
        .replace(/\\/g, '/')
        .replace(/\/+$/g, '') || '/';
    return window.flowCanvas?.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatPlanMarkdown(plan, headingLevel = 1) {
    const columns = plan.columns || [];
    const rows = plan.rows || [];
    const titlePrefix = '#'.repeat(Math.max(1, Math.min(6, headingLevel)));

    return [
        `${titlePrefix} ${plan.title || '规划矩阵'}`,
        '',
        `| ${columns.map(column => column.label).join(' | ')} |`,
        `| ${columns.map(() => '---').join(' | ')} |`,
        ...rows.map(row => `| ${columns.map(column => escapeMarkdownCell(row.cells?.[column.key] || '')).join(' | ')} |`)
    ].join('\n');
}

function escapeMarkdownCell(value) {
    return String(value ?? '')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, '<br>');
}
