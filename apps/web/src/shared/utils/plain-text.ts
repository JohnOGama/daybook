import type { JSONContent } from '@tiptap/react';

// A rich-text document as plain text: text runs joined, blocks separated by a space.
export function plainText(node: JSONContent): string {
  if (node.type === 'hardBreak') return ' ';
  if (node.text !== undefined) return node.text;
  const children = node.content ?? [];
  const holdsText = children.some((child) => child.text !== undefined);
  return children.map(plainText).join(holdsText ? '' : ' ');
}
