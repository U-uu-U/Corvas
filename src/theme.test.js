import test from 'node:test';
import assert from 'node:assert/strict';
import { getAccentContrastColors } from './theme.js';

test('white accent produces readable text for light surfaces and accent fills', () => {
    assert.deepEqual(getAccentContrastColors('#ffffff'), {
        foreground: '#17171c',
        readable: '#757575',
        strongForeground: '#ffffff'
    });
});

test('dark accents retain white foreground and a readable strong shade', () => {
    assert.deepEqual(getAccentContrastColors('#6757e7'), {
        foreground: '#ffffff',
        readable: '#4a3fa6',
        strongForeground: '#ffffff'
    });
});

test('light saturated accents use dark foreground text', () => {
    const colors = getAccentContrastColors('#ffff00');
    assert.equal(colors.foreground, '#17171c');
    assert.notEqual(colors.readable, '#ffff00');
    assert.equal(colors.strongForeground, '#ffffff');
});
