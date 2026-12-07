// Fills every scenario with the unit level unless a test sets scenario levels itself.
export function withScenarioLevels(action, data) {
  if (action !== 'specify' || !Array.isArray(data?.requirements) || data.scenarioLevels !== undefined) return data;
  const scenarioLevels = Object.fromEntries(data.requirements.flatMap((requirement) =>
    (Array.isArray(requirement?.scenarios) ? requirement.scenarios : []).map((scenario) => [`${requirement.id}/${scenario}`, 'unit'])));
  return { ...data, scenarioLevels };
}
