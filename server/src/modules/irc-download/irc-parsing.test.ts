import { describe, expect, it } from 'vitest';

import { isServiceNotice, rateLimitWait, searchVariants } from './irc-download.service';
import { dccHost, parseCtcp, parseDccSend, parseLine, safeFilename, stripFormatting } from './irc-proto';
import { rankResults, unsure } from './irc-rank';
import { bookExt, parseResults, sizeBytes } from './irc-results';

describe('irc-proto', () => {
  it('parses prefixes, params and the trailing param', () => {
    expect(parseLine(':Bot!b@host PRIVMSG me :hello there\r\n')).toEqual({
      prefix: 'Bot!b@host',
      nick: 'Bot',
      command: 'PRIVMSG',
      params: ['me', 'hello there'],
    });
    expect(parseLine('PING :abc')?.params).toEqual(['abc']);
    expect(parseLine('')).toBeNull();
  });

  it('reads CTCP and DCC SEND offers, quoted or not', () => {
    expect(parseCtcp('\x01VERSION\x01')).toEqual({ command: 'VERSION', args: '' });
    const offer = parseDccSend('SEND "Author - Title.epub" 2130706433 5000 1234');
    expect(offer).toMatchObject({ filename: 'Author - Title.epub', host: '127.0.0.1', port: 5000, size: 1234, passive: false });
    expect(parseDccSend('SEND results.txt.zip 2130706433 6000 99')).toMatchObject({ filename: 'results.txt.zip', size: 99 });
    expect(parseDccSend('SEND file.epub 2130706433 0 99 7')?.passive).toBe(true);
    expect(parseDccSend('CHAT chat 1 2')).toBeNull();
    expect(dccHost('0')).toBeNull();
  });

  it('strips colours and makes remote names safe', () => {
    expect(stripFormatting('\x0304,01red\x03 \x02bold\x02')).toBe('red bold');
    expect(safeFilename('../../etc/pass"wd')).toBe('pass_wd');
    expect(safeFilename('...')).toBe('download');
  });
});

describe('irc-results', () => {
  it('parses result lines and sizes', () => {
    const results = parseResults(
      [
        'Search results for mistborn',
        '!BotA Brandon Sanderson - Mistborn.epub  ::INFO:: 1.2MB',
        '!BotA Brandon Sanderson - Mistborn.epub  ::INFO:: 1.2MB',
        '!BotB Sanderson - Mistborn.mobi.zip ::INFO:: 900KB',
      ].join('\n'),
    );
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ bot: 'BotA', request: '!BotA Brandon Sanderson - Mistborn.epub', ext: 'epub', size: '1.2MB' });
    expect(bookExt(results[1]!)).toBe('mobi');
    expect(sizeBytes('1.5MB')).toBe(1572864);
    expect(sizeBytes(null)).toBeNull();
  });
});

describe('irc-rank', () => {
  it('prefers the preferred format and warns about samples and offline bots', () => {
    const results = parseResults(
      [
        '!BotA Brandon Sanderson - Mistborn.pdf ::INFO:: 2MB',
        '!BotB Brandon Sanderson - Mistborn.epub ::INFO:: 1MB',
        '!BotC Brandon Sanderson - Mistborn (sample).epub ::INFO:: 1MB',
      ].join('\n'),
    );
    const ranking = rankResults(results, { query: 'sanderson mistborn', prefs: ['epub', 'pdf'], online: (bot) => bot !== 'BotA' });
    expect(ranking[0]![0]).toBe(1);
    expect(unsure(ranking[0]![1])).toBe(false);
    const sample = ranking.find(([i]) => i === 2)![1];
    expect(sample.warn.join(' ')).toContain('sample');
    expect(ranking.find(([i]) => i === 0)![1].warn).toContain('bot is not in the channel');
  });

  it('drops results the book match rejects', () => {
    const results = parseResults('!A Other Book.epub ::INFO:: 1MB\n!B Mistborn.epub ::INFO:: 1MB');
    const ranking = rankResults(results, { query: 'x', prefs: ['epub'], book: { title: 'Mistborn', matchOf: (e) => (e.bot === 'B' ? 10 : null) } });
    expect(ranking.map(([i]) => i)).toEqual([1]);
  });
});

describe('irc-download helpers', () => {
  it('reads rate limit waits', () => {
    expect(rateLimitWait('please wait 15 seconds between searches')).toBe(16);
    expect(rateLimitWait('search flood! 5 minute ignore')).toBe(300);
    expect(rateLimitWait('your search is being processed')).toBeNull();
  });

  it('knows service notices', () => {
    expect(isServiceNotice('ChanServ', 'Welcome to #ebooks')).toBe(true);
    expect(isServiceNotice('irc.example.net', 'hi')).toBe(true);
    expect(isServiceNotice('Search', 'Your search returned no matches')).toBe(false);
  });

  it('builds other wordings from the book', () => {
    expect(
      searchVariants('Brandon Sanderson Mistborn The Final Empire', { title: 'Mistborn: The Final Empire', authors: ['Brandon Sanderson'] }),
    ).toEqual(['Sanderson Mistborn', 'Mistborn']);
    expect(searchVariants('anything')).toEqual([]);
  });
});
