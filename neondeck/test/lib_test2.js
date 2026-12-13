// Library: subfolders, extras skipped, posters/genres/scores from the cache, Letterboxd
process.env.HOME = '/tmp/neontest';
const fs = require('fs');
fs.mkdirSync('/tmp/neontest/.neondeck', { recursive: true });
fs.writeFileSync('/tmp/neontest/.neondeck/meta.json', JSON.stringify({
  'movie:dune part two:2024': { src: 'itunes', poster: null, genres: ['Sci-Fi & Fantasy'], score: 8.2 },
  'movie:arrival:2016': { src: 'itunes', genres: ['Sci-Fi & Fantasy', 'Drama'], score: 7.6 },
  'movie:alien romulus:2024': { src: 'itunes', genres: ['Horror'], score: 7.1 },
  'show:severance:': { src: 'itunes', genres: ['Drama'], score: 8.4 },
}));
const P = require('../com.sparklesum.neondeck.sdPlugin/bin/plugin.js');
P.S.library = '/tmp/lib';
const l = P.S && require('../com.sparklesum.neondeck.sdPlugin/bin/couch.js');
setTimeout(async () => { require('child_process').spawn('python3', [__dirname + '/lib_shot.py'], { stdio: 'inherit' }).on('exit', () => process.exit()); return;
  const http = require('http');
  const lib = await new Promise(r => http.get({ host: '127.0.0.1', port: 7790, path: '/api/library', headers: { Host: '127.0.0.1:7790' } }, s => { let d = ''; s.on('data', c => d += c); s.on('end', () => r(JSON.parse(d))); }));
  console.log('films:', lib.movies.map(m => m.title + (m.score ? ' ' + m.score : '')).join(', '));
  console.log('series:', lib.shows.map(m => m.title + ' (' + m.episodes.length + ')').join(', '));
  console.log('genres:', lib.genres.join(', '), '| top:', lib.top.map(t => t.title).join(', '));
  process.exit();
}, 800);
