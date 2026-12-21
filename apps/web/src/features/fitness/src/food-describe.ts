import { parseAmount } from './fitness-format';

// One food out of a typed description such as "350g chicken breast, 250g oatmeal".
// `unit` is a weight unit from WEIGHT_UNITS, or null when none was typed; `search` is what to look the food up by.
export type DescribedFood = { text: string; quantity: number | null; unit: string | null; search: string };

const UNITS: Record<string, string> = {
  g: 'g',
  gr: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
};
const UNIT = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .join('|');
const NUMBER = String.raw`\d+(?:[.,]\d+)?`;
const AMOUNT_FIRST = new RegExp(String.raw`^(${NUMBER})\s*(${UNIT})?\b\.?\s*(?:of\s+)?(.+)$`, 'i');
const AMOUNT_LAST = new RegExp(String.raw`^(.+?)\s*[-:]?\s+(${NUMBER})\s*(${UNIT})?\.?$`, 'i');

// Commas split foods unless they sit between digits (1,5 kg); "and" or "+" split only before an amount.
const SEPARATOR = /(?<!\d),|,(?!\d)|;|\n|\s+(?:and|\+)\s+(?=\d)/i;

// Search needs every word in the name, so plurals are made singular: "eggs" finds "Egg, whole".
const searchFor = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\d\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
    .join(' ');

function describe(text: string): DescribedFood {
  const first = text.match(AMOUNT_FIRST);
  const last = first ? null : text.match(AMOUNT_LAST);
  const [quantity, unit, name] = first ? [first[1], first[2], first[3]] : last ? [last[2], last[3], last[1]] : [null, undefined, text];
  return { text, quantity: quantity === null ? null : parseAmount(quantity), unit: unit ? UNITS[unit.toLowerCase()] : null, search: searchFor(name) };
}

export const parseDescription = (text: string): DescribedFood[] =>
  text
    .split(SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean)
    .map(describe)
    .filter(({ search }) => search !== '');
