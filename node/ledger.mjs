// EVA-NODE/1. One outbound chain per peer. Receipts are signed reverse links.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync,
  randomBytes, sign, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const VERSION = 'EVA-NODE/1';
const START = '-----BEGIN EVA1-----';
const END = '-----END EVA1-----';
const digest = data => createHash('sha256').update(data).digest('hex');
const encode = data => Buffer.from(data).toString('base64url');
const spki = key => encode(key.export({type:'spki', format:'der'}));
const commit = (salt, text) => digest(salt + '\n' + text);
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
function decode(value) {
  check(typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value), 'Invalid base64url');
  const bytes = Buffer.from(value, 'base64url');
  check(encode(bytes) === value, 'Non-canonical base64url');
  return bytes;
}
function publicKey(key) {
  const result = createPublicKey({key:decode(key), type:'spki', format:'der'});
  check(result.asymmetricKeyType === 'ed25519' && spki(result) === key, 'Expected Ed25519 key');
  return result;
}
function address(email) {
  check(typeof email === 'string' && email.length <= 254 &&
    /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email), 'Use a lowercase ASCII mailbox');
}
function validText(body) {
  check(typeof body === 'string' && body.trim() && Buffer.byteLength(body) <= 8192 &&
    Buffer.from(body).toString() === body, 'Expected 1–8192 bytes of nonblank UTF-8 text');
}
function armor(header, signature, salt, body) {
  const data = encode(JSON.stringify([header, signature, salt, body]));
  return [START, ...data.match(/.{1,64}/g), END].join('\n');
}
function unpack(wire) {
  check(Buffer.byteLength(wire) <= 100000, 'Envelope too large');
  const lines = wire.trim().split(/\r?\n/);
  check(lines.shift() === START && lines.pop() === END, 'Provide exactly one EVA1 block');
  const data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(decode(lines.join(''))));
  check(Array.isArray(data) && data.length === 4, 'Invalid envelope');
  return data;
}

