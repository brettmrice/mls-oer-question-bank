import React, { useEffect, useRef, useState } from 'react';
import { Card, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

interface PlaceholderCardItem {
  id: number;
  phase: 'entering' | 'visible' | 'leaving';
  titleWidth: string;
  lineWidth: string;
  bodyHeight: string;
}

const TITLE_WIDTHS = ['w-1/2', 'w-3/5', 'w-2/3', 'w-3/4'];
const LINE_WIDTHS = ['w-4/5', 'w-11/12', 'w-full', 'w-5/6'];
const BODY_HEIGHTS = ['h-16', 'h-20', 'h-24'];
const TARGET_VISIBLE_COUNT = 8;

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function createPlaceholderItem(
  id: number,
  phase: PlaceholderCardItem['phase'],
): PlaceholderCardItem {
  return {
    id,
    phase,
    titleWidth: pickRandom(TITLE_WIDTHS),
    lineWidth: pickRandom(LINE_WIDTHS),
    bodyHeight: pickRandom(BODY_HEIGHTS),
  };
}

/**
 * Renders animated skeleton question cards during an active search.
 * Periodically removes a random visible card (collapsing it smoothly so cards below
 * shift up) and inserts a new card at the bottom.
 */
export function SearchingPlaceholderList(): React.ReactElement {
  const nextIdRef = useRef<number>(TARGET_VISIBLE_COUNT + 1);
  const leavingTimersRef = useRef<Map<number, number>>(new Map());
  const [cards, setCards] = useState<PlaceholderCardItem[]>(() =>
    Array.from({ length: TARGET_VISIBLE_COUNT }, (_, index) =>
      createPlaceholderItem(index + 1, 'visible'),
    ),
  );

  useEffect(() => {
    const rafIds = new Set<number>();
    const timerIds = new Set<number>();

    const cycleCard = () => {
      const addedId = nextIdRef.current++;

      setCards((prev) => {
        const visibleIndices = prev
          .map((card, idx) => (card.phase === 'visible' ? idx : -1))
          .filter((idx) => idx !== -1);

        let next = prev;
        if (visibleIndices.length >= TARGET_VISIBLE_COUNT) {
          const removeIndex = pickRandom(visibleIndices);
          next = prev.map((card, idx) =>
            idx === removeIndex ? { ...card, phase: 'leaving' as const } : card,
          );
        }

        if (visibleIndices.length <= TARGET_VISIBLE_COUNT) {
          next = [...next, createPlaceholderItem(addedId, 'entering')];
        }

        return next;
      });

      const enterFrame = window.requestAnimationFrame(() => {
        rafIds.delete(enterFrame);
        const enterTimer = window.setTimeout(() => {
          timerIds.delete(enterTimer);
          setCards((curr) =>
            curr.map((card) =>
              card.id === addedId && card.phase === 'entering'
                ? { ...card, phase: 'visible' }
                : card,
            ),
          );
        }, 20);
        timerIds.add(enterTimer);
      });
      rafIds.add(enterFrame);
    };

    const intervalId = window.setInterval(cycleCard, 480);

    return () => {
      window.clearInterval(intervalId);
      for (const id of rafIds) {
        window.cancelAnimationFrame(id);
      }
      rafIds.clear();
      for (const id of timerIds) {
        window.clearTimeout(id);
      }
      timerIds.clear();
    };
  }, []);

  useEffect(() => {
    for (const card of cards) {
      if (card.phase === 'leaving' && !leavingTimersRef.current.has(card.id)) {
        const timerId = window.setTimeout(() => {
          leavingTimersRef.current.delete(card.id);
          setCards((curr) => curr.filter((item) => item.id !== card.id));
        }, 320);
        leavingTimersRef.current.set(card.id, timerId);
      }
    }
  }, [cards]);

  useEffect(() => {
    const timers = leavingTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  return (
    <div aria-busy="true" aria-label="Searching questions">
      {cards.map((card) => {
        const isCollapsed = card.phase !== 'visible';
        return (
          <div
            key={card.id}
            className={cn(
              'grid transition-all duration-300 ease-in-out',
              isCollapsed
                ? 'grid-rows-[0fr] opacity-0 mb-0'
                : 'grid-rows-[1fr] opacity-100 mb-4',
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <Card className="p-5 space-y-3">
                <Skeleton className={cn('h-5', card.titleWidth)} />
                <Skeleton className={cn('h-4', card.lineWidth)} />
                <Skeleton className={cn('w-full', card.bodyHeight)} />
              </Card>
            </div>
          </div>
        );
      })}
    </div>
  );
}
