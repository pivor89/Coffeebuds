const test = require('node:test');
const assert = require('node:assert');
const { topicsMatch, findRecipients } = require('../src/matching');

test('similar topics match', () => {
  for (const [a, b] of [['AI', 'AI tools'], ['ai', 'AI Tools for beginners'], ['cookie', 'Baking cookies'], ['Spanish', 'Spanish conversation'], ['Guitar', 'guitar lessons'], ['web design', 'Design']]) assert.ok(topicsMatch(a, b), `${a} ~ ${b}`);
});

test('unrelated or too-short topics do not loosely match', () => {
  for (const [a, b] of [['Java', 'JavaScript'], ['C', 'C++'], ['Art', 'Startups'], ['tips', 'Photography tips'], ['UX', 'UI'], ['Photography', 'Photo editing']]) assert.ok(!topicsMatch(a, b), `${a} !~ ${b}`);
});

test('findRecipients uses forgiving topic matching with opposite roles', () => {
  const shop = { lat: 45.52, lng: -122.68 };
  const users = [
    { id: 1, lat: 45.52, lng: -122.68, topics: [{ topic: 'ai', role: 'learn' }] },
    { id: 2, lat: 45.53, lng: -122.67, topics: [{ topic: 'ai', role: 'teach' }] },
    { id: 3, lat: 45.53, lng: -122.67, topics: [{ topic: 'javascript', role: 'teach' }] },
  ];
  const r = findRecipients(users, shop, { creatorId: 9, role: 'teach', topic: 'AI tools' });
  assert.deepStrictEqual(r.map((x) => x.userId), [1]);
  const r2 = findRecipients(users, shop, { creatorId: 9, role: 'learn', topic: 'Java' });
  assert.deepStrictEqual(r2.map((x) => x.userId), []);
});