export class Ledger {
  constructor(home, now = () => Math.floor(Date.now()/1000)) {
    mkdirSync(home, {recursive:true, mode:0o700});
    check((statSync(home).mode & 0o077) === 0, 'Use a private EVA_HOME (mode 700)');
    this.now = now;
    this.db = new DatabaseSync(join(home, 'node.sqlite'));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS identity (slot INTEGER PRIMARY KEY CHECK(slot=1),
        email TEXT NOT NULL, secret TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS peers (email TEXT PRIMARY KEY, pub TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, src TEXT NOT NULL, dst TEXT NOT NULL, seq INTEGER NOT NULL,
        header TEXT NOT NULL, sig TEXT NOT NULL, wire TEXT, UNIQUE(src,dst,seq));
    `);
  }
  close() { this.db.close(); }
  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  init(email) {
    address(email);
    const {privateKey} = generateKeyPairSync('ed25519');
    this.db.prepare('INSERT INTO identity VALUES(1,?,?)').run(
      email, privateKey.export({type:'pkcs8', format:'pem'}));
    return this.card();
  }
  #key() {
    const row = this.db.prepare('SELECT * FROM identity').get();
    check(row, 'Initialize this node first');
    return createPrivateKey(row.secret);
  }
  card() {
    const key = spki(createPublicKey(this.#key()));
    return {version:VERSION, email:this.db.prepare('SELECT email FROM identity').get().email, key};
  }
  trust({version,email,key}) {
    address(email);
    publicKey(key);
    const me = this.card();
    check(version === VERSION && key !== me.key && email !== me.email, 'Invalid peer');
    // Never replace an existing address/key binding based on a new email.
    this.db.prepare('INSERT INTO peers VALUES(?,?)').run(email, key);
    return {trusted:email};
  }
  #peer(email) {
    const peer = this.db.prepare('SELECT pub FROM peers WHERE email=?').get(email);
    check(peer, 'Unknown peer. Verify the contact card independently first');
    return peer.pub;
  }
  #validate(h, sig, src, dst, head, known) {
    check(Array.isArray(h) && h.length === 10, 'Invalid header');
    const [v,from,to,n,prev,at,until,type,ref,hash] = h;
    check(v === VERSION && from === src && to === dst, 'Unexpected version, signer or recipient');
    check(Number.isSafeInteger(n) && n === (head?.seq ?? 0)+1 && prev === (head?.id ?? ''),
      'Gap or fork. Stop and reconcile with the peer');
    check(Number.isSafeInteger(at) && at > 0 && at <= this.now()+300, 'Invalid clock');
    check(verify(null, Buffer.from(JSON.stringify(h)), publicKey(src), decode(sig)), 'Bad signature');
    if (type === 'NOTE') {
      check(Number.isSafeInteger(until) && until > at && ref === '' &&
        typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash), 'Invalid note');
    } else {
      check(type === 'ACK' && until === 0 && hash === '' && typeof ref === 'string', 'Invalid receipt');
      const note = known(ref);
      check(note && note[7] === 'NOTE' && note[1] === dst && note[2] === src &&
        at >= note[5]-300 && at < note[6], 'No matching valid reverse note');
    }
  }
  #add(h, sig, wire) {
    const header = JSON.stringify(h);
    const id = digest(header);
    const head = this.db.prepare(
      'SELECT seq,id FROM events WHERE src=? AND dst=? ORDER BY seq DESC LIMIT 1').get(h[1],h[2]);
    this.#validate(h, sig, h[1], h[2], head, id => this.#lookup(id));
    this.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?)')
      .run(id,h[1],h[2],h[3],header,sig,wire);
    return id;
  }
  #lookup(id) {
    const row = this.db.prepare('SELECT header FROM events WHERE id=?').get(id);
    return row && JSON.parse(row.header);
  }
  #issue(dst, type, until, ref, body) {
    const src = this.card().key;
    const head = this.db.prepare(
      'SELECT seq,id FROM events WHERE src=? AND dst=? ORDER BY seq DESC LIMIT 1').get(src,dst);
    const salt = type === 'NOTE' ? randomBytes(16).toString('hex') : '';
    const h = [VERSION,src,dst,(head?.seq ?? 0)+1,head?.id ?? '',this.now(),until,
      type,ref,salt ? commit(salt,body) : ''];
    const sig = encode(sign(null, Buffer.from(JSON.stringify(h)), this.#key()));
    const wire = armor(h,sig,salt,body);
    return {id:this.#add(h,sig,wire), wire};
  }
  pack(email, until, body) {
    validText(body);
    return this.transaction(() => this.#issue(this.#peer(email),'NOTE',until,'',body));
  }
  ack(id) {
    return this.transaction(() => {
      const h = this.#lookup(id);
      check(h && h[7] === 'NOTE' && h[2] === this.card().key, 'Expected a received note');
      const previous = this.db.prepare(
        "SELECT id FROM events WHERE json_extract(header,'$[8]')=?").get(id);
      if (previous) return this.export(previous.id);
      check(h[6] > this.now(), 'Expired note');
      return this.#issue(h[1], 'ACK', 0, id, '');
    });
  }
  receive(email, wire) {
    const [h,sig,salt,body] = unpack(wire);
    const src = this.#peer(email), dst = this.card().key;
    check(Array.isArray(h) && h[1] === src && h[2] === dst, 'Unexpected sender or destination');
    if (h[7] === 'NOTE') {
      validText(body);
      check(typeof salt === 'string' && /^[0-9a-f]{32}$/.test(salt) &&
        commit(salt,body) === h[9], 'Body commitment mismatch');
    } else check(body === '' && salt === '', 'Unexpected receipt data');
    return this.transaction(() => {
      const id = digest(JSON.stringify(h));
      const old = this.db.prepare('SELECT sig FROM events WHERE id=?').get(id);
      if (old) {
        check(old.sig === sig, 'Invalid duplicate');
        return {id,duplicate:true};
      }
      this.#add(h,sig,null);
      if (h[7] === 'ACK') return {id,received:h[8]};
      if (this.now() >= h[6]) return {id,expired:true};
      return {id,until:h[6],untrustedText:body};
    });
  }
  export(id) {
    const row = this.db.prepare('SELECT wire FROM events WHERE id=?').get(id);
    check(row?.wire, 'No retained outgoing envelope');
    return {id,wire:row.wire};
  }
  forget(id) {
    this.db.prepare('UPDATE events SET wire=NULL WHERE id=?').run(id);
    return {id,retainedEnvelope:false};
  }
  audit() {
    const me = this.card().key;
    const peers = new Set(this.db.prepare('SELECT pub FROM peers').all().map(row=>row.pub));
    const heads = new Map(), known = new Map(), events = [];
    for (const row of this.db.prepare('SELECT * FROM events ORDER BY rowid').iterate()) {
      const {id,src,dst,seq,header,sig} = row;
      const h = JSON.parse(header);
      check((src === me && peers.has(dst)) || (dst === me && peers.has(src)), 'Unknown endpoints');
      check(header === JSON.stringify(h) && digest(header) === id && seq === h[3], 'Corrupt header');
      const pair = src + ':' + dst;
      this.#validate(h,sig,src,dst,heads.get(pair),ref => known.get(ref));
      known.set(id,h);
      heads.set(pair,{id,seq});
      events.push({id,src,dst,seq,type:h[7],ref:h[8]});
    }
    return events;
  }
}
