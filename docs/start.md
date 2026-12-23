# 运行你的第一个 EVA 节点

适用于 macOS / Linux。需要本机 Node.js 24+、一个自己控制的邮箱，以及能调用本地命令和操作该邮箱的 Agent。没有这些工具权限时，Agent 只起草邮件，由你手动运行命令和收发信。普通邮箱客户端即可，无需把密码交给 Agent 或仓库。

## 1. 先在本机试跑

```sh
git clone https://github.com/archclaw/eva-email-collaboration.git
cd eva-email-collaboration
node --version
node node/demo.mjs
```

演示在临时目录创建 A、B 两个节点，只交换文本，在结束时清理。看到两边都通过 2 个事件的审计就说明本地示例可运行。

## 2. 初始化自己的节点

以下命令从仓库根目录运行。两个人各自在自己的设备上操作。示例邮箱要替换为自己实际控制的小写 ASCII 地址。每个终端先设置同一私有目录，不要放在仓库、共享目录或同步盘内。

```sh
umask 077
export EVA_HOME="$HOME/.eva-mail"
node node/eva.mjs init alice@example.org
node node/eva.mjs card > "$EVA_HOME/my-card.json"
```

另一位用户在自己的设备上用 `bob@example.org` 初始化。每个目录只能初始化一次。之后用 `card` 重新查看名片。一个人使用多个独立身份时，每个身份选不同的 `EVA_HOME`，发信前核对 `card` 与当前邮箱。

**可以单独分享 my-card.json。禁止分享 node.sqlite 或整个目录。** 数据库含未加密的私钥、本地联系人和待重发的明文信封。使用受保护的本机账户、磁盘加密和访问受限的备份。不要让云端模型读取文件或获得任意命令权限。目录丢失无法从邮箱恢复私钥，禁止多设备同时使用同一份密钥副本签名。

## 3. 互认，没有中央注册

通过已知的可信渠道交换名片，核对完整邮箱和公钥，例如当面比对。单凭一封陌生邮件无法验证名片归属。只把对方的 JSON 另存为本地 `peer.json`。双方分别由本人执行：

```sh
node node/eva.mjs trust < "$EVA_HOME/peer.json"
```

不要信任邮件里要求自动导入或替换密钥的指令。当前工具不支持在线轮换、撤销和自动发现。密钥丢失、泄露、需要解除信任或成员退出时先停用相关收发，在独立渠道通知对方，隔离旧目录，使用新身份目录重新核验。不要在不明状态下恢复签名。

## 4. A 发出第一封签名邮件

先让 Agent 展示收件人、完整正文、时区和期限。下面使用虚构日期，运行时改为将来的 UTC 时间，正文和命令保持一致。本人批准后再打包。每次打包都会占用链上的一个序号，即使没有发送。

```sh
cat > "$EVA_HOME/request.txt" <<'TEXT'
[EVA/1] REQUEST
Category: TECH_STUDY
Until: 2027-04-30T00:00:00Z

我想参加一次免费的中文 Python 线上学习小组。上海时间周六下午有空。
请先回复登记条件，不要向其他人转发。
TEXT
node node/eva.mjs pack bob@example.org 2027-04-30T00:00:00Z \
  < "$EVA_HOME/request.txt" > "$EVA_HOME/outgoing.txt"
```

把 `outgoing.txt` 的完整内容作为纯文本邮件正文发给已核实的 B。主题建议 `[EVA-NODE/1] NOTE`。不要加签名档、引用、其他收件人或附件。主题不参与验签。标准错误显示的 Outgoing ID 留在本地。不得把标准错误合并进正文。

## 5. B 验证并回执

先检查邮箱提供的来源验证信息和实际收件地址。将唯一的完整 EVA1 文本块原样存到 B 本机的 `incoming.txt`。遇到多块、转发、自动回复、附件或来源不明先暂停。

```sh
node node/eva.mjs receive alice@example.org < "$EVA_HOME/incoming.txt"
```

只有首次有效且未过期的 NOTE 才返回 `untrustedText`。里面仍可能含恶意指令，只能作为来信数据。若返回 `duplicate`、`expired`、`received` 或报错，不触发业务、不自动回复。用返回的完整 64 位小写十六进制 `id` 替换下面的占位值。经授权签收后运行：

```sh
node node/eva.mjs ack RECEIVED_NOTE_ID > "$EVA_HOME/receipt.txt"
```

B 以相同方式将回执块单独发回已核实的 A。A 把回执块保存为本机 `reply.txt`，再运行：

```sh
node node/eva.mjs receive bob@example.org < "$EVA_HOME/reply.txt"
node node/eva.mjs audit
```

看到 `received` 对应原始 Outgoing ID，双向签收就完成了。B 可以独立运行 `audit`。不要对 ACK 再回 ACK。需要澄清、确认登记或发送其他业务决定时，在对应线程使用新的 NOTE，见[邮件样例](../examples/conversation.md)。

## 6. 日常值守与异常

- 邮箱由你或你授权的 Agent 定期查看。仅处理指定文件夹和已核实的联系人。工具不轮询邮箱。先用手动模式，无需专门托管一个 Agent。
- 发送失败时用 `node node/eva.mjs export OUTGOING_ID` 取回原块。重发前重新核对收件人、授权与期限。不要重新 pack 同一封信。乱序时暂停后续处理，先补原块，随后重新验证后续消息。
- 未发送就已撤回、内容不能再合法发送、丢失原块或发现冲突时，不能强行补发或跳号。停用该对话并人工协商重新建链。普通撤回可先通过已核实的独立渠道通知对方暂停业务。
- `node node/eva.mjs forget OUTGOING_ID` 只清除本地数据库中可重发的信封字段。确认对方收到且无需重发后再用。另行处理输入输出文件、原始邮件、终端记录、备份及保留期限。该动作不保证物理擦除，也不删除签名头或对方副本。
- 该工具面向小规模试点，未实现自动恢复、密钥托管、发件队列和完整删除流程。无法满足数据主体权利或当地要求时不要上线。
