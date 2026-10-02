const MODULE_NAME = 'dameun_webfont';
const STYLE_ID = 'dameun-webfont-runtime-style';
const ROOT_ID = 'dameun-webfont-settings';
const PRESERVE_FONT_SELECTOR = '[data-dameun-font-scope="preserve"]';
const MAX_CSS_LENGTH = 100_000;
const MAX_FONTS = 200;

const DEFAULT_SETTINGS = Object.freeze({
    version: 1,
    fonts: [],
    activeFontId: null,
    fontWeight: 'preserve',
});

const ALLOWED_WEIGHTS = new Set([
    'preserve',
    '100',
    '200',
    '300',
    '400',
    '500',
    '600',
    '700',
    '800',
    '900',
]);

const ICON_EXCLUSIONS = [
    '.fa',
    '.fas',
    '.far',
    '.fal',
    '.fat',
    '.fad',
    '.fab',
    '.fa-solid',
    '.fa-regular',
    '.fa-light',
    '.fa-thin',
    '.fa-duotone',
    '.fa-brands',
    '.glyphicon',
    '.material-icons',
    '.material-symbols-outlined',
    '.material-symbols-rounded',
    '[class^="fa-"]',
    '[class*=" fa-"]',
];

function getContext() {
    return SillyTavern.getContext();
}

function getSettings() {
    const { extensionSettings } = getContext();
    const current = extensionSettings[MODULE_NAME];

    if (!current || typeof current !== 'object' || Array.isArray(current)) {
        extensionSettings[MODULE_NAME] = structuredClone(DEFAULT_SETTINGS);
    }

    const settings = extensionSettings[MODULE_NAME];

    if (!Array.isArray(settings.fonts)) {
        settings.fonts = [];
    }

    settings.fonts = settings.fonts.filter((font) => (
        font
        && typeof font === 'object'
        && typeof font.id === 'string'
        && typeof font.family === 'string'
        && typeof font.css === 'string'
    ));

    if (typeof settings.activeFontId !== 'string') {
        settings.activeFontId = null;
    }

    if (!ALLOWED_WEIGHTS.has(String(settings.fontWeight))) {
        settings.fontWeight = 'preserve';
    } else {
        settings.fontWeight = String(settings.fontWeight);
    }

    settings.version = 1;
    return settings;
}

function saveSettings() {
    getContext().saveSettingsDebounced();
    updateSettingsSize();
}

