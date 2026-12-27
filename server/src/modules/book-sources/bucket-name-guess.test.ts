import { guessFromName, mayBeSameTitle, splitAuthors, workIdOf } from './bucket-name-guess';

const guess = (title: string, authors: string[], seriesName: string | null = null, seriesIndex: string | null = null) => ({
  title,
  authors,
  seriesName,
  seriesIndex,
});

describe('guessFromName', () => {
  it.each([
    ['in/Frank Herbert - Dune (retail) (epub).epub', guess('Dune', ['Frank Herbert'])],
    ['in/Frank Herbert - Dune.kepub.epub', guess('Dune', ['Frank Herbert'])],
    ['in/Brandon Sanderson - Mistborn 01 - The Final Empire (v5.0).mobi', guess('The Final Empire', ['Brandon Sanderson'], 'Mistborn', '1')],
    ['in/Sanderson, Brandon - [Mistborn 03.5] - Secret History.epub', guess('Secret History', ['Brandon Sanderson'], 'Mistborn', '3.5')],
    ['in/Martha_Wells_-_All_Systems_Red.pdf', guess('All Systems Red', ['Martha Wells'])],
    ['in/Terry Pratchett & Neil Gaiman - Good Omens.epub', guess('Good Omens', ['Terry Pratchett', 'Neil Gaiman'])],
    ['Calibre/Susanna Clarke/Piranesi (12)/Piranesi - Susanna Clarke.epub', guess('Piranesi', ['Susanna Clarke'])],
    ['in/Emma by Jane Austen.epub', guess('Emma', ['Jane Austen'])],
    ['in/Stand by Me.epub', guess('Stand by Me', [])],
    ['Beowulf.epub', guess('Beowulf', [])],
    ['in/(2019).pdf', guess('(2019)', [])],
  ])('%s', (key, expected) => {
    expect(guessFromName(key)).toEqual(expected);
  });

  it('puts the author on the right side when the folder or other files name them', () => {
    const wanted = guess('Dune', ['Frank Herbert']);
    expect(guessFromName('Frank Herbert/Dune - Frank Herbert.pdf')).toEqual(wanted);
    expect(guessFromName('in/Dune - Herbert, Frank.pdf', new Set(['frank herbert']))).toEqual(wanted);
  });
});

it('splits authors', () => {
  expect(splitAuthors('Le Guin, Ursula K.')).toEqual(['Ursula K. Le Guin']);
  expect(splitAuthors('Ilona Andrews, Jeaniene Frost')).toEqual(['Ilona Andrews', 'Jeaniene Frost']);
});

describe('workIdOf', () => {
  it('is the same for the ways one book is written', () => {
    expect(workIdOf('The Left Hand of Darkness', ['Ursula K. Le Guin'])).toBe(workIdOf('the left hand of darkness!', ['Guin, Ursula Le']));
  });

  it('keeps titles apart that have no Latin letters', () => {
    expect(workIdOf('பொன்னியின் செல்வன் 1', ['கல்கி'])).not.toBe(workIdOf('சிவகாமியின் சபதம் 1', ['கல்கி']));
    expect(workIdOf('!!!', [])).not.toBe(workIdOf('???', []));
  });
});

it.each([
  ['Dune', 'Dune: A Novel', true],
  ['The Final Empire', 'Mistborn: The Final Empire', true],
  ['Dune', 'Dune Messiah', false],
  ['Star Wars: Heir to the Empire', 'Star Wars: Dark Force Rising', false],
])('%s may be %s: %s', (a, b, expected) => {
  expect(mayBeSameTitle(a, b)).toBe(expected);
});
