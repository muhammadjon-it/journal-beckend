import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { parseDateOnly } from '../../shared/dates.js';

export function ruleEffectiveToday(now = new Date()) {
  return parseDateOnly(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dushanbe' }).format(now));
}

export async function activeBranchRules(branchId: string, tx: Prisma.TransactionClient = prisma, asOf = ruleEffectiveToday()) {
  const rules = await tx.ruleSet.findMany({
    where: { OR: [{ branchId }, { branchId: null }], status: 'PUBLISHED', effectiveFrom: { lte: asOf } },
    orderBy: [{ effectiveFrom: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
  });
  const seen = new Set<string>();
  return rules.filter((rule) => {
    const versionGroup = `${rule.branchId ?? 'company'}:${rule.scopeKey}`;
    if (seen.has(versionGroup)) return false;
    seen.add(versionGroup);
    return true;
  });
}

export async function pendingRules(userId: string, branchId: string) {
  const active = (await activeBranchRules(branchId)).filter((rule) => rule.mandatory);
  if (active.length === 0) return [];
  const accepted = await prisma.ruleAcceptance.findMany({
    where: { userId, ruleSetId: { in: active.map((rule) => rule.id) } },
    select: { ruleSetId: true },
  });
  const ids = new Set(accepted.map((acceptance) => acceptance.ruleSetId));
  return active.filter((rule) => !ids.has(rule.id));
}

