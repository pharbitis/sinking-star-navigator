export type Language = 'zh' | 'en';

const STORAGE_KEY = 'sinking-star-navigator-language';

export function getLanguage(): Language {
    try {
        return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'zh';
    } catch {
        return 'zh';
    }
}

export function setLanguage(language: Language): void {
    try {
        localStorage.setItem(STORAGE_KEY, language);
    } catch {
        // Private browsing or disabled storage should not block the app.
    }
}

export function toggleLanguage(): Language {
    const next = getLanguage() === 'en' ? 'zh' : 'en';
    setLanguage(next);
    return next;
}

export function languageLabel(language: Language): string {
    return language === 'en' ? 'English' : '中文';
}

export function layerLabel(layer: 'ground' | 'sky' | 'underworld', language = getLanguage()): string {
    if (language === 'en') {
        return { ground: 'Ground', sky: 'Sky', underworld: 'Underworld' }[layer];
    }
    return { ground: '地面层', sky: '天空层', underworld: '地下层' }[layer];
}

export function translateHint(text: string, language = getLanguage()): string {
    if (language !== 'en') return text;
    return text
        .replace('向东北', 'Northeast')
        .replace('向东南', 'Southeast')
        .replace('向西北', 'Northwest')
        .replace('向西南', 'Southwest')
        .replace('向北', 'North')
        .replace('向南', 'South')
        .replace('向东', 'East')
        .replace('向西', 'West')
        .replace('同层直线', 'straight on this layer')
        .replace('跨层换层', 'switch layers')
        .replace('传送大厅', 'teleporter hub')
        .replace('暂停方向指引', 'direction guidance pauses');
}
