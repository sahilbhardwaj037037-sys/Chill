import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachVirtualKeyboardOverlay,
  computeKeyboardAndChromeState,
  type VirtualKeyboardLike,
} from '../../../shared/utils/keyboardInset.js';

test('computeKeyboardAndChromeState isolates keyboard inset via visualViewport fallback without shrinking root', () => {
  const state = computeKeyboardAndChromeState({
    innerWidth: 390,
    innerHeight: 844,
    visualHeight: 504,
    usesVirtualKeyboardOverlay: false,
  });
  assert.equal(state.keyboardInsetPx, 340);
  assert.equal(state.chromeHeightPx, null);
});

test('computeKeyboardAndChromeState preserves browser-chrome height adjustments below keyboard threshold', () => {
  const state = computeKeyboardAndChromeState({
    innerWidth: 390,
    innerHeight: 844,
    visualHeight: 788,
    usesVirtualKeyboardOverlay: false,
  });
  assert.equal(state.keyboardInsetPx, 0);
  assert.equal(state.chromeHeightPx, 788);
});

test('computeKeyboardAndChromeState uses VirtualKeyboard boundingRect when overlay API is active', () => {
  const state = computeKeyboardAndChromeState({
    innerWidth: 844,
    innerHeight: 390,
    visualHeight: 390,
    virtualKeyboardHeight: 195,
    usesVirtualKeyboardOverlay: true,
  });
  assert.equal(state.keyboardInsetPx, 195);
  assert.equal(state.chromeHeightPx, null);
});

test('theater keyboard inset follows the keyboard top when its height extends below the viewport', () => {
  const snapshot = {
    innerWidth: 760,
    innerHeight: 246,
    visualHeight: 246,
    virtualKeyboardHeight: 245,
    virtualKeyboardTop: 18,
    usesVirtualKeyboardOverlay: true,
  };
  assert.equal(computeKeyboardAndChromeState({ ...snapshot, useKeyboardTop: true }).keyboardInsetPx, 228);
  assert.equal(computeKeyboardAndChromeState(snapshot).keyboardInsetPx, 245);
});

test('theater uses a shortened visual viewport when the keyboard overlay reports an empty rectangle', () => {
  assert.deepEqual(computeKeyboardAndChromeState({
    innerWidth: 844,
    innerHeight: 390,
    visualHeight: 180,
    virtualKeyboardHeight: 0,
    usesVirtualKeyboardOverlay: true,
    useKeyboardTop: true,
  }), { keyboardInsetPx: 210, chromeHeightPx: null });
});

test('computeKeyboardAndChromeState resets insets on desktop viewports', () => {
  const state = computeKeyboardAndChromeState({
    innerWidth: 1280,
    innerHeight: 800,
    visualHeight: 600,
    virtualKeyboardHeight: 200,
    usesVirtualKeyboardOverlay: true,
  });
  assert.equal(state.keyboardInsetPx, 0);
  assert.equal(state.chromeHeightPx, null);
});

test('attachVirtualKeyboardOverlay saves, enables, and restores previous overlaysContent on cleanup', () => {
  let listenerCount = 0;
  const mockVk: VirtualKeyboardLike = {
    overlaysContent: false,
    boundingRect: { height: 0 },
    addEventListener: () => {
      listenerCount += 1;
    },
    removeEventListener: () => {
      listenerCount -= 1;
    },
  };

  const handle = attachVirtualKeyboardOverlay(mockVk, () => {});
  assert.equal(handle.active, true);
  assert.equal(mockVk.overlaysContent, true);
  assert.equal(listenerCount, 1);

  handle.cleanup();
  assert.equal(mockVk.overlaysContent, false);
  assert.equal(listenerCount, 0);
});

test('attachVirtualKeyboardOverlay falls back cleanly when API is unavailable', () => {
  const handle = attachVirtualKeyboardOverlay(undefined, () => {});
  assert.equal(handle.active, false);
  assert.doesNotThrow(() => handle.cleanup());
});
