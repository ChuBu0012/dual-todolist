import { useState, useMemo, useEffect } from 'react';
import { useTodoStore } from '../../store/todoStore';
import { useAuthStore } from '../../store/authStore';
import { TodoCard } from './TodoCard';
import { CardModal } from './CardModal';
import { PinIcon } from './PinIcon';
import type { CardItem } from '../../types/todo';
import {
  DndContext,
  closestCorners,
  TouchSensor,
  MouseSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { formatThaiDate } from '../../utils/dateFormat';
import { SortableContext, rectSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { getAllTagsWithCounts, cardMatchesTag } from '../../utils/tagUtils';



export function TodoList() {
  const cards = useTodoStore((s) => s.cards);
  const isLoading = useTodoStore((s) => s.isLoading);
  const loadError = useTodoStore((s) => s.error);
  const initialize = useTodoStore((s) => s.initialize);
  const reorderCards = useTodoStore((s) => s.reorderCards);
  
  const [selectedCard, setSelectedCard] = useState<{ card: CardItem | null, isReadOnly?: boolean, autoFocusEmpty?: boolean } | undefined>(undefined);
  const currentUser = useAuthStore((s) => s.currentUser);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [isArchivedOpen, setIsArchivedOpen] = useState(false);

  const activeCards = useMemo(() => cards.filter(c => !c.isArchived), [cards]);
  const archivedCards = useMemo(() => cards.filter(c => c.isArchived), [cards]);

  const availableTags = useMemo(() => getAllTagsWithCounts(activeCards), [activeCards]);

  const filteredActiveCards = useMemo(() => {
    let result = activeCards;
    if (selectedTag) {
      result = result.filter(c => cardMatchesTag(c, selectedTag));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(card => {
        if (card.title && card.title.toLowerCase().includes(q)) return true;
        if (card.items && card.items.some(it => it.text.toLowerCase().includes(q))) return true;
        return false;
      });
    }
    return result;
  }, [activeCards, selectedTag, searchQuery]);

  const pinnedCards = useMemo(() => filteredActiveCards.filter(c => c.isPinned), [filteredActiveCards]);
  const otherCards = useMemo(() => filteredActiveCards.filter(c => !c.isPinned), [filteredActiveCards]);

  const filteredArchivedCards = useMemo(() => {
    let result = archivedCards;
    if (selectedTag) {
      result = result.filter(c => cardMatchesTag(c, selectedTag));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(card => {
        if (card.title && card.title.toLowerCase().includes(q)) return true;
        if (card.items && card.items.some(it => it.text.toLowerCase().includes(q))) return true;
        return false;
      });
    }
    return result;
  }, [archivedCards, selectedTag, searchQuery]);

  const sharedDates = useMemo(() => {
    const dates = new Set<string>();
    const byDateAndUser: Record<string, Set<string>> = {};
    
    cards.forEach(c => {
      const t = c.title.trim();
      if (!t) return;
      if (!byDateAndUser[t]) byDateAndUser[t] = new Set();
      
      if (c.assignee === 'most' || c.assignee === 'both') byDateAndUser[t].add('most');
      if (c.assignee === 'fern' || c.assignee === 'both') byDateAndUser[t].add('fern');
      
      if (byDateAndUser[t].has('most') && byDateAndUser[t].has('fern')) {
        dates.add(t);
      }
    });
    return dates;
  }, [cards]);

  const mouseSensor = useSensor(MouseSensor, {
    activationConstraint: { distance: 5 },
  });
  const touchSensor = useSensor(TouchSensor, {
    activationConstraint: { delay: 250, tolerance: 5 },
  });
  const sensors = useSensors(mouseSensor, touchSensor);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Check for Cmd+Z (Mac) or Ctrl+Z (Windows)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        const hasUndoState = useTodoStore.getState().undoPasteState !== null;
        if (hasUndoState) {
          e.preventDefault();
          useTodoStore.getState().undoPaste();
        }
      }
      
      // Check for Enter key to quick-add task for today
      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const isEditableTarget =
        (targetEl && (targetEl.tagName === 'INPUT' || targetEl.tagName === 'TEXTAREA' || targetEl.tagName === 'SELECT' || targetEl.isContentEditable)) ||
        (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT' || activeEl.isContentEditable));

      if (e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget) {
        // Prevent default only if we are actually handling it
        // Check if there is already a modal open
        if (document.querySelector('.backdrop-blur-sm')) return;

        e.preventDefault();
        
        const todayStr = formatThaiDate();
        const cards = useTodoStore.getState().cards;
        const todayCard = cards.find(c => c.title === todayStr);
        const currentUser = useAuthStore.getState().currentUser;
        
        if (todayCard) {
          const lockAge = todayCard.lockedAt ? Date.now() - new Date(todayCard.lockedAt).getTime() : 0;
          const isLockedByOther = todayCard.lockedBy && todayCard.lockedBy !== currentUser && lockAge < 15 * 60000;
          
          setSelectedCard({ card: todayCard, isReadOnly: !!isLockedByOther, autoFocusEmpty: !isLockedByOther });
        } else {
          setSelectedCard({ card: null, isReadOnly: false, autoFocusEmpty: true });
        }
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleCardClick = async (card: CardItem) => {
    // Check if locked by another user (and lock is less than 15 mins old)
    const lockAge = card.lockedAt ? Date.now() - new Date(card.lockedAt).getTime() : 0;
    const isLockedByOther = card.lockedBy && card.lockedBy !== currentUser && lockAge < 15 * 60000;

    if (isLockedByOther) {
      setSelectedCard({ card, isReadOnly: true });
    } else {
      // Acquire lock
      try {
        await useTodoStore.getState().updateCard(card.id, { 
          lockedBy: currentUser, 
          lockedAt: new Date().toISOString() 
        });
      } catch (e) {
        console.error('Failed to acquire lock', e);
        setSelectedCard({ card, isReadOnly: true });
        return;
      }
      setSelectedCard({ card, isReadOnly: false });
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    console.log('DRAG_END', { active: active?.id, over: over?.id });
    if (!over || active.id === over.id) return;

    const activeCard = cards.find(c => c.id === active.id);
    const overCard = cards.find(c => c.id === over.id);

    if (!activeCard || !overCard) return;

    // If moving to a different list (pin/unpin)
    if (activeCard.isPinned !== overCard.isPinned) {
      // Update the pin status immediately in the store
      await useTodoStore.getState().updateCard(activeCard.id, { isPinned: overCard.isPinned });
      
      // After updating pin status, the lists will recompute and we can just rely on the natural order,
      // or we can explicitly reorder if needed. For now, letting it snap to the end of the new list is fine,
      // but to be precise we should reorder all IDs.
      // A full cross-list reorder is complex, so simply changing pin status is an easy win for users.
      return;
    }

    const list = activeCard.isPinned ? pinnedCards : otherCards;
    const oldIndex = list.findIndex(c => c.id === active.id);
    const newIndex = list.findIndex(c => c.id === over.id);

    const reorderedList = arrayMove(list, oldIndex, newIndex);
    
    let finalOrderedIds: string[];
    if (activeCard.isPinned) {
      finalOrderedIds = [...reorderedList.map(c => c.id), ...otherCards.map(c => c.id)];
    } else {
      finalOrderedIds = [...pinnedCards.map(c => c.id), ...reorderedList.map(c => c.id)];
    }

    reorderCards(finalOrderedIds);
  };

  if (isLoading) {
    return (
      <div className="text-center p-10 mono">
        LOADING...
      </div>
    );
  }

  return (
    <div className="pb-24 max-w-210 mx-auto w-full box-border">
      {/* Search Bar */}
      <div className="mb-4">
        <div className="relative flex items-center w-full">
          <svg className="absolute left-3 text-[var(--muted-color)]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input
            type="text"
            placeholder="Search tasks or cards..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[var(--card-bg)] border-2 border-[var(--border-color)] rounded py-2 pl-10 pr-4 font-work-sans text-[0.95rem] focus:outline-none focus:border-[var(--text-color)] transition-colors"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 text-[var(--muted-color)] hover:text-[var(--icon-color)] bg-none border-none p-0 cursor-pointer flex items-center justify-center"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Tag Filter Chips Bar */}
      {availableTags.length > 0 && (
        <div className="mb-4 flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          <button
            type="button"
            onClick={() => setSelectedTag(null)}
            className={`px-2.5 py-1 text-[0.75rem] font-mono font-bold border-2 transition-all cursor-pointer shrink-0 uppercase ${
              !selectedTag
                ? 'bg-[var(--accent-color)] text-[var(--accent-contrast)] border-[var(--accent-color)]'
                : 'bg-[var(--card-bg)] text-[var(--fg-color)] border-[var(--border-color)] hover:bg-[var(--ghost-bg)]'
            }`}
          >
            ALL ({activeCards.length})
          </button>
          {availableTags.map(({ tag, count }) => {
            const isSelected = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(isSelected ? null : tag)}
                className={`px-2.5 py-1 text-[0.75rem] font-mono font-bold border-2 transition-all cursor-pointer shrink-0 ${
                  isSelected
                    ? 'bg-[var(--accent-color)] text-[var(--accent-contrast)] border-[var(--accent-color)]'
                    : 'bg-[var(--card-bg)] text-[var(--fg-color)] border-[var(--border-color)] hover:bg-[var(--ghost-bg)]'
                }`}
              >
                {tag} ({count})
              </button>
            );
          })}
        </div>
      )}

      {loadError && (
        <div className="mb-4 p-3 border-2 border-[var(--error-border)] bg-[var(--error-bg)] text-[var(--error-text)] flex items-center justify-between gap-3">
          <span className="mono text-[0.8rem]">Could not load the latest tasks: {loadError}</span>
          <button
            type="button"
            onClick={() => initialize()}
            className="shrink-0 border-2 border-[var(--error-border)] px-3 py-1 font-bold mono text-[0.75rem]"
          >
            RETRY
          </button>
        </div>
      )}

      <DndContext 
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragEnd={handleDragEnd}
      >
      
      {/* PINNED SECTION */}
      {pinnedCards.length > 0 && (
        <div className="mb-7">
          <h2 
            style={{ fontFamily: '"Archivo Black", sans-serif', fontSize: '1rem', margin: '0 0 12px 0', padding: '0 4px', textTransform: 'uppercase' }}
            className="flex items-center gap-1.5"
          >
            <PinIcon isPinned size={14} /> Pinned
          </h2>
          <SortableContext items={pinnedCards.map(c => c.id)} strategy={rectSortingStrategy}>
            <div className="columns-[280px] gap-3 w-full">
              {pinnedCards.map((card) => (
                <TodoCard
                  key={card.id}
                  card={card}
                  onClick={() => handleCardClick(card)}
                  isSharedDate={sharedDates.has(card.title.trim())}
                  searchQuery={searchQuery}
                />
              ))}
            </div>
          </SortableContext>
        </div>
      )}

      {/* OTHERS SECTION */}
      {otherCards.length > 0 && (
        <div>
          {pinnedCards.length > 0 && (
            <h2 style={{ fontFamily: '"Archivo Black", sans-serif', fontSize: '1rem', margin: '0 0 12px 0', padding: '0 4px', textTransform: 'uppercase' }}>
              Other Tasks
            </h2>
          )}
          <SortableContext items={otherCards.map(c => c.id)} strategy={rectSortingStrategy}>
            <div className="columns-[280px] gap-3 w-full">
              {otherCards.map((card) => (
                <TodoCard
                  key={card.id}
                  card={card}
                  onClick={() => handleCardClick(card)}
                  isSharedDate={sharedDates.has(card.title.trim())}
                  searchQuery={searchQuery}
                />
              ))}
            </div>
          </SortableContext>
        </div>
      )}

      {activeCards.length === 0 && archivedCards.length === 0 && (
        <div className="text-center py-15 px-5 text-[var(--muted-color)] font-work-sans">
          <div className="text-[3rem] mb-4">📝</div>
          No tasks found. Click the + button to create one.
        </div>
      )}

      {activeCards.length === 0 && archivedCards.length > 0 && !searchQuery && !selectedTag && (
        <div className="text-center py-10 px-5 text-[var(--muted-color)] font-work-sans">
          <div className="text-[2.5rem] mb-2">📦</div>
          All tasks are archived. View them below or click + to create a new task.
        </div>
      )}

      {activeCards.length > 0 && filteredActiveCards.length === 0 && (searchQuery || selectedTag) && (
        <div className="text-center py-10 px-5 text-[var(--muted-color)] font-mono text-[0.85rem]">
          No active tasks match your filter.
        </div>
      )}

      {/* ARCHIVED SECTION */}
      {archivedCards.length > 0 && (
        <div className="mt-12 pt-6 border-t-2 border-dashed border-[var(--border-color)] opacity-90">
          <button
            type="button"
            onClick={() => setIsArchivedOpen(prev => !prev)}
            className="w-full flex items-center justify-between py-2 px-3 bg-[var(--card-bg)] border-2 border-[var(--border-color)] cursor-pointer text-left font-mono font-bold text-[0.85rem] tracking-[0.05em] uppercase hover:bg-[rgba(0,0,0,0.03)] transition-colors"
          >
            <span className="flex items-center gap-2">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={`transition-transform duration-200 ${isArchivedOpen ? 'rotate-90' : ''}`}
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
              ARCHIVED CARDS ({filteredArchivedCards.length})
            </span>
            <span className="text-[0.75rem] opacity-70">
              {isArchivedOpen ? 'HIDE' : 'SHOW'}
            </span>
          </button>

          {isArchivedOpen && (
            <div className="mt-4">
              {filteredArchivedCards.length === 0 ? (
                <div className="text-center py-6 text-[0.85rem] font-mono text-[#777]">
                  No archived cards match your filter
                </div>
              ) : (
                <div className="columns-[280px] gap-3 w-full opacity-80 hover:opacity-100 transition-opacity">
                  {filteredArchivedCards.map((card) => (
                    <TodoCard
                      key={card.id}
                      card={card}
                      onClick={() => handleCardClick(card)}
                      isSharedDate={sharedDates.has(card.title.trim())}
                      searchQuery={searchQuery}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating Action Button */}
      <button
        onClick={() => setSelectedCard({ card: null, isReadOnly: false })} // null means create new
        className="fixed bottom-6 right-6 w-14 h-14 !rounded-full bg-[var(--accent-color)] text-[var(--accent-contrast)] border-none text-[2rem] flex items-center justify-center cursor-pointer shadow-[0_4px_12px_rgba(0,0,0,0.3)] z-30 transition-transform hover:scale-105 active:scale-95"
        title="Add new task"
      >
        +
      </button>

      {/* Card Modal */}
      {selectedCard !== undefined && (
        <CardModal
          card={selectedCard?.card}
          isReadOnly={selectedCard?.isReadOnly}
          autoFocusEmpty={selectedCard?.autoFocusEmpty}
          onClose={async () => {
            // Release lock if we had one
            if (selectedCard?.card?.id && !selectedCard.isReadOnly) {
              try {
                await useTodoStore.getState().updateCard(selectedCard.card.id, { 
                  lockedBy: null, 
                  lockedAt: null 
                });
              } catch (e) {
                console.error('Failed to release lock', e);
              }
            }
            setSelectedCard(undefined);
          }}
        />
      )}
    </DndContext>
    </div>
  );
}
