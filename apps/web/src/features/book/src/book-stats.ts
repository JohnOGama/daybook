import type { JSONContent } from '@tiptap/react';
import { plainText } from '@/shared/utils/plain-text';

const WORDS_PER_MINUTE = 250;

export const wordCount = (content: JSONContent | null) =>
  content ? plainText(content).split(/\s+/).filter(Boolean).length : 0;

export const formatWords = (words: number) => `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`;

export const readingTime = (words: number) => `${Math.max(1, Math.round(words / WORDS_PER_MINUTE))} min read`;

export const chapterTitle = ({ title }: { title: string }) => title.trim() || 'Untitled chapter';
