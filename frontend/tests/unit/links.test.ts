// PATH: tests/unit/links.test.ts | REQ-ID: TERAPIA-LINKS-T1
// Linki w czacie + rozpoznanie filmu YouTube (11.12). Adresy filmów zmyślone poza jednym publicznym przykładem formatu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeHttpUrl, splitLinks, youtubeId, youtubeLinks, youtubeThumb } from '../../src/services/links.ts';

const ID = 'QaKFYdjpZLk';

test('YouTube POS: youtu.be, watch, shorts, embed, live, m., music., parametry ?is= ?si= &t=', () => {
  for (const u of [
    `https://youtu.be/${ID}?is=fP3Ti6jp6VvuNOiw`,
    `https://youtu.be/${ID}?si=abc123`,
    `https://youtu.be/${ID}`,
    `http://youtu.be/${ID}/`,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?feature=share&v=${ID}&t=42s`,
    `https://m.youtube.com/watch?v=${ID}&list=PL1`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/shorts/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}?start=10`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://WWW.YOUTUBE.COM/watch?v=${ID}`,
  ]) assert.equal(youtubeId(u), ID, u);
});

test('YouTube NEG: zły id, obca domena, kanał, wstrzyknięcie, inny protokół', () => {
  for (const u of [
    'https://youtu.be/abc',                                  // za krótki
    `https://youtu.be/${ID}x`,                               // za długi
    'https://www.youtube.com/watch?v=QaKFYdjpZL"><img',      // wstrzyknięcie
    'https://www.youtube.com/watch?v=QaKFYdjpZL%3Cb',        // %3C po odkodowaniu = '<'
    `https://youtube.com.evil.example/watch?v=${ID}`,         // obca domena
    `https://notyoutube.com/watch?v=${ID}`,
    `https://evil.example/?u=https://youtu.be/${ID}`,
    'https://www.youtube.com/@kanal',
    'https://www.youtube.com/playlist?list=PL123',
    `javascript:alert(1)//youtu.be/${ID}`,
    `ftp://youtu.be/${ID}`,
    'nie adres',
    '',
  ]) assert.equal(youtubeId(u), null, u);
});

test('miniatura tylko z i.ytimg.com', () => {
  assert.equal(youtubeThumb(ID), `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
});

test('splitLinks: zwykły tekst bez linku zostaje jednym kawałkiem', () => {
  assert.deepEqual(splitLinks('Dzień dobry, do zobaczenia w czwartek.'), [{ kind: 'text', text: 'Dzień dobry, do zobaczenia w czwartek.' }]);
  assert.deepEqual(splitLinks(''), []);
  assert.deepEqual(youtubeLinks('Bez linku. youtube to tylko słowo, youtu.be też.'), []);
});

test('splitLinks: link w zdaniu, kropka i nawias na końcu nie należą do adresu, sklejenie = wejście', () => {
  const body = `Zobaczcie (https://youtu.be/${ID}?is=fP3Ti6jp6VvuNOiw). I www.example.org/a_(b), koniec!`;
  const parts = splitLinks(body);
  assert.equal(parts.map(p => p.text).join(''), body);
  const links = parts.filter(p => p.kind === 'link');
  assert.deepEqual(links.map(p => p.text), [`https://youtu.be/${ID}?is=fP3Ti6jp6VvuNOiw`, 'www.example.org/a_(b)']);
  assert.equal(links[1].kind === 'link' && links[1].url, 'https://www.example.org/a_(b)');
});

test('splitLinks: javascript: i data: nie są linkami', () => {
  for (const body of ['javascript:alert(1)', 'data:text/html,<b>x</b>', '<script>alert(1)</script>']) {
    assert.ok(splitLinks(body).every(p => p.kind === 'text'), body);
  }
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
});

test('youtubeLinks: kilka formatów w jednej wiadomości, bez powtórzeń, limit', () => {
  const b = `a https://youtu.be/${ID} b https://www.youtube.com/watch?v=${ID}&t=5 c https://youtube.com/shorts/AAAAAAAAAAA d https://example.org`;
  assert.deepEqual(youtubeLinks(b).map(v => v.id), [ID, 'AAAAAAAAAAA']);
  const many = ['AAAAAAAAAA1', 'AAAAAAAAAA2', 'AAAAAAAAAA3', 'AAAAAAAAAA4'].map(i => `https://youtu.be/${i}`).join(' ');
  assert.equal(youtubeLinks(many).length, 3);
});
