import { describe, expect, it } from 'vitest';
import { layerLabel, translateHint } from '../src/ui/i18n.ts';

describe('English UI adaptation', () => {
    it('provides English layer labels without changing the Chinese defaults', () => {
        expect(layerLabel('ground', 'en')).toBe('Ground');
        expect(layerLabel('underworld', 'en')).toBe('Underworld');
        expect(layerLabel('ground', 'zh')).toBe('地面层');
    });

    it('translates navigation hints used by map tooltips', () => {
        expect(translateHint('向东北 · 同层直线', 'en')).toBe('Northeast · straight on this layer');
        expect(translateHint('跨层换层 · 传送大厅，暂停方向指引', 'en')).toContain('switch layers');
        expect(translateHint('向北', 'zh')).toBe('向北');
    });
});
