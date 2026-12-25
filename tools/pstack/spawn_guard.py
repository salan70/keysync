#!/usr/bin/env python3
"""サブエージェントの spawn 前に model と effort の明示を確かめる PreToolUse hook。

stdin の hook JSON を読み、`Agent`、`spawn_agent`、T3 Code の `delegate_task` で
model か effort が未指定なら、JSON で助言を出す。呼び出しは止めない。
`delegate_task` は provider（providerInstanceId）も確かめる。
どの値が妥当かは spawn 先が決める。規則は .claude/rules/pstack-models.md に従う。
内部の例外では助言を出さず、警告だけ出して exit 0 にする（fail open）。
"""
import json
import sys

DELEGATE_TOOLS = ('mcp__t3-code__delegate_task', 'mcp__t3_code_direct__delegate_task')
TARGETS = ('Agent', 'spawn_agent', *DELEGATE_TOOLS)
EFFORT_KEYS = ('effort', 'reasoningEffort', 'thinking', 'variant', 'thinking_level')
RULE = '.claude/rules/pstack-models.md'


def blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


def effort_values(options, keys):
    """options は辞書と、{id, value} の配列の両方を受け付ける。"""
    if isinstance(options, dict):
        return [options[key] for key in keys if key in options]
    if isinstance(options, list):
        return [item.get('value') for item in options
                if isinstance(item, dict) and item.get('id') in keys]
    return []


def check(tool_name, tool_input):
    """助言する未指定の項目（日本語）を返す。何も言わないなら None。"""
    tool_input = tool_input if isinstance(tool_input, dict) else {}
    missing = []
    if tool_name == 'Agent':
        model, efforts = tool_input.get('model'), [tool_input.get('effort')]
    elif tool_name == 'spawn_agent':
        model, efforts = tool_input.get('model'), [tool_input.get('reasoning_effort')]
    elif tool_name in DELEGATE_TOOLS:
        target = tool_input.get('target') or {}
        instance = target.get('providerInstanceId') or target.get('provider')
        if blank(instance):
            missing.append('provider')
        model, efforts = target.get('model'), effort_values(target.get('options'), EFFORT_KEYS)
    else:
        return None
    if blank(model):
        missing.append('model')
    if not efforts or any(blank(effort) for effort in efforts):
        missing.append('effort')
    if not missing:
        return None
    return f'{"、".join(missing)} が未指定です。継承に任せず明示してください（規則は {RULE}）。'


def main():
    try:
        payload = json.load(sys.stdin)
        tool_name = payload.get('tool_name')
        if tool_name not in TARGETS:
            return 0
        reason = check(tool_name, payload.get('tool_input'))
    except Exception as exc:  # fail open: 内部の失敗で spawn を止めない
        print(f'spawn_guard: 警告: 判定に失敗したので通します（{exc!r}）', file=sys.stderr)
        return 0
    if reason:
        message = f'spawn_guard の助言（呼び出しは止めません）: {reason}'
        print(json.dumps({
            'systemMessage': message,
            'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'additionalContext': message},
        }, ensure_ascii=False))
        print(message, file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main())
