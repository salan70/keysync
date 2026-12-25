---
name: reframe
description: "Teach the expert words for what the operator is building, borrow words from neighboring fields that solved the same problem, then rewrite their description with them. Use for /reframe."
disable-model-invocation: true
---

Teach the operator the expert words for what they are building. Start from their own files, code and description, not a summary.

If their description could name more than one problem, first list the two or three problems it could be, each with the one term that names it and the sign that would tell it apart from the others. Then teach the words for the most likely one and say why you picked it.

1. Give 8 to 12 terms, ranked by how much each would change what gets built. For each, give the word and its meaning in one plain sentence, the part of their description it names, one real project, paper or system that uses it that way, with a link, and what it lets them ask an agent for.
2. Pick 2 or 3 neighboring fields that solved the same shape of problem under other names. For each, say what carries over, where the analogy breaks, and which terms come back.
3. Name what they didn't mention but should care about.
4. Rewrite their description with the new words.

Open every link and confirm it uses the term that way. Cut any citation you can't confirm. No padding.

<!-- pstack project overlay: tools/pstack/overlays/reframe.md -->
## Project overrides (keysync)

- 返答は日本語で書く。\
  用語は英語の原語のまま残し、意味を日本語の 1 文で添える。
- ユーザーが `/reframe` と書いたときは、手順 1 から 4 をすべて行う（全文版）。
- `.claude/rules/pstack.md` の「reframe の既定」から呼ぶときは軽量版にする。\
  手順 1 の用語は 3〜5 個、手順 3 の指摘は 1 点に絞り、手順 2 と 4 は省く。
- 出典は、開いて確かめたものだけを書く。\
  確かめられない用語は落とす。
