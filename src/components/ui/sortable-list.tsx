"use client";

// Central sortable list (dnd-kit): the ONE drag-reorder implementation
// sitewide. Callers keep their exact row markup via render prop and
// spread handleProps on their existing drag handle.
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";

export interface SortableRowProps {
  ref: Ref<HTMLElement>;
  style: CSSProperties;
  handleProps: HTMLAttributes<HTMLElement>;
  isDragging: boolean;
}

function SortableItem({
  id,
  children,
}: {
  id: string;
  children: (props: SortableRowProps) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <>
      {children({
        ref: setNodeRef,
        style: {
          transform: transform
            ? `translate3d(${transform.x}px, ${transform.y}px, 0) scaleX(${transform.scaleX}) scaleY(${transform.scaleY})`
            : undefined,
          transition,
        },
        handleProps: { ...attributes, ...listeners },
        isDragging,
      })}
    </>
  );
}

export function SortableList<T extends { id: string }>({
  items,
  onReorder,
  className,
  children,
}: {
  items: readonly T[];
  onReorder: (next: T[]) => void;
  className?: string;
  children: (item: T, index: number, props: SortableRowProps) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = items.findIndex((item) => item.id === active.id);
    const to = items.findIndex((item) => item.id === over.id);
    if (from < 0 || to < 0) return;
    onReorder(arrayMove([...items], from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <ul className={className}>
          {items.map((item, index) => (
            <SortableItem key={item.id} id={item.id}>
              {(props) => children(item, index, props)}
            </SortableItem>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
