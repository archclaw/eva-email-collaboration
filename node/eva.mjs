import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './ledger.mjs';

const usage = `node node/eva.mjs init <own-email> | card | trust < peer.json
  pack <peer-email> <YYYY-MM-DDTHH:MM:SSZ> < message.txt
  receive <verified-peer-email> < envelope.txt
  ack <received-note-id> | export <outgoing-id> | forget <outgoing-id> | audit`;
const [cmd,...args] = process.argv.slice(2);
const counts = new Map(Object.entries({
  init:1, card:0, trust:0, pack:2, receive:1, ack:1, export:1, forget:1, audit:0
}));
const input = () => readFileSync(0,'utf8');
const print = data => console.log(JSON.stringify(data));
function output({id,wire}) {
  console.error('Outgoing ID:',id);
  console.log(wire);
}
function timestamp(value) {
  const millis = Date.parse(value);
  if (!Number.isFinite(millis) || new Date(millis).toISOString().replace('.000Z','Z') !== value)
    throw new Error('Expected a UTC deadline in YYYY-MM-DDTHH:MM:SSZ format');
  return millis/1000;
}

let book;
try {
  if (counts.get(cmd) !== args.length) throw new Error(usage);
  process.umask(0o077);
  book = new Ledger(process.env.EVA_HOME || join(homedir(),'.eva-mail'));
  if (['pack','receive','ack','export'].includes(cmd)) book.audit();
  switch (cmd) {
    case 'init': print(book.init(args[0])); break;
    case 'card': print(book.card()); break;
    case 'trust': print(book.trust(JSON.parse(input()))); break;
    case 'pack': output(book.pack(args[0],timestamp(args[1]),input())); break;
    case 'receive': print(book.receive(args[0],input())); break;
    case 'ack': output(book.ack(args[0])); break;
    case 'export': output(book.export(args[0])); break;
    case 'forget': print(book.forget(args[0])); break;
    case 'audit': print(book.audit()); break;
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid input encoding or JSON' : error.message);
  process.exitCode = 1;
} finally {
  book?.close();
}
