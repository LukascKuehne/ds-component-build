
// Roles, effort and task progress inform the handoff; none of them changes readiness or approval scopes.
export const effortStages = ['handover', 'specify', 'build', 'review', 'handoff'];

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

export function rolesFrom(data) {
  if (!data || typeof data !== 'object') throw new Error('Owner and designer roles are required');
  return { owner: text(data.owner, 'Initiative owner'), designer: text(data.designer, 'Designer') };
}

export function effortFrom(data) {
  if (!effortStages.includes(data?.stage)) throw new Error(`Effort stage must be one of: ${effortStages.join(', ')}`);
  if (!Number.isFinite(data.minutes) || data.minutes <= 0) throw new Error('Effort minutes must be a positive number');
  return {
    stage: data.stage,
    person: text(data.person, 'Person'),
    minutes: data.minutes,
    ...(data.support === undefined ? {} : { support: text(data.support, 'Support received') }),
    when: data.when === undefined ? new Date().toISOString() : text(data.when, 'Effort time'),
  };
}

export function progressStatus(state, change, ready) {
  const warnings = [];
  const roles = state.roles ?? null;
  const byStage = {};
  for (const entry of state.effort ?? []) byStage[entry.stage] = (byStage[entry.stage] ?? 0) + entry.minutes;
  return {
    roles,
    effort: {
      totalMinutes: Object.values(byStage).reduce((sum, minutes) => sum + minutes, 0),
      byStage,
      supportNotes: (state.effort ?? []).filter((entry) => entry.support).length,
    },
    warnings,
  };
}
