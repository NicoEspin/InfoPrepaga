'use client';

import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';

export function PipelineBoardScroll({
  viewportRef,
  children
}: {
  viewportRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const viewportId = useId();
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    const scrollbar = scrollbarRef.current;
    const track = trackRef.current;
    const board = viewport?.firstElementChild;
    if (!viewport || !scrollbar || !track || !board) return;

    const syncFromBoard = () => {
      if (scrollbar.scrollLeft !== viewport.scrollLeft) {
        scrollbar.scrollLeft = viewport.scrollLeft;
      }
    };
    const syncFromScrollbar = () => {
      if (viewport.scrollLeft !== scrollbar.scrollLeft) {
        viewport.scrollLeft = scrollbar.scrollLeft;
      }
    };
    const measure = () => {
      track.style.width = `${viewport.scrollWidth}px`;
      scrollbar.hidden = viewport.scrollWidth <= viewport.clientWidth;
      syncFromBoard();
    };

    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(board);
    viewport.addEventListener('scroll', syncFromBoard, { passive: true });
    scrollbar.addEventListener('scroll', syncFromScrollbar, { passive: true });
    measure();

    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', syncFromBoard);
      scrollbar.removeEventListener('scroll', syncFromScrollbar);
    };
  }, [viewportRef]);

  return (
    <div className='pipeline-board-region'>
      <div
        id={viewportId}
        ref={viewportRef}
        className='pipeline-scroll pipeline-scroll-with-sticky-bar focus-visible:outline-ring'
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Allow arrow-key scrolling of the board.
        tabIndex={0}
        role='region'
        aria-label='Tablero comercial con desplazamiento horizontal'
      >
        {children}
      </div>
      <div
        ref={scrollbarRef}
        className='pipeline-sticky-scrollbar focus-visible:outline-ring'
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Allow arrow-key scrolling of the synchronized scrollbar.
        tabIndex={0}
        role='region'
        aria-label='Desplazar las etapas del pipeline'
        aria-controls={viewportId}
        hidden
      >
        <div ref={trackRef} className='pipeline-scrollbar-track' />
      </div>
    </div>
  );
}
