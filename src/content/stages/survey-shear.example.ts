import { surveyData } from '../../testing/fixtures'

export const example = () => {
  const d = surveyData()
  return { survey: [d.survey], slices: [d.slices] }
}
