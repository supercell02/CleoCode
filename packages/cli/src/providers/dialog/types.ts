import type { ReactNode } from 'react';

export type DialogConfig = {
    title: string;
    children: ReactNode;
    /** Preferred width in columns (default 60); capped by the terminal. */
    width?: number;
}

