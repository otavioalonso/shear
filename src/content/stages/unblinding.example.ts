import { surveyData } from '../../testing/fixtures'

export const example = () => {
  const d = surveyData()
  return { fit: [d.fit] }
}
