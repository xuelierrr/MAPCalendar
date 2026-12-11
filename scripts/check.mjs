import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source = fs.readFileSync('main.js', 'utf8');
new vm.Script(source, {filename:'main.js'});
const html = Buffer.from(source.match(/const CALENDAR_HTML_BASE64 = '([^']+)'/)[1], 'base64').toString();
let count = 0;
for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) { new vm.Script(match[1]); count++; }
assert(count >= 4);
assert(!/<script\b[^>]*\bsrc=/i.test(html), 'External script');
assert(!html.includes('<!-- SYNC_CLIENT -->'));
assert(!fs.readFileSync('styles.css','utf8').includes('!important'));
console.log(`Bundle and ${count} embedded scripts parse successfully.`);
