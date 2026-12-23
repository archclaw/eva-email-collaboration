import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './ledger.mjs';

function pair(t) {
  const home = mkdtempSync(join(tmpdir(),'eva-test-'));
  const clock = {now:1000};
  const open = name => new Ledger(join(home,name),()=>clock.now);
  const a = open('a'), b = open('b'), c = open('c');
  t.after(() => {
    for (const node of [a,b,c]) node.close();
    rmSync(home,{recursive:true,force:true});
  });
  const A = a.init('a@example.org'), B = b.init('b@example.org'), C = c.init('c@example.org');
  a.trust(B); b.trust(A); c.trust(A); a.trust(C);
  return {a,b,c,A,B,C,clock,open};
}

test('two nodes verify the same signed pair after restart, duplicate deliveries are inert', t=>{
  const {a,b,A,B,open} = pair(t);
  const {id,wire} = a.pack(B.email,1100,'你好\nrequest');
  assert.equal(b.receive(A.email,wire.replaceAll('\n','\r\n')).untrustedText,'你好\nrequest');
  assert.deepEqual(b.receive(A.email,wire),{id,duplicate:true});
  const ack = b.ack(id);
  assert.deepEqual(b.ack(id),ack);
  assert.equal(a.receive(B.email,ack.wire).received,id);
  assert.throws(()=>a.ack(ack.id));
  assert.equal(a.audit().length,2);
  const again = open('a');
  try { assert.deepEqual(again.audit(), b.audit()); } finally { again.close(); }
});
test('no implicit trust, no key substitution or wrong addressee',t=>{
  const {a,b,c,A,B,C} = pair(t);
  assert.throws(()=>b.pack(C.email,1100,'hi'));
  assert.throws(()=>b.trust({...A,key:C.key}));
  const {wire} = a.pack(B.email,1100,'private');
  assert.throws(()=>c.receive(A.email,wire));
  assert.throws(()=>b.receive(C.email,wire));
  assert.equal(c.audit().length,0);
});
test('damaged mail is rejected without recording a partial event',t=>{
  const {a,b,A,B} = pair(t);
  const {wire} = a.pack(B.email,1100,'hello');
  for (const change of [x=>x[0][6]++, x=>x[3]='other text', x=>x[1]='AA']) {
    const lines = wire.split('\n');
    const data = JSON.parse(Buffer.from(lines.slice(1,-1).join(''),'base64url'));
    change(data);
    const modified = [lines[0],Buffer.from(JSON.stringify(data)).toString('base64url'),lines.at(-1)];
    assert.throws(()=>b.receive(A.email,modified.join('\n')));
  }
  assert.equal(b.audit().length,0);
});
test('a gap requires exact replay, third parties have independent sequence numbers',t=>{
  const {a,b,c,A,B,C} = pair(t);
  const first = a.pack(B.email,1100,'one');
  const second = a.pack(B.email,1100,'two');
  assert.throws(()=>b.receive(A.email,second.wire),/Gap/);
  c.receive(A.email,a.pack(C.email,1100,'unrelated').wire);
  assert.equal(c.audit()[0].seq,1);
  b.receive(A.email,a.export(first.id).wire);
  b.receive(A.email,second.wire);
  a.forget(first.id);
  assert.throws(()=>a.export(first.id));
  assert.equal(a.audit().length,3);
});
test('expired history can close a gap but cannot produce a fresh ACK',t=>{
  const {a,b,A,B,clock} = pair(t);
  const note = a.pack(B.email,1100,'old');
  clock.now = 1100;
  assert.deepEqual(b.receive(A.email,note.wire),{id:note.id,expired:true});
  assert.throws(()=>b.ack(note.id),/Expired/);
  assert.throws(()=>a.pack(B.email,1100,'old'));
  assert.equal(b.receive(A.email,a.pack(B.email,1200,'new').wire).untrustedText,'new');
});
test('audit notices damaged local history',t=>{
  const {a,B} = pair(t);
  a.pack(B.email,1100,'one');
  a.db.exec("UPDATE events SET sig='AA'");
  assert.throws(()=>a.audit(),/signature/);
});

test('simultaneous opposite notes can each receive a signed receipt', t=>{
  const {a,b,A,B} = pair(t);
  const first = a.pack(B.email,1100,'request');
  const other = b.pack(A.email,1100,'offer');
  b.receive(A.email,first.wire);
  a.receive(B.email,other.wire);
  const ackA = a.ack(other.id);
  const ackB = b.ack(first.id);
  assert.equal(a.receive(B.email,ackB.wire).received,first.id);
  assert.equal(b.receive(A.email,ackA.wire).received,other.id);
  const ids = book => book.audit().map(row=>row.id).sort();
  assert.deepEqual(ids(a),ids(b));
});
