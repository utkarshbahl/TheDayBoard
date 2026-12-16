export function calculateMarksProgress(assessments, scores, cutoffs, grade) {
  const threshold = Number(cutoffs[grade]);
  const totalMaximum = assessments.reduce((sum, assessment) => sum + Number(assessment.max_marks), 0);
  const earned = assessments.reduce((sum, assessment, index) => {
    const score = scores[index];
    return score === "" || score === null || score === undefined ? sum : sum + Number(score);
  }, 0);
  const remainingMaximum = assessments.reduce((sum, assessment, index) => {
    const score = scores[index];
    return score === "" || score === null || score === undefined ? sum + Number(assessment.max_marks) : sum;
  }, 0);
  const needed = Math.max(0, threshold - earned);
  return {
    earned,
    needed,
    remainingMaximum,
    totalMaximum,
    alreadyMet: earned >= threshold,
    achievable: needed <= remainingMaximum,
    requiredAverage: remainingMaximum > 0 ? (needed / remainingMaximum) * 100 : null,
  };
}
