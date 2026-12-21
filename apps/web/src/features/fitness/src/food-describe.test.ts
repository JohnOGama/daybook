import { expect, it } from 'vitest';
import { parseDescription } from './food-describe';

it('splits a description into foods with their amounts', () => {
  expect(parseDescription('350g chicken breast, 250g oatmeal')).toEqual([
    { text: '350g chicken breast', quantity: 350, unit: 'g', search: 'chicken breast' },
    { text: '250g oatmeal', quantity: 250, unit: 'g', search: 'oatmeal' },
  ]);
});

it('reads units, decimal commas, "of", amounts at the end and "and"', () => {
  expect(parseDescription('1,5 kg of rice\nbanana 120 grams and 2 eggs; 8 oz steak')).toEqual([
    { text: '1,5 kg of rice', quantity: 1.5, unit: 'kg', search: 'rice' },
    { text: 'banana 120 grams', quantity: 120, unit: 'g', search: 'banana' },
    { text: '2 eggs', quantity: 2, unit: null, search: 'egg' },
    { text: '8 oz steak', quantity: 8, unit: 'oz', search: 'steak' },
  ]);
});

it('keeps a unit-like start of a word in the name, and foods without an amount', () => {
  expect(parseDescription('2 gala apples, mac and cheese, ,')).toEqual([
    { text: '2 gala apples', quantity: 2, unit: null, search: 'gala apple' },
    { text: 'mac and cheese', quantity: null, unit: null, search: 'mac and cheese' },
  ]);
});
