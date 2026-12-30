import { surveyData } from '../../testing/fixtures'

export const example = () => {
  const d = surveyData()
  return { correlations: [d.correlations] }
}
