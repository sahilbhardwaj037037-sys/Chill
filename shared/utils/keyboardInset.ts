export const KEYBOARD_THRESHOLD_PX = 120;
export const DESKTOP_BREAKPOINT_PX = 1024;

export interface VirtualKeyboardLike {
  overlaysContent: boolean;
  boundingRect?: { height: number; top?: number };
  addEventListener: (type: 'geometrychange', listener: () => void) => void;
  removeEventListener: (type: 'geometrychange', listener: () => void) => void;
}

export interface ViewportSnapshot {
  innerWidth: number;
  innerHeight: number;
  visualHeight: number;
  virtualKeyboardHeight?: number;
  virtualKeyboardTop?: number;
  useKeyboardTop?: boolean;
  usesVirtualKeyboardOverlay?: boolean;
}

export interface KeyboardInsetState {
  keyboardInsetPx: number;
  chromeHeightPx: number | null;
}

export function computeKeyboardAndChromeState(
  snapshot: ViewportSnapshot,
): KeyboardInsetState {
  if (snapshot.innerWidth >= DESKTOP_BREAKPOINT_PX) {
    return { keyboardInsetPx: 0, chromeHeightPx: null };
  }

  const visualInset = snapshot.visualHeight > 0
    ? snapshot.innerHeight - snapshot.visualHeight
    : 0;

  if (snapshot.usesVirtualKeyboardOverlay) {
    const vkHeight = snapshot.virtualKeyboardHeight ?? 0;
    if (snapshot.useKeyboardTop && vkHeight === 0 && visualInset > KEYBOARD_THRESHOLD_PX) {
      return { keyboardInsetPx: Math.round(visualInset), chromeHeightPx: null };
    }
    const keyboardTop = snapshot.virtualKeyboardTop;
    const inset = snapshot.useKeyboardTop && vkHeight > 0 && keyboardTop !== undefined
      ? snapshot.innerHeight - keyboardTop
      : vkHeight;
    const chromeDiff = snapshot.innerHeight - snapshot.visualHeight;
    const chromeHeightPx =
      snapshot.visualHeight > 0 &&
      Math.abs(chromeDiff) > 2 &&
      chromeDiff <= KEYBOARD_THRESHOLD_PX
        ? Math.round(snapshot.visualHeight)
        : null;
    return {
      keyboardInsetPx: Math.max(0, Math.round(inset)),
      chromeHeightPx,
    };
  }

  if (visualInset > KEYBOARD_THRESHOLD_PX) {
    return {
      keyboardInsetPx: Math.round(visualInset),
      chromeHeightPx: null,
    };
  }

  if (Math.abs(visualInset) > 2) {
    return {
      keyboardInsetPx: 0,
      chromeHeightPx: Math.round(snapshot.visualHeight),
    };
  }

  return { keyboardInsetPx: 0, chromeHeightPx: null };
}

export function attachVirtualKeyboardOverlay(
  vk: VirtualKeyboardLike | undefined,
  onGeometryChange: () => void,
): { active: boolean; cleanup: () => void } {
  if (!vk) {
    return { active: false, cleanup: () => {} };
  }

  let previousOverlaysContent = false;
  try {
    previousOverlaysContent = Boolean(vk.overlaysContent);
    vk.overlaysContent = true;
    vk.addEventListener('geometrychange', onGeometryChange);
  } catch {
    return { active: false, cleanup: () => {} };
  }

  return {
    active: true,
    cleanup: () => {
      try {
        vk.removeEventListener('geometrychange', onGeometryChange);
        vk.overlaysContent = previousOverlaysContent;
      } catch {
        // Ignore cleanup errors on restricted browsers
      }
    },
  };
}
