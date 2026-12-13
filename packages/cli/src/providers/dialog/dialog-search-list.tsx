import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { TextAttributes, type InputRenderable, type ScrollBoxRenderable } from '@opentui/core';
import { useKeyboard} from '@opentui/react';
import { useKeyboardLayer } from '../keyboard-layer';
import { useTheme } from '../../providers/theme';

const MAX_VISIBLE_ITEMS = 6;

type DialogSearchListProps<T> = {
    items: T[];
    onSelect: (item: T) => void;
    onHighlight?: (item: T) => void;
    filterFn: (item: T, query: string) => boolean;
    renderItem: (item: T, isSelected: boolean) => ReactNode;
    getKey: (item: T) => string;
    placeholder?: string;
    emptyText?: ReactNode;
    /** Row selected when the list opens (e.g. the current choice). */
    initialSelectedIndex?: number;
    /** Items shown only while the user is searching (hidden for an empty query). */
    searchOnly?: (item: T) => boolean;
};

export function DialogSearchList<T>({
    items,
    onSelect,
    onHighlight,
    filterFn,
    renderItem,
    getKey,
    placeholder="Search...",
    emptyText="No results found",
    initialSelectedIndex = 0,
    searchOnly,
}: DialogSearchListProps<T>) {
    const [selectedIndex, setSelectedIndex] = useState(initialSelectedIndex);
    const [searchValue, setSearchValue] = useState('');
    const inputRef = useRef<InputRenderable>(null);
    const scrollBoxRef = useRef<ScrollBoxRenderable>(null);
    const { isTopLayer } = useKeyboardLayer();
    const {colors} = useTheme();

    // Keep a preselected row in view when it is below the first screen.
    useEffect(() => {
        if (initialSelectedIndex >= MAX_VISIBLE_ITEMS) {
            scrollBoxRef.current?.scrollTo(initialSelectedIndex - MAX_VISIBLE_ITEMS + 1);
        }
        // Mount only: later moves are handled by the arrow keys.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleContentChange = useCallback(()=>{
        const text = inputRef.current?.value ?? "";
        setSearchValue(text);
        setSelectedIndex(0);

        const scrollbox = scrollBoxRef.current;
        if (scrollbox){
            scrollbox.scrollTo(0);
        }
    }, []);

    const filtered = searchValue
    ? items.filter((item) => filterFn(item, searchValue))
    : searchOnly
      ? items.filter((item) => !searchOnly(item))
      : items;

    const visibleHeight = Math.min(filtered.length, MAX_VISIBLE_ITEMS);

    useKeyboard((key) =>{
        if(!isTopLayer("dialog")) return;

        if (key.name === "return" || key.name === "enter"){
            const item = filtered[selectedIndex];
            if (item){
                onSelect(item);
            }
        }else if (key.name === "up"){
            setSelectedIndex((i) => {
                const newIndex = Math.max(0, i - 1);
                const sb = scrollBoxRef.current;
                if (sb && newIndex < sb.scrollTop){
                    sb.scrollTo(newIndex);
                }
                const item = filtered[newIndex];
                if (item && onHighlight) onHighlight(item);
                return newIndex;
            });
        }else if (key.name === "down"){
            setSelectedIndex((i) => {
                const newIndex = Math.min(filtered.length - 1, i + 1);
                const sb = scrollBoxRef.current;
                if(sb){
                    const viewportHeight = sb.viewport.height;
                    const visibleEnd = sb.scrollTop + viewportHeight - 1;
                    if (newIndex > visibleEnd){
                        sb.scrollTo(newIndex - viewportHeight + 1);
                    }
                }
                const item = filtered[newIndex];
                if (item && onHighlight) onHighlight(item);
                return newIndex;
            });
        }
    });
    return (
        <box flexDirection="column" gap={1}>
            <input
                ref={inputRef}
                placeholder={placeholder}
                focused
                onContentChange={handleContentChange}
            />
            {filtered.length === 0 ? (
                typeof emptyText === "string" || typeof emptyText === "number" ? (
                    <text attributes={TextAttributes.DIM}>{emptyText}</text>
                ) : (
                    emptyText
                )
            ) : (
                <scrollbox ref={scrollBoxRef} height={visibleHeight}>
                    {filtered.map((item, i) => {
                        const isSelected = i === selectedIndex;
                        return (
                            <box 
                            key={getKey(item)}
                            flexDirection="row"
                            height={1}
                            overflow="hidden"
                            backgroundColor={isSelected ? colors.selection : undefined}
                            onMouseMove={() => {
                                setSelectedIndex(i);
                                if (onHighlight) onHighlight(item);
                            }}
                            onMouseDown={() => {
                                onSelect(item);
                            }}
                            >
                                {renderItem(item, isSelected)}
                            </box>
                        )
                    })}
                </scrollbox>
            )}
        </box>
    );
};
