import { useEffect, useState } from 'react';
import {
  attachVirtualKeyboardOverlay,
  computeKeyboardAndChromeState,
  DESKTOP_BREAKPOINT_PX,
  type KeyboardInsetState,
  type VirtualKeyboardLike,
} from '../../../shared/utils/keyboardInset';

export function useMobileKeyboardInset(useKeyboardTop = false): KeyboardInsetState {
  const [state, setState] = useState<KeyboardInsetState>({
    keyboardInsetPx: 0,
    chromeHeightPx: null,
  });

  useEffect(() => {
    const vv = window.visualViewport;
    const nav = navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike };
    const isMobileViewport = window.innerWidth < DESKTOP_BREAKPOINT_PX;

    let vkHandle = isMobileViewport
      ? attachVirtualKeyboardOverlay(nav.virtualKeyboard, () => sync())
      : { active: false, cleanup: () => {} };

    function sync() {
      const mobileNow = window.innerWidth < DESKTOP_BREAKPOINT_PX;

      if (!mobileNow && vkHandle.active) {
        vkHandle.cleanup();
        vkHandle = { active: false, cleanup: () => {} };
      } else if (mobileNow && !vkHandle.active && nav.virtualKeyboard) {
        vkHandle = attachVirtualKeyboardOverlay(nav.virtualKeyboard, () => sync());
      }

      const next = computeKeyboardAndChromeState({
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        visualHeight: vv?.height ?? window.innerHeight,
        virtualKeyboardHeight: nav.virtualKeyboard?.boundingRect?.height ?? 0,
        virtualKeyboardTop: nav.virtualKeyboard?.boundingRect?.top,
        useKeyboardTop,
        usesVirtualKeyboardOverlay: vkHandle.active,
      });

      setState((prev) =>
        prev.keyboardInsetPx === next.keyboardInsetPx &&
        prev.chromeHeightPx === next.chromeHeightPx
          ? prev
          : next,
      );
    }

    sync();
    vv?.addEventListener('resize', sync);
    window.addEventListener('resize', sync);

    return () => {
      vv?.removeEventListener('resize', sync);
      window.removeEventListener('resize', sync);
      vkHandle.cleanup();
    };
  }, [useKeyboardTop]);

  return state;
}
