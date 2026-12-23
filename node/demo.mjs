// Temporary homes. Transfer only the public card and the text a mailer would carry.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './ledger.mjs';

const home = mkdtempSync(join(tmpdir(),'eva-demo-'));
const a = new Ledger(join(home,'alice'));
const b = new Ledger(join(home,'bob'));
try {
  const alice = a.init('alice@example.org'), bob = b.init('bob@example.org');
  // In real use verify both cards independently with their owners before trust.
  a.trust(bob);
  b.trust(alice);
  const note = a.pack(bob.email, a.now()+86400,
    '[EVA/1] REQUEST\nCategory: TECH_STUDY\n周六下午有免费的中文 Python 小组吗？');
  const incoming = b.receive(alice.email,note.wire);
  console.log('B 验签后收到', incoming);
  const receipt = b.ack(incoming.id);
  console.log('A 验证 B 的签收回执', a.receive(bob.email,receipt.wire));
  console.log('重复投递', b.receive(alice.email,note.wire));
  console.log('各自独立审计，通过的事件数',a.audit().length,b.audit().length);
  console.log('只签收，没有替用户同意登记或介绍。未连接真实邮箱。');
} finally {
  a.close();
  b.close();
  rmSync(home,{recursive:true,force:true});
}
