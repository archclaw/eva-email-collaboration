# 可选的社区匹配示例

这是一个社区节点内部使用的独立状态模型。个人节点只运行 [Node.js 签名工具](../docs/start.md) 即可。这个示例使用 Python 3.10+ 和标准库，演示[邮件往来](../examples/conversation.md)的业务决定。

```sh
python3 reference/demo.py
python3 -m unittest discover -s reference -v
```

- 每个数据库代表一个社区，只开放 TECH_STUDY。示例手动指定已验证的内部成员编号、已审核摘要和 UTC 秒数。测试使用虚构数据。
- `submit` 用成员和稳定投递 ID 去重。实际适配器可用已验签的 NOTE ID。确认与邀请分别由 `member_action` 和 `decide` 记录。签名 ACK 不映射到任何本人决定。
- `available` 列出未占位记录，由值守者核查条件后 `propose`。每次操作时检查到期，邀请拒绝后不再为相同记录对重复发起。修改条件需重新登记。
- `simulate_intro` 只模拟双方接受后一次成功的中转。没有自动读取邮件、验证身份、删除资料、运行模型或发信。不能直接把这些函数暴露给不可信来信或 Agent。
