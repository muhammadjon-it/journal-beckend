import type { Prisma } from '@prisma/client';

import { ApiError } from '../../shared/api-error.js';
import { localMinuteToUtc } from '../../shared/dates.js';

const DAY_MS = 86_400_000;

export async function resolveScheduleForDate(
  tx: Prisma.TransactionClient,
  employeeId: string,
  workDate: Date,
) {
  const assignment = await tx.scheduleAssignment.findFirst({
    where: {
      employeeId,
      startsOn: { lte: workDate },
      OR: [{ endsOn: null }, { endsOn: { gte: workDate } }],
    },
    include: {
      schedule: {
        include: {
          days: { include: { segments: { orderBy: { segmentIndex: 'asc' } } } },
        },
      },
    },
    orderBy: { startsOn: 'desc' },
  });
  if (!assignment) throw ApiError.badRequest('No schedule is assigned for this date');
  const elapsedDays = Math.floor((workDate.getTime() - assignment.startsOn.getTime()) / DAY_MS);
  const cycle = assignment.schedule.cycleLengthDays;
  const dayIndex = ((elapsedDays % cycle) + cycle) % cycle;
  const day = assignment.schedule.days.find((candidate) => candidate.dayIndex === dayIndex);
  if (!day) throw ApiError.badRequest('Assigned schedule has no matching cycle day');
  const segments = day.segments.map((segment) => {
    const endMinute = segment.plannedEndMinute <= segment.plannedStartMinute
      ? segment.plannedEndMinute + 1_440
      : segment.plannedEndMinute;
    return {
      ...segment,
      plannedStartAt: localMinuteToUtc(workDate, segment.plannedStartMinute, assignment.schedule.timezone),
      plannedEndAt: localMinuteToUtc(workDate, endMinute, assignment.schedule.timezone),
    };
  });
  return { assignment, schedule: assignment.schedule, day, segments };
}

export async function plannedMinutesForPeriod(
  tx: Prisma.TransactionClient,
  employeeId: string,
  startsOn: Date,
  endsOnExclusive: Date,
): Promise<number> {
  let total = 0;
  for (let date = new Date(startsOn); date < endsOnExclusive; date = new Date(date.getTime() + DAY_MS)) {
    try {
      const resolved = await resolveScheduleForDate(tx, employeeId, date);
      total += resolved.day.shiftKind === 'WORK'
        ? resolved.segments.reduce((sum, segment) => sum + segment.plannedMinutes, 0)
        : 0;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'BAD_REQUEST') continue;
      throw error;
    }
  }
  return total;
}
