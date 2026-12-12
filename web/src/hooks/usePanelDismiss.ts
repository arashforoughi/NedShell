import { useEffect, type RefObject } from 'react';

export function useEscapeKey(onClose?: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose, enabled]);
}

export function useOutsideClick(
  ref: RefObject<HTMLElement | null>,
  onClose?: () => void,
  enabled = true
) {
  useEffect(() => {
    if (!enabled || !onClose) return;
    let active = false;
    const raf = requestAnimationFrame(() => {
      active = true;
    });

    const handleMouseDown = (e: MouseEvent) => {
      if (!active) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (ref.current && ref.current.contains(target)) return;
      if (target.closest('[data-drawer-toggle="true"]')) return;
      if (target.closest('[data-modal-backdrop="true"]')) return;
      onClose();
    };

    document.addEventListener('mousedown', handleMouseDown, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleMouseDown, true);
    };
  }, [ref, onClose, enabled]);
}
