import { describe, it, expect } from 'vitest';
import {
    computeRelativeDirection,
    bearingLabel,
    formatDirectionHint,
    wrapDelta,
} from '../src/nav/direction.ts';

describe('direction (torus overworld navigation)', () => {
    const MAP_SIZE: [number, number] = [190, 156];

    it('wraps deltas across torus boundaries along shortest path', () => {
        expect(wrapDelta(10, 190)).toBe(10);
        expect(wrapDelta(180, 190)).toBe(-10);
        expect(wrapDelta(-180, 190)).toBe(10);
        expect(wrapDelta(95, 190)).toBe(95);
        expect(wrapDelta(-95, 190)).toBe(95);
    });

    it('computes all 8 Chinese compass bearings correctly (+X East, +Y North)', () => {
        expect(bearingLabel(20, 0, 20)).toBe('正东');
        expect(bearingLabel(20, 20, 28)).toBe('东北');
        expect(bearingLabel(0, 20, 20)).toBe('正北');
        expect(bearingLabel(-20, 20, 28)).toBe('西北');
        expect(bearingLabel(-20, 0, 20)).toBe('正西');
        expect(bearingLabel(-20, -20, 28)).toBe('西南');
        expect(bearingLabel(0, -20, 20)).toBe('正南');
        expect(bearingLabel(20, -20, 28)).toBe('东南');
    });

    it('returns 就在附近 when distance is within 3 grid squares', () => {
        expect(bearingLabel(2, 1, 2)).toBe('就在附近');
        expect(bearingLabel(0, 0, 0)).toBe('就在附近');
    });

    it('computes shortest wrapped vector across map edges', () => {
        // Hero at x=160, target at x=-20 on width=190 => raw dx = -180 => wrapped dx = +10 (East!)
        const rel = computeRelativeDirection([160, 10], [-20, 10], MAP_SIZE);
        expect(rel.dx).toBe(10);
        expect(rel.dy).toBe(0);
        expect(rel.distance).toBe(10);
        expect(rel.bearing).toBe('正东');
        expect(rel.wrappedX).toBe(true);
        expect(rel.wrappedY).toBe(false);
    });

    it('formats same-layer and cross-layer direction hints cleanly', () => {
        const rel = computeRelativeDirection([0, 0], [15, 15], MAP_SIZE);
        expect(formatDirectionHint(rel, true, 'ground')).toBe('东北方 · 约 21 格');
        expect(formatDirectionHint(rel, false, 'sky')).toBe('需换至天空层 · 东北方水平约 21 格');

        const near = computeRelativeDirection([0, 0], [1, 1], MAP_SIZE);
        expect(formatDirectionHint(near, true, 'ground')).toBe('就在附近');
        expect(formatDirectionHint(near, false, 'underworld')).toBe('需换至地下层 · 正下方附近');
    });
});
