/**
 * Public-domain texts for the quotes shown in setup. Every quote is a sentence taken from one of these texts by a
 * program, so its wording is the text's own and its source can be checked by opening the link.
 *
 * Each entry: where the text comes from, who wrote it, and why it is free to use (the author died before 1930 and the
 * translation, where there is one, was published before 1930, so both are in the public domain in India and the USA).
 */
export const SOURCES = [
  { id: 43855, key: "wayToWealth", title: "The Way to Wealth", author: "Benjamin Franklin", year: 1758 },
  { id: 148, key: "franklin", title: "The Autobiography of Benjamin Franklin", author: "Benjamin Franklin", year: 1791 },
  { id: 575, key: "bacon", title: "Essays, Civil and Moral", author: "Francis Bacon", year: 1625 },
  { id: 2680, key: "meditations", title: "Meditations (tr. Meric Casaubon, 1634)", author: "Marcus Aurelius", year: 180 },
  { id: 45109, key: "enchiridion", title: "The Enchiridion (tr. Thomas Wentworth Higginson, 1890)", author: "Epictetus", year: 125 },
  { id: 3330, key: "analects", title: "The Analects (tr. James Legge, 1861)", author: "Confucius", year: -479 },
  { id: 6519, key: "kabir", title: "Songs of Kabir (tr. Rabindranath Tagore, 1915)", author: "Kabir", year: 1500 },
  { id: 7164, key: "gitanjali", title: "Gitanjali", author: "Rabindranath Tagore", year: 1912 },
  { id: 205, key: "walden", title: "Walden", author: "Henry David Thoreau", year: 1854 },
  { id: 935, key: "selfHelp", title: "Self-Help", author: "Samuel Smiles", year: 1859 },
  { id: 3300, key: "wealthOfNations", title: "The Wealth of Nations", author: "Adam Smith", year: 1776 },
  { id: 21, key: "aesop", title: "Aesop's Fables (tr. George Fyler Townsend, 1867)", author: "Aesop", year: -560 },
  { id: 10, key: "proverbs", title: "Proverbs, King James Version", author: "Proverbs", year: 1611 },
  { id: 2944, key: "emerson", title: "Essays: First Series", author: "Ralph Waldo Emerson", year: 1841 },
  { id: 3600, key: "montaigne", title: "Essays (tr. Charles Cotton, 1685)", author: "Michel de Montaigne", year: 1580 },
];

export const gutenbergUrl = (id) => `https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`;
export const gutenbergPage = (id) => `https://www.gutenberg.org/ebooks/${id}`;
