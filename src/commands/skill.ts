// ════════════════════════════════════════════════════════════
// /skill — 查看/手动调用方法论 + 学习型 Skill 生成
// ════════════════════════════════════════════════════════════
import type { CommandDef } from './index.ts';
import { listSkills, findSkillById } from '../core/agent/matcher.ts';
import {
  listBehaviors, resetBehaviors, persistToSkill, ignorePattern,
} from '../core/agent/behaviorLearner.ts';

export const skillCommand: CommandDef = {
  name: 'skill',
  description: '方法论: list / <id> / save <id> <desc> / ignore / reset / behaviors',
  aliases: ['skills'],
  handler: (ctx) => {
    const sub = ctx.args[0] ?? 'list';

    // /skill list — 列出所有方法论
    if (sub === 'list') {
      const skills = listSkills();
      if (skills.length === 0) {
        ctx.store?.addSystemCard('暂无方法论');
        return;
      }
      const lines = skills.map(s => `  ${s.id.padEnd(12)} ${s.name} — ${s.description}`);
      ctx.store?.addSystemCard(`方法论 (${skills.length}):\n${lines.join('\n')}`);
      return;
    }

    // /skill behaviors — 查看行为学习记录
    if (sub === 'behaviors' || sub === 'history') {
      const records = listBehaviors();
      if (records.length === 0) {
        ctx.store?.addSystemCard('暂无行为学习记录\n用户写代码时会自动记录重复模式');
        return;
      }
      const lines = records
        .sort((a, b) => b.count - a.count)
        .map(r => `  · [${r.count}次] ${r.fingerprint.description}${r.prompted ? ' (已处理)' : ''}`)
      ctx.store?.addSystemCard(`行为记录 (${records.length}):\n${lines.join('\n')}`);
      return;
    }

    // /skill reset — 清空行为学习记录
    if (sub === 'reset') {
      resetBehaviors();
      ctx.store?.addSystemCard('已清空所有行为学习记录');
      return;
    }

    // /skill ignore [hash] — 忽略最近一个重复模式
    if (sub === 'ignore') {
      const records = listBehaviors()
        .filter(r => !r.prompted)
        .sort((a, b) => b.count - a.count);
      if (records.length === 0) {
        ctx.store?.addSystemCard('没有待处理的重复模式');
        return;
      }
      ignorePattern(records[0]!.fingerprint.hash);
      ctx.store?.addSystemCard(`已忽略: ${records[0]!.fingerprint.description}`);
      return;
    }

    // /skill save <id> <description...> — 把最近重复模式存为 skill
    if (sub === 'save') {
      const skillId = ctx.args[1] ?? '';
      const description = ctx.args.slice(2).join(' ') || skillId;
      if (!skillId) {
        ctx.store?.addSystemCard('用法: /skill save <skillId> <描述>');
        return;
      }
      // 找出现次数最多且未处理的
      const records = listBehaviors()
        .filter(r => !r.prompted)
        .sort((a, b) => b.count - a.count);
      if (records.length === 0) {
        ctx.store?.addSystemCard('没有可保存的重复模式\n用 /skill behaviors 查看');
        return;
      }
      const target = records[0]!;
      const chunkId = persistToSkill(target.fingerprint.hash, skillId, description);
      if (chunkId) {
        ctx.store?.addSystemCard(
          `✓ 已存为新 skill\n` +
          `chunk id: ${chunkId}\n` +
          `来源: ${target.lastFilePath}\n` +
          `描述: ${description}\n` +
          `出现次数: ${target.count}`
        );
      } else {
        ctx.store?.addErrorCard(`保存失败: 文件可能已被删除或代码不够通用`);
      }
      return;
    }

    // /skill <id> — 查看方法论详情
    const skill = findSkillById(sub);
    if (!skill) {
      ctx.store?.addSystemCard(`未找到方法论: ${sub}\n用 /skill list 查看所有方法论`);
      return;
    }
    const steps = skill.steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n');
    const anti = skill.antiPatterns.map(a => `  - ${a}`).join('\n');
    ctx.store?.addSystemCard(
      `方法论: ${skill.name}\n` +
      `描述: ${skill.description}\n` +
      `关键词: ${skill.keywords.join(', ')}\n` +
      `执行步骤:\n${steps}\n` +
      `避免的反模式:\n${anti}`
    );
  },
};