function makeId() {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }

    return `font-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function stripOuterQuotes(value) {
    const trimmed = String(value || '').trim();
    if (trimmed.length >= 2) {
        const first = trimmed.at(0);
        const last = trimmed.at(-1);
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
            return trimmed.slice(1, -1).replace(/\\([\\"'])/g, '$1').trim();
        }
    }
    return trimmed;
}

function validateSourceUrls(source) {
    const urlPattern = /url\(\s*(["']?)(.*?)\1\s*\)/gi;
    let match;

    while ((match = urlPattern.exec(source)) !== null) {
        const rawUrl = match[2].trim();
        let parsed;

        try {
            parsed = new URL(rawUrl, window.location.href);
        } catch {
            throw new Error(`올바르지 않은 폰트 URL이 있어요: ${rawUrl}`);
        }

        if (!['https:', 'http:'].includes(parsed.protocol)) {
            throw new Error('웹폰트 주소는 http 또는 https만 사용할 수 있어요.');
        }

        if (parsed.username || parsed.password) {
            throw new Error('로그인 정보가 포함된 폰트 URL은 사용할 수 없어요.');
        }
    }
}

function parseFontFaceCss(input) {
    const css = String(input || '').trim();

    if (!css) {
        throw new Error('눈누에서 복사한 @font-face 코드를 붙여넣어 주세요.');
    }

    if (css.length > MAX_CSS_LENGTH) {
        throw new Error('CSS가 너무 커요. 웹폰트 코드만 붙여넣어 주세요.');
    }

    if (typeof CSSStyleSheet !== 'function' || typeof CSSStyleSheet.prototype.replaceSync !== 'function') {
        throw new Error('현재 브라우저에서는 웹폰트 CSS 검사를 지원하지 않아요. 브라우저를 업데이트해 주세요.');
    }

    const sheet = new CSSStyleSheet();

    try {
        sheet.replaceSync(css);
    } catch {
        throw new Error('CSS 문법을 확인해 주세요. @font-face 코드를 그대로 붙여넣으면 돼요.');
    }

    const rules = Array.from(sheet.cssRules);
    if (!rules.length) {
        throw new Error('@font-face 규칙을 찾지 못했어요.');
    }

    const families = new Set();
    const safeRules = [];

    for (const rule of rules) {
        if (rule.type !== CSSRule.FONT_FACE_RULE) {
            throw new Error('@font-face 이외의 CSS 규칙은 등록할 수 없어요.');
        }

        const family = stripOuterQuotes(rule.style.getPropertyValue('font-family'));
        const source = rule.style.getPropertyValue('src').trim();

        if (!family) {
            throw new Error('font-family 이름이 없는 규칙이 있어요.');
        }

        if (!source) {
            throw new Error(`${family} 규칙에 src 주소가 없어요.`);
        }

        validateSourceUrls(source);
        families.add(family);
        safeRules.push(rule.cssText);
    }

    if (families.size !== 1) {
        throw new Error('한 번에 하나의 font-family만 등록할 수 있어요.');
    }

    return {
        family: Array.from(families)[0],
        css: safeRules.join('\n\n'),
    };
}

function getRuntimeStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.append(style);
    }
    return style;
}

function buildGlobalSelector() {
    const iconExclusions = ICON_EXCLUSIONS.map((selector) => `:not(${selector})`).join('');
    const preserveExclusions = `:not(${PRESERVE_FONT_SELECTOR}):not(${PRESERVE_FONT_SELECTOR} *)`;
    return `html body, html body *${iconExclusions}${preserveExclusions}`;
}

function cssString(value) {
    return JSON.stringify(String(value));
}

function buildRegisteredFontFaces(settings) {
    return settings.fonts
        .map((font) => font.css.trim())
        .filter(Boolean)
        .join('\n\n');
}

function setFontPreview(element, family) {
    element.setAttribute('data-dameun-font-scope', 'preserve');
    element.style.setProperty('font-family', cssString(family), 'important');
}

function applyActiveFont() {
    const settings = getSettings();
    const style = getRuntimeStyle();
    const activeFont = settings.fonts.find((font) => font.id === settings.activeFontId);
    const registeredFontFaces = buildRegisteredFontFaces(settings);

    if (!activeFont) {
        settings.activeFontId = null;
        // Keep registered faces available so every font name can remain a live preview.
        style.textContent = registeredFontFaces;
        document.documentElement.style.removeProperty('--dameun-webfont-family');
        document.documentElement.style.removeProperty('--dameun-webfont-weight');
        for (const font of settings.fonts) {
            document.fonts?.load(`400 16px ${cssString(font.family)}`).catch(() => {});
        }
        return;
    }

    const weightRule = settings.fontWeight === 'preserve'
        ? ''
        : `font-weight: ${settings.fontWeight} !important;`;

    style.textContent = `${registeredFontFaces}\n\n${buildGlobalSelector()} {\n`
        + `  font-family: ${cssString(activeFont.family)} !important;\n`
        + `  ${weightRule}\n`
        + `}`;

    document.documentElement.style.setProperty('--dameun-webfont-family', cssString(activeFont.family));
    document.documentElement.style.setProperty(
        '--dameun-webfont-weight',
        settings.fontWeight === 'preserve' ? '400' : settings.fontWeight,
    );

    const loadWeight = settings.fontWeight === 'preserve' ? '400' : settings.fontWeight;
    document.fonts?.load(`${loadWeight} 16px ${cssString(activeFont.family)}`).catch(() => {});
    for (const font of settings.fonts) {
        document.fonts?.load(`400 16px ${cssString(font.family)}`).catch(() => {});
    }
}

function updateSettingsSize() {
    const output = document.getElementById('dameun-webfont-size');
    if (!output) {
        return;
    }

    const bytes = new Blob([JSON.stringify(getSettings())]).size;
    output.textContent = bytes < 1024
        ? `${bytes} B`
        : `${(bytes / 1024).toFixed(1)} KB`;
}

function renderFontOptions() {
    const settings = getSettings();
    const select = document.getElementById('dameun-webfont-active');
    if (!select) {
        return;
    }

    select.replaceChildren();
    select.setAttribute('data-dameun-font-scope', 'preserve');

    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    defaultOption.textContent = '실리태번 기본 폰트';
    select.append(defaultOption);

    for (const font of settings.fonts) {
        const option = document.createElement('option');
        option.value = font.id;
        option.textContent = font.family;
        setFontPreview(option, font.family);
        select.append(option);
    }

    select.value = settings.activeFontId || '';
    const activeFont = settings.fonts.find((font) => font.id === settings.activeFontId);
    if (activeFont) {
        setFontPreview(select, activeFont.family);
    } else {
        select.style.removeProperty('font-family');
    }
}

async function confirmDelete(fontName) {
    const { Popup, POPUP_RESULT } = getContext();
    if (Popup?.show?.confirm) {
        const result = await Popup.show.confirm(
            '웹폰트 삭제',
            `${fontName}을(를) 목록에서 삭제할까요?`,
        );
        return result === POPUP_RESULT.AFFIRMATIVE;
    }

    return window.confirm(`${fontName}을(를) 목록에서 삭제할까요?`);
}

function renderFontList() {
    const settings = getSettings();
    const list = document.getElementById('dameun-webfont-list');
    if (!list) {
        return;
    }

    list.replaceChildren();

    if (!settings.fonts.length) {
        const empty = document.createElement('div');
        empty.className = 'dameun-webfont-empty';
        empty.textContent = '등록된 웹폰트가 없어요.';
        list.append(empty);
        updateSettingsSize();
        return;
    }

    for (const font of settings.fonts) {
        const row = document.createElement('div');
        row.className = 'dameun-webfont-row';
        if (font.id === settings.activeFontId) {
            row.classList.add('is-active');
        }

        const choose = document.createElement('button');
        choose.type = 'button';
        choose.className = 'dameun-webfont-choose';
        choose.textContent = font.family;
        choose.title = `${font.family} 적용`;
        setFontPreview(choose, font.family);
        choose.addEventListener('click', () => {
            settings.activeFontId = font.id;
            saveSettings();
            applyActiveFont();
            renderAll();
        });

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'menu_button dameun-webfont-delete';
        remove.title = `${font.family} 삭제`;
        remove.setAttribute('aria-label', `${font.family} 삭제`);
        remove.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
        remove.addEventListener('click', async () => {
            if (!await confirmDelete(font.family)) {
                return;
            }

            const index = settings.fonts.findIndex((item) => item.id === font.id);
            if (index >= 0) {
                settings.fonts.splice(index, 1);
            }

            if (settings.activeFontId === font.id) {
                settings.activeFontId = null;
            }

            saveSettings();
            applyActiveFont();
            renderAll();
            toastr.success(`${font.family}을(를) 삭제했어요.`);
        });

        row.append(choose, remove);
        list.append(row);
    }

    updateSettingsSize();
}

function renderAll() {
    const settings = getSettings();
    renderFontOptions();
    renderFontList();

    const weight = document.getElementById('dameun-webfont-weight');
    if (weight) {
        weight.value = settings.fontWeight;
    }

    updateSettingsSize();
}

function addOrUpdateFont() {
    const textarea = document.getElementById('dameun-webfont-css-input');
    if (!textarea) {
        return;
    }

    let parsed;
    try {
        parsed = parseFontFaceCss(textarea.value);
    } catch (error) {
        toastr.error(error instanceof Error ? error.message : String(error), '웹폰트 등록 실패');
        return;
    }

    const settings = getSettings();
    const existing = settings.fonts.find(
        (font) => font.family.localeCompare(parsed.family, undefined, { sensitivity: 'accent' }) === 0,
    );

    if (existing) {
        existing.css = parsed.css;
        settings.activeFontId = existing.id;
        toastr.info(`${parsed.family} 웹폰트 코드를 새 내용으로 바꿨어요.`);
    } else {
        if (settings.fonts.length >= MAX_FONTS) {
            toastr.error(`웹폰트는 최대 ${MAX_FONTS}개까지 등록할 수 있어요.`);
            return;
        }

        const font = {
            id: makeId(),
            family: parsed.family,
            css: parsed.css,
            createdAt: Date.now(),
        };
        settings.fonts.push(font);
        settings.activeFontId = font.id;
        toastr.success(`${parsed.family}을(를) 등록하고 적용했어요.`);
    }

    textarea.value = '';
    saveSettings();
    applyActiveFont();
    renderAll();
}

function bindEvents() {
    document.getElementById('dameun-webfont-add')?.addEventListener('click', addOrUpdateFont);

    document.getElementById('dameun-webfont-clear-input')?.addEventListener('click', () => {
        const textarea = document.getElementById('dameun-webfont-css-input');
        if (textarea) {
            textarea.value = '';
            textarea.focus();
        }
    });

    document.getElementById('dameun-webfont-active')?.addEventListener('change', (event) => {
        const settings = getSettings();
        settings.activeFontId = event.currentTarget.value || null;
        saveSettings();
        applyActiveFont();
        renderFontList();
    });

    document.getElementById('dameun-webfont-weight')?.addEventListener('change', (event) => {
        const value = String(event.currentTarget.value);
        if (!ALLOWED_WEIGHTS.has(value)) {
            return;
        }

        const settings = getSettings();
        settings.fontWeight = value;
        saveSettings();
        applyActiveFont();
    });

    document.getElementById('dameun-webfont-reset')?.addEventListener('click', () => {
        const settings = getSettings();
        settings.activeFontId = null;
        saveSettings();
        applyActiveFont();
        renderAll();
        toastr.success('실리태번 기본 폰트로 되돌렸어요.');
    });
}

function buildSettingsHtml() {
    return `
        <div id="${ROOT_ID}" class="dameun-webfont-settings">
            <div class="inline-drawer">
                <div class="inline-drawer-toggle inline-drawer-header">
                    <b>🖋️ 웹폰트</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                </div>
                <div class="inline-drawer-content">
                  <div class="dameun-webfont-content">
                    <div class="dameun-webfont-note">
                        눈누의 웹폰트 사용 코드를 붙여넣으면 실리태번 전체에 적용돼요.
                    </div>

                    <label for="dameun-webfont-css-input">@font-face 코드</label>
                    <textarea
                        id="dameun-webfont-css-input"
                        class="text_pole textarea_compact"
                        rows="7"
                        spellcheck="false"
                        placeholder="@font-face {&#10;    font-family: 'Pretendard';&#10;    src: url('https://...woff2') format('woff2');&#10;    font-weight: 400;&#10;    font-display: swap;&#10;}"
                    ></textarea>

                    <div class="dameun-webfont-actions">
                        <button id="dameun-webfont-add" type="button" class="menu_button">
                            <i class="fa-solid fa-plus"></i> 등록하고 적용
                        </button>
                        <button id="dameun-webfont-clear-input" type="button" class="menu_button">
                            입력 지우기
                        </button>
                    </div>

                    <label for="dameun-webfont-active">사용할 폰트</label>
                    <select id="dameun-webfont-active" class="text_pole"></select>

                    <label for="dameun-webfont-weight">전체 글자 굵기</label>
                    <select id="dameun-webfont-weight" class="text_pole">
                        <option value="preserve">원본 굵기 유지</option>
                        <option value="100">100 Thin</option>
                        <option value="200">200 ExtraLight</option>
                        <option value="300">300 Light</option>
                        <option value="400">400 Regular</option>
                        <option value="500">500 Medium</option>
                        <option value="600">600 SemiBold</option>
                        <option value="700">700 Bold</option>
                        <option value="800">800 ExtraBold</option>
                        <option value="900">900 Black</option>
                    </select>

                    <div class="dameun-webfont-list-header">
                        <span>등록된 웹폰트</span>
                        <small>설정 사용량 <span id="dameun-webfont-size">0 B</span></small>
                    </div>
                    <div id="dameun-webfont-list" class="dameun-webfont-list"></div>

                    <button id="dameun-webfont-reset" type="button" class="menu_button dameun-webfont-reset">
                        실리태번 기본 폰트로 되돌리기
                    </button>
                  </div>
                </div>
            </div>
        </div>
    `;
}

function mountSettings() {
    if (document.getElementById(ROOT_ID)) {
        return;
    }

    const target = document.getElementById('extensions_settings2')
        || document.getElementById('extensions_settings');

    if (!target) {
        throw new Error('확장 설정 영역을 찾지 못했어요.');
    }

    target.insertAdjacentHTML('beforeend', buildSettingsHtml());
    bindEvents();
    renderAll();
}

async function initialize() {
    try {
        getSettings();
        applyActiveFont();
        mountSettings();
        console.info('[dameun-webfont] 웹폰트 확장을 불러왔어요.');
    } catch (error) {
        console.error('[dameun-webfont] 초기화 실패:', error);
        toastr.error(error instanceof Error ? error.message : String(error), '웹폰트 확장');
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else {
    queueMicrotask(initialize);
}
